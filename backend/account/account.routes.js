const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const Member = require("../members/Member");
const PaymentOrder = require("../payments/PaymentOrder");
const { normalizeEmail, isValidEmail, validateSelfUpdate } = require("../members/validateMember");
const { serializeOwnMember, effectiveStatus, typeLabel } = require("../members/serialize");
const { renewalInfo } = require("../members/renewal");
const { rekycRequired } = require("../members/rekyc");
const { nextStep } = require("../members/importSteps");
const { applyRekyc } = require("../members/rekycUpdate");
const { samePerson } = require("../members/sameName");
const { isoDate } = require("../shared/dates");
const { ID_PROOF_TYPES } = require("../config/membership");
const digilocker = require("../digilocker/service");
const { MESSAGES: DIGILOCKER_MESSAGES } = require("../digilocker/errors");
const { createCode, checkCode, CODE_MINUTES } = require("../auth/otp");
const { createSession, endSession, requireMember, MEMBER_SESSION_HOURS, DEBARRED_MESSAGE, ACCESS_DISABLED_MESSAGE } = require("../auth/sessions");
const { accessAllowedFilter } = require("../settings/planAccess");

// Debarred memberships (status INACTIVE) cannot log in, nor can members whose access the admin
// disabled (Member.accessDisabled).
const CAN_LOG_IN = () => ({ status: { $ne: "INACTIVE" }, ...accessAllowedFilter() });
// The person has a membership but none they can log in to: say why.
async function blocked(res, email) {
  const noAccess = await Member.findOne({ email, status: { $ne: "INACTIVE" } }).select("membershipType accessDisabled").lean();
  if (noAccess) return res.status(403).json({ message: ACCESS_DISABLED_MESSAGE(noAccess), code: "ACCESS_DISABLED" });
  return res.status(403).json({ message: DEBARRED_MESSAGE, code: "DEBARRED" });
}
const { sendCodeEmail, sendCardEmail, trySend } = require("../mail/mailer");
const { generateIdCard } = require("../idcard/idCard");
const { generateReceipt } = require("../idcard/receipt");
const { memberUpload, pickFiles, checkFileContents, saveUploads, toStoredFile, sendStoredFile } = require("../documents/upload");
const { paymentsProblem } = require("../payments/provider");
const { startCheckout, confirmFromBrowser, publicOrder } = require("../payments/service");

// Member account. Members have no password: they log in with a code sent to their email.

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again in 15 minutes." },
});

// One person (email) can hold several plans, one member record each. They log in to one and
// can switch to the others (POST /switch).
async function plansOf(email) {
  const members = await Member.find({ email, ...CAN_LOG_IN() },"membershipId membershipType status expiryDate joinDate").sort({ joinDate: 1, _id: 1 }).lean();
  return members.map((m) => ({
    _id: m._id,
    membershipId: m.membershipId,
    membershipType: m.membershipType,
    typeLabel: typeLabel(m.membershipType),
    status: effectiveStatus(m),
    expiryDate: m.expiryDate,
  }));
}

async function accountResponse(member) {
  const own = { ...serializeOwnMember(member), nextStep: nextStep(member) };
  return {
    member: own,
    renewal: renewalInfo(member),
    rekyc: own.rekyc, // null for plans without re-KYC

    onlinePayments: !paymentsProblem(),
    plans: await plansOf(member.email),
  };
}

// POST /api/account/otp { email }
// An email that is not a member's is told so, and no code is sent.
router.post("/otp", loginLimiter, async (req, res) => {
  const email = normalizeEmail(req.body && req.body.email);
  if (!isValidEmail(email)) return res.status(400).json({ message: "Enter a valid email address.", errors: { email: "Enter a valid email address." } });
  if (!(await Member.exists({ email }))) {
    return res.status(404).json({
      message: "No membership was found for this email address. Please check the spelling, or apply for membership if you are not a member yet.",
      code: "NOT_MEMBER",
    });
  }
  // A debarred member (or one whose access is disabled) is told so here, and no code is sent.
  const member = await Member.findOne({ email, ...CAN_LOG_IN() }).select("name contactPerson membershipType").lean();
  if (!member) return blocked(res, email);
  const code = await createCode(email, "LOGIN");
  const result = await trySend(() => sendCodeEmail(email, code, "LOGIN", CODE_MINUTES, { member }));
  if (!result.sent) return res.status(502).json({ message: "We could not send the email. Please try again later." });
  res.json({ sent: true, email, emailLogOnly: result.simulated });
});

// POST /api/account/verify { email, code }
router.post("/verify", loginLimiter, async (req, res) => {
  const email = normalizeEmail(req.body && req.body.email);
  await checkCode(email, "LOGIN", req.body && req.body.code);
  // Several plans: the first one is opened; the page then asks which plan to show.
  const member = await Member.findOne({ email, ...CAN_LOG_IN() }).sort({ joinDate: 1, _id: 1 });
  if (!member && (await Member.exists({ email }))) return blocked(res, email); // debarred / access disabled after the code was sent
  if (!member) return res.status(400).json({ message: "This code has expired. Please ask for a new code." });
  const token = await createSession("MEMBER", member._id, MEMBER_SESSION_HOURS);
  res.json({ token, ...(await accountResponse(member)) });
});

router.use(requireMember);

// Re-KYC due (members/rekyc.js), or steps an imported member still has to do in order
// (members/importSteps.js): the member can only see their account state, do that step, switch
// plan, log out, or finish a payment they already made. Everything else is refused.
const ALWAYS_OPEN = [/^\/logout$/, /^\/switch$/, /^\/orders\/[^/]+\/confirm$/];
const STEPS = {
  PAYMENT: { open: /^\/renew\/checkout$/, message: "Please pay the renewal fee to continue." },
  REKYC: { open: /^\/rekyc\//, message: "Please verify your identity through DigiLocker to continue." },
  // /rekyc/ too: the DigiLocker page may be loaded again after it was done.
  DOCUMENTS: { open: /^\/(documents$|rekyc\/)/, message: "Please upload your signature and ID card to continue." },
};
router.use((req, res, next) => {
  const step = nextStep(req.member);
  const open = req.path === "/me" ? req.method === "GET" : ALWAYS_OPEN.some((rx) => rx.test(req.path));
  if (!step || open || STEPS[step].open.test(req.path)) return next();
  res.status(403).json({ code: `${step}_REQUIRED`, message: STEPS[step].message });
});

const rekycLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again in 15 minutes." },
});

// POST /api/account/rekyc/start -> { url } of the DigiLocker consent page. DigiLocker sends the
// member back to /account?rekyc=<verificationId>.
router.post("/rekyc/start", rekycLimiter, async (req, res) => {
  if (!rekycRequired(req.member)) return res.status(400).json({ message: "Re-KYC is not due." });
  try {
    res.json(await digilocker.start(req.member.email, req.member.membershipType, { rekyc: true }));
  } catch (err) {
    const kind = err.kind || "UNAVAILABLE";
    res.status(kind === "UNAVAILABLE" ? 503 : 400).json({ code: `DIGILOCKER_${kind}`, message: DIGILOCKER_MESSAGES[kind] || DIGILOCKER_MESSAGES.UNAVAILABLE });
  }
});

// POST /api/account/rekyc/complete { verificationId } — back from DigiLocker. On success the
// member's details are updated from Aadhaar, the re-KYC is recorded and access opens again;
// returns the account like GET /me.
router.post("/rekyc/complete", rekycLimiter, async (req, res) => {
  const verificationId = String((req.body && req.body.verificationId) || "");
  const member = req.member;
  if (!rekycRequired(member) || (member.kycChecks || []).some((c) => c.verificationId && c.verificationId === verificationId)) {
    return res.json(await accountResponse(member)); // already done (e.g. the page was reloaded)
  }
  const result = await digilocker.complete(member.email, verificationId, { rekyc: true });
  if (!result.verified) return res.status(400).json({ code: `DIGILOCKER_${result.kind}`, message: result.message });
  const aadhaar = await digilocker.rekycResult(member.email, verificationId);
  if (!aadhaar) return res.status(400).json({ message: DIGILOCKER_MESSAGES.PENDING });

  // A Life member's Aadhaar must be the one verified before (on the join form or the last
  // re-KYC). An institution's contact person may change, so theirs is not compared.
  if (member.membershipType === "LIFE") {
    const earlier = [...(member.kycChecks || [])].reverse().find((c) => c.last4);
    const known = (member.aadhaar && member.aadhaar.verified && member.aadhaar.last4) || (earlier && earlier.last4) || "";
    if (known && aadhaar.last4 && known !== aadhaar.last4) {
      console.warn(`[REKYC] ${member.membershipId}: Aadhaar ending ${aadhaar.last4} does not match ${known}.`);
      return res.status(409).json({
        code: "REKYC_MISMATCH",
        message: "This Aadhaar does not match the one verified earlier for your membership. Please verify with your own Aadhaar, or contact the membership office.",
      });
    }
  }

  // An imported member has no earlier Aadhaar here, so the name must be the one in the Society's
  // records. If it is really them (e.g. the old list is misspelt), the office corrects the name
  // in the file and runs members/importMembers.js again; the attempt is shown on the member's page.
  if (member.kycPending) {
    const onRecord = { name: member.name, dob: isoDate(member.dob) };
    const onAadhaar = { name: aadhaar.name, dob: (aadhaar.record.aadhaar && aadhaar.record.aadhaar.dob) || "" };
    if (!samePerson(onRecord, onAadhaar)) {
      member.kycMismatch = { at: new Date(), nameOnAadhaar: aadhaar.name, last4: aadhaar.last4 };
      await member.save();
      console.warn(`[REKYC] ${member.membershipId}: the Aadhaar name does not match the imported name.`);
      return res.status(409).json({
        code: "REKYC_NAME_MISMATCH",
        message: "The name on this Aadhaar does not match the name in our membership records. Please verify with your own Aadhaar, or contact the membership office.",
      });
    }
  }

  // The member's details and photograph become what Aadhaar has now.
  const previous = await applyRekyc(member, aadhaar.record);
  member.kycChecks.push({ at: new Date(), method: "DigiLocker", nameOnAadhaar: aadhaar.name, last4: aadhaar.last4, verificationId, previous });
  if (member.kycPending) {
    member.kycPending = false;
    member.kycMismatch = { at: null, nameOnAadhaar: "", last4: "" };
  }
  await member.save();
  console.log(`[REKYC] ${member.membershipId}: re-KYC done through DigiLocker (Aadhaar ending ${aadhaar.last4 || "?"}).`);
  res.json(await accountResponse(member));
});

// POST /api/account/documents (multipart: signature, idProof, idProofType) — an imported member's
// signature and ID card, asked for once after their DigiLocker check. The membership card is now
// complete, so this is when it is emailed (with the receipt, if they paid a renewal): the first
// email they get apart from login codes.
router.post("/documents", rekycLimiter, memberUpload, async (req, res) => {
  const member = req.member;
  if (nextStep(member) !== "DOCUMENTS") return res.json(await accountResponse(member)); // already uploaded
  const { signature, idProof } = pickFiles(req.files);
  const idProofType = String((req.body && req.body.idProofType) || "");
  const errors = {};
  if (!signature) errors["documents.signature"] = "This document is required.";
  if (!ID_PROOF_TYPES.includes(idProofType)) errors.idProofType = "Select the type of ID card.";
  if (!idProof) errors["documents.idProof"] = "This document is required.";
  const files = { ...(signature ? { signature } : {}), ...(idProof ? { idProof } : {}) };
  Object.assign(errors, await checkFileContents(files));
  if (Object.keys(errors).length) return res.status(400).json({ message: "Please correct the highlighted fields.", errors });
  await saveUploads(files, { label: `${member.membershipId} ${member.name}` });
  member.set("documents.signature", toStoredFile(signature));
  member.set("documents.idProof", toStoredFile(idProof));
  member.idProofType = idProofType;
  await member.save();
  const paid = member.payments[member.payments.length - 1];
  await trySend(() => sendCardEmail(member, paid ? "renewal" : "resend", { payment: paid || null }));
  res.json(await accountResponse(member));
});

// Starting and checking payments asks Zoho each time: generous for a real member, but stops
// one login from flooding Zoho with requests.
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again in 15 minutes." },
});

// GET /api/account/me
router.get("/me", async (req, res) => {
  res.json(await accountResponse(req.member));
});

// POST /api/account/switch { memberId } — open another plan of the same person (same email).
router.post("/switch", async (req, res) => {
  const memberId = req.body && req.body.memberId;
  const member = mongoose.isValidObjectId(memberId) ? await Member.findOne({ _id: memberId, email: req.member.email, ...CAN_LOG_IN() }) : null;
  if (!member) return res.status(404).json({ message: "Membership not found." });
  const token = await createSession("MEMBER", member._id, MEMBER_SESSION_HOURS);
  await endSession(req.sessionToken);
  res.json({ token, ...(await accountResponse(member)) });
});

// PUT /api/account/me { whatsapp, address, affiliated, affiliation, showInPublicList }
router.put("/me", async (req, res) => {
  const { data, errors } = validateSelfUpdate(req.body || {}, req.member);
  if (Object.keys(errors).length) return res.status(400).json({ message: "Please correct the highlighted fields.", errors });
  req.member.set(data);
  await req.member.save();
  // The person's other plans get the same contact details.
  await Member.updateMany({ email: req.member.email, _id: { $ne: req.member._id } }, { $set: data });
  res.json(await accountResponse(req.member));
});

// POST /api/account/logout
router.post("/logout", async (req, res) => {
  await endSession(req.sessionToken);
  res.json({ message: "Logged out." });
});

// GET /api/account/card.pdf
router.get("/card.pdf", async (req, res) => {
  const pdf = await generateIdCard(req.member);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="ID-Card-${req.member.membershipId}.pdf"`);
  res.send(pdf);
});

// GET /api/account/receipts/:paymentId.pdf
router.get("/receipts/:paymentId.pdf", async (req, res) => {
  const payment = req.member.payments.id(req.params.paymentId);
  if (!payment || !payment.receiptNo) return res.status(404).json({ message: "Receipt not found." });
  const pdf = await generateReceipt(req.member, payment);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="Receipt-${payment.receiptNo.replace(/\//g, "-")}.pdf"`);
  res.send(pdf);
});

// GET /api/account/photo
router.get("/photo", async (req, res) => {
  const photo = req.member.documents && req.member.documents.photo;
  if (!photo || !photo.filename) return res.status(404).end();
  await sendStoredFile(res, photo);
});

// POST /api/account/renew/checkout — start an online renewal payment.
router.post("/renew/checkout", paymentLimiter, async (req, res) => {
  const info = renewalInfo(req.member);
  if (!info.canRenew) return res.status(400).json({ message: info.reason });
  res.json({ checkout: await startCheckout({ purpose: "RENEWAL", member: req.member }) });
});

// POST /api/account/orders/:id/confirm { result }
router.post("/orders/:id/confirm", paymentLimiter, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Payment not found." });
  const order = await PaymentOrder.findOne({ _id: req.params.id, memberId: req.member._id, purpose: "RENEWAL" });
  if (!order) return res.status(404).json({ message: "Payment not found." });
  const updated = await confirmFromBrowser(order, req.body && req.body.result);
  const member = await Member.findById(req.member._id);
  res.json({ order: publicOrder(updated), ...(await accountResponse(member)) });
});

module.exports = router;
