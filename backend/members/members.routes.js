const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const Member = require("./Member");
const { requireAdmin } = require("../auth/requireAdmin");
const { MEMBERSHIP_TYPES, isMembershipType, isAdminOnlyType, PLAN_CHANGES } = require("../config/membership");
const { validateMember, validatePayment } = require("./validateMember");
const { idInUse, nextMembershipId, normalizeMembershipId, membershipIdProblem } = require("./membershipId");
const { computeExpiry, todayIST } = require("../shared/dates");
const { buildMemberFilter, pagination } = require("./query");
const { serializeMember, serializeRow, effectiveStatus } = require("./serialize");
const { displayDate } = require("../shared/dates");
const { sendCsv } = require("../shared/csv");
const { renewalPeriod } = require("./renewal");
const { rekycDueFilter, rekycDueOn, lastKycDate } = require("./rekyc");
const { addPayment } = require("../payments/service");
const { currentSecretarySignature } = require("../settings/secretarySignature");
const Application = require("../join/Application");
const { generateIdCard } = require("../idcard/idCard");
const { generateReceipt } = require("../idcard/receipt");
const { sendCardEmail, trySend } = require("../mail/mailer");
const {
  memberUpload,
  pickFiles,
  checkFileContents,
  saveUploads,
  toStoredFile,
  sendStoredFile,
  removeStoredFiles,
  removeUploaded,
  isDocumentField,
} = require("../documents/upload");

const router = express.Router();
router.use(requireAdmin);

const ADMIN_SEARCH_FIELDS = ["name", "membershipId", "email", "whatsapp", "contactPerson"];

async function loadMember(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(404).json({ message: "Member not found." });
    return null;
  }
  const member = await Member.findById(req.params.id);
  if (!member) res.status(404).json({ message: "Member not found." });
  return member;
}

function parseFormData(req) {
  try {
    const data = JSON.parse(req.body && req.body.data ? req.body.data : "{}");
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function validationFailed(res, errors) {
  return res.status(400).json({ message: "Please correct the highlighted fields.", errors });
}

const ID_TAKEN = "This membership ID is already used, or was used before by a plan that was changed.";

// One person (email) = one member = one plan = one membership ID.
const EMAIL_TAKEN = "Another member already uses this email address.";
async function memberWithEmail(email, exceptId = null) {
  return Member.findOne({ email, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }, "membershipId").lean();
}

// "" when the ID may be used for this record. exceptId: the member being edited.
async function idProblem(membershipId, exceptId = null) {
  return (await idInUse(membershipId, exceptId)) ? ID_TAKEN : "";
}

// Members whose access the admin disabled.
const accessDisabledFilter = () => ({ accessDisabled: true });

// The admin list filter, plus ?access=disabled and ?rekyc=due.
function adminMemberFilter(query) {
  const filter = buildMemberFilter(query, ADMIN_SEARCH_FIELDS);
  if (String(query.access || "") === "disabled") filter.$and = [...(filter.$and || []), accessDisabledFilter()];
  if (String(query.rekyc || "") === "due") filter.$and = [...(filter.$and || []), rekycDueFilter()];
  return filter;
}

// GET /api/members?search=&type=&status=&expiring=30&access=disabled&page=&limit=
router.get("/", async (req, res) => {
  const filter = adminMemberFilter(req.query);
  const { page, limit, skip } = pagination(req.query);
  const [items, total] = await Promise.all([
    Member.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Member.countDocuments(filter),
  ]);
  res.json({ items: items.map(serializeRow), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// GET /api/members/export.csv?search=&type=&status=&expiring=30&access=disabled
// Every member matching the list's filters, with all their details (not the uploaded files).
router.get("/export.csv", async (req, res) => {
  const members = await Member.find(adminMemberFilter(req.query)).sort({ createdAt: -1 }).lean();
  const STATUS = { ACTIVE: "Active", EXPIRED: "Expired", INACTIVE: "Debarred" };
  const header = [
    "Membership ID", "Previous Membership IDs", "Name", "Contact Person", "Membership Type", "Status", "Status Reason",
    "Access Disabled", "Date of Membership", "Current Plan Since", "Valid Till", "Joined", "Email", "WhatsApp", "Gender",
    "Date of Birth", "Father's Name", "Mother's Name", "Address Line 1", "Address Line 2", "City", "State", "Pincode",
    "Affiliated", "Institution", "Department", "Designation", "Institution State", "ID Proof", "Aadhaar Verified",
    "Aadhaar Last 4", "PAN", "PAN Verified", "Last KYC", "Re-KYC Due On", "Shown in Directory", "Payments", "Total Paid", "Last Payment Date",
    "Last Payment Amount", "Last Payment Mode", "Last Payment Reference", "Last Receipt No", "Remarks (Office Use)",
    "Registered On",
  ];
  const rows = members.map((m) => {
    const payments = [...(m.payments || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
    const last = payments[payments.length - 1] || {};
    const a = m.address || {};
    const af = m.affiliation || {};
    return [
      m.membershipId, (m.planHistory || []).map((p) => p.membershipId).join(", "), m.name, m.contactPerson,
      MEMBERSHIP_TYPES[m.membershipType]?.label || m.membershipType, STATUS[effectiveStatus(m)] || m.status, m.statusReason,
      m.accessDisabled ? "Yes" : "No", displayDate(m.joinDate), displayDate(m.planStartDate || m.joinDate),
      m.expiryDate ? displayDate(m.expiryDate) : "Lifetime", m.source === "ONLINE" ? "Online" : "Office", m.email,
      m.whatsapp, m.gender, displayDate(m.dob), m.fatherName, m.motherName, a.line1, a.line2, a.city, a.state, a.pincode,
      m.affiliated ? "Yes" : "No", af.institution, af.department, af.designation, af.state, m.idProofType,
      m.aadhaar?.verified ? "Yes" : "No", m.aadhaar?.last4, m.pan?.number, m.pan?.verified ? "Yes" : "No",
      rekycDueOn(m) ? displayDate(lastKycDate(m)) : "", displayDate(rekycDueOn(m)), m.showInPublicList ? "Yes" : "No", payments.length, payments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
      displayDate(last.date), last.amount, last.mode, last.reference, last.receiptNo, m.remarks, displayDate(m.createdAt),
    ];
  });
  sendCsv(res, "members", header, rows);
});

// GET /api/members/stats
router.get("/stats", async (req, res) => {
  const count = (query) => Member.countDocuments(buildMemberFilter(query, ADMIN_SEARCH_FIELDS));
  const [total, active, expired, inactive, expiringSoon, accessDisabled, rejected, rekycDue] = await Promise.all([
    Member.estimatedDocumentCount(),
    count({ status: "ACTIVE" }),
    count({ status: "EXPIRED" }),
    count({ status: "INACTIVE" }),
    count({ expiring: "30" }),
    Member.countDocuments(accessDisabledFilter()),
    // Online applications the admin rejected (not members; shown on the Members page's Rejected tab).
    Application.countDocuments({ status: "REJECTED" }),
    Member.countDocuments(rekycDueFilter()),
  ]);
  const byTypeRaw = await Member.aggregate([{ $group: { _id: "$membershipType", count: { $sum: 1 } } }]);
  const byType = Object.fromEntries(Object.keys(MEMBERSHIP_TYPES).map((k) => [k, 0]));
  for (const t of byTypeRaw) byType[t._id] = t.count;
  res.json({ total, active, expired, inactive, expiringSoon, accessDisabled, rejected, rekycDue, byType });
});

// POST /api/members/access { ids: [...], disabled: true|false }
// Disables (or enables again) the access of the chosen members: while disabled they cannot log
// in or download their ID card, and their card shows "Access disabled" when scanned. Their
// status is not changed (this is not a debarment).
router.post("/access", async (req, res) => {
  const { ids, disabled } = req.body || {};
  if (typeof disabled !== "boolean") return res.status(400).json({ message: "Say whether to disable or enable access." });
  const list = Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
  if (!list.length) return res.status(400).json({ message: "Choose at least one member." });
  if (list.length > 500) return res.status(400).json({ message: "Choose at most 500 members at a time." });
  if (!list.every((id) => mongoose.isValidObjectId(id))) return res.status(400).json({ message: "Unknown member." });
  const result = await Member.updateMany({ _id: { $in: list } }, { $set: { accessDisabled: disabled } });
  res.json({ matched: result.matchedCount, changed: result.modifiedCount });
});

// POST /api/members  (multipart: data=JSON, photo, signature, idProof)
router.post("/", memberUpload, async (req, res) => {
  const files = pickFiles(req.files);
  const input = parseFormData(req);
  if (!input) {
    await removeUploaded(files);
    return res.status(400).json({ message: "Invalid form data." });
  }

  const { data, errors } = validateMember(input, { files });
  Object.assign(errors, await checkFileContents(files));
  // One person, one plan: someone who is already a member changes plan with Change Membership.
  const existing = !errors.email && (await memberWithEmail(data.email));
  if (existing) {
    errors.email = `This person is already a member (${existing.membershipId}). Open that member and use "Change Membership" to change their plan.`;
  }
  // Membership ID typed by the admin (optional): empty = the next number automatically.
  const typedId = normalizeMembershipId(input.membershipId);
  if (typedId) {
    const problem = membershipIdProblem(typedId) || (await idProblem(typedId));
    if (problem) errors.membershipId = problem;
  }
  if (Object.keys(errors).length) {
    await removeUploaded(files);
    return validationFailed(res, errors);
  }

  await saveUploads(files, { label: `${data.name} (${data.email})` });
  const { payment, ...fields } = data;
  const expiryDate = computeExpiry(data.joinDate, MEMBERSHIP_TYPES[data.membershipType].validityMonths);
  const member = new Member({
    ...fields,
    membershipId: typedId || (await nextMembershipId(data.membershipType)),
    secretarySignature: currentSecretarySignature(), // the signature current at registration

    status: expiryDate && expiryDate < todayIST() ? "EXPIRED" : "ACTIVE",
    source: "ADMIN",
    planStartDate: data.joinDate,
    expiryDate,
    documents: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, toStoredFile(f)])),
  });
  const entry = await addPayment(member, { kind: "NEW", ...payment, periodFrom: data.joinDate, periodTo: expiryDate });

  try {
    await member.save();
  } catch (err) {
    await removeUploaded(files);
    if (err.code === 11000 && err.keyPattern && err.keyPattern.email) {
      return validationFailed(res, { email: EMAIL_TAKEN });
    }
    if (err.code === 11000 && err.keyPattern && err.keyPattern.membershipId) {
      return validationFailed(res, { membershipId: ID_TAKEN });
    }
    throw err;
  }

  // An open online application from the same person is no longer needed.
  await Application.updateMany(
    { email: member.email, status: { $in: Application.OPEN_STATUSES } },
    { $set: { status: "CANCELLED", cancelReason: "Registered by the admin." } }
  );

  const email = await trySend(() => sendCardEmail(member, "welcome", { payment: entry }));
  res.status(201).json({ member: serializeMember(member), email });
});

// GET /api/members/:id  — with the person's other plans (same email).
router.get("/:id", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const others = await Member.find({ email: member.email, _id: { $ne: member._id } }).sort({ joinDate: 1 }).lean();
  res.json({ member: serializeMember(member), otherPlans: others.map(serializeRow) });
});

// PUT /api/members/:id  (multipart; files are optional and replace the old ones)
router.put("/:id", memberUpload, async (req, res) => {
  const files = pickFiles(req.files);
  const member = await loadMember(req, res);
  if (!member) return removeUploaded(files);
  const input = parseFormData(req);
  if (!input) {
    await removeUploaded(files);
    return res.status(400).json({ message: "Invalid form data." });
  }

  const { data, errors } = validateMember(input, { files, existing: member });
  Object.assign(errors, await checkFileContents(files));
  // A changed email must not be another member's (one person, one member record).
  if (!errors.email && data.email !== member.email && (await memberWithEmail(data.email, member._id))) {
    errors.email = EMAIL_TAKEN;
  }
  // Membership ID: may be changed, but never to one another member has or a retired one.
  const typedId = normalizeMembershipId(input.membershipId);
  if (!typedId) errors.membershipId = "Enter the membership ID.";
  else if (typedId !== member.membershipId) {
    const problem = membershipIdProblem(typedId) || (await idProblem(typedId, member._id));
    if (problem) errors.membershipId = problem;
    else data.membershipId = typedId;
  }
  if (Object.keys(errors).length) {
    await removeUploaded(files);
    return validationFailed(res, errors);
  }

  await saveUploads(files, { label: `${data.membershipId || member.membershipId} ${data.name || member.name}` });
  const replaced = [];
  for (const [key, f] of Object.entries(files)) {
    if (member.documents[key] && member.documents[key].filename) replaced.push(member.documents[key].filename);
    member.documents[key] = toStoredFile(f);
  }
  delete data.membershipType;
  member.set(data);

  try {
    await member.save();
  } catch (err) {
    await removeUploaded(files);
    if (err.code === 11000 && err.keyPattern && err.keyPattern.email) {
      return validationFailed(res, { email: EMAIL_TAKEN });
    }
    if (err.code === 11000 && err.keyPattern && err.keyPattern.membershipId) {
      return validationFailed(res, { membershipId: ID_TAKEN });
    }
    throw err;
  }
  await removeStoredFiles(replaced);
  res.json({ member: serializeMember(member) });
});

// POST /api/members/:id/renew  { amount, mode, reference, date }
router.post("/:id/renew", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const months = MEMBERSHIP_TYPES[member.membershipType].validityMonths;
  if (!months) return res.status(400).json({ message: "Life memberships do not need renewal." });
  if (member.status === "INACTIVE") {
    return res.status(400).json({ message: "This member is debarred. Reinstate them before renewing." });
  }

  const errors = {};
  const payment = validatePayment(req.body || {}, errors, { defaultDate: todayIST(), prefix: "payment" });
  if (Object.keys(errors).length) return validationFailed(res, errors);

  // Still valid: extend from the current expiry. Already expired: start again from the payment date.
  const { periodFrom, periodTo } = renewalPeriod(member, payment.date);
  if (periodTo < todayIST()) {
    return validationFailed(res, { "payment.date": "This payment date would give a period that has already ended." });
  }

  member.expiryDate = periodTo;
  member.status = "ACTIVE";
  member.statusReason = "";
  const entry = await addPayment(member, { kind: "RENEWAL", ...payment, periodFrom, periodTo });
  await member.save();

  const email = await trySend(() => sendCardEmail(member, "renewal", { payment: entry }));
  res.json({ member: serializeMember(member), email });
});

// POST /api/members/:id/change-plan  { membershipType, amount, mode, reference, date }
// Change Membership: the member moves to another plan on this same record (paid plans only go up,
// Conference -> Annual -> Life; see PLAN_CHANGES in config/membership.js). The current plan
// ends on the change (payment) date and goes to planHistory; its membership ID and the QR of its
// ID card are retired. The new plan gets a brand-new ID and its validity runs from that date.
router.post("/:id/change-plan", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  if (member.status === "INACTIVE") {
    return res.status(400).json({ message: "This member is debarred. Reinstate them before changing the plan." });
  }

  const body = req.body || {};
  const newType = String(body.membershipType || "");
  const errors = {};
  if (!isMembershipType(newType)) errors.membershipType = "Select the new plan.";
  else if (newType === member.membershipType) errors.membershipType = "This is already the member's plan.";
  // The Institutional plan has other details (contact person, PAN) than a person's plans.
  else if (member.membershipType === "INSTITUTIONAL") errors.membershipType = "An institution can only hold the Institutional plan.";
  else if (newType === "INSTITUTIONAL") errors.membershipType = "The Institutional plan is for institutions. Register the institution as a new member.";
  // Paid plans only go up: Conference -> Annual -> Life.
  else if (!(PLAN_CHANGES[member.membershipType] || []).includes(newType)) {
    errors.membershipType = `${MEMBERSHIP_TYPES[member.membershipType].label}ship cannot be changed to ${MEMBERSHIP_TYPES[newType].label}ship. Memberships can only be upgraded: Conference → Annual → Life.`;
  }
  // People registered earlier may have a separate record for the new plan.
  else if (await Member.exists({ email: member.email, membershipType: newType, _id: { $ne: member._id } })) {
    errors.membershipType = "This person already has a separate record with this plan (from before). Open that record instead.";
  }

  // Honorary / Emeritus are conferred free.
  const paymentInput = isAdminOnlyType(newType) ? { ...body, amount: 0, mode: "Waived" } : body;
  const payment = validatePayment(paymentInput, errors, { defaultDate: todayIST(), prefix: "payment" });
  const changeDate = payment.date;
  const planStart = member.planStartDate || member.joinDate;
  if (changeDate && !errors["payment.date"] && planStart && changeDate < planStart) {
    errors["payment.date"] = "The change date cannot be before the current plan started.";
  }
  const newExpiry = isMembershipType(newType) && changeDate ? computeExpiry(changeDate, MEMBERSHIP_TYPES[newType].validityMonths) : null;
  if (newExpiry && newExpiry < todayIST() && !errors["payment.date"]) {
    errors["payment.date"] = "This date would give a period that has already ended.";
  }
  if (Object.keys(errors).length) return validationFailed(res, errors);

  const newId = await nextMembershipId(newType);
  member.planHistory.push({
    membershipType: member.membershipType,
    membershipId: member.membershipId,
    verifyToken: member.verifyToken,
    from: planStart,
    endedOn: changeDate,
    expiryDate: member.expiryDate,
    changedTo: newType,
    changedToId: newId,
  });
  member.membershipType = newType;
  member.membershipId = newId;
  member.verifyToken = crypto.randomBytes(16).toString("hex"); // the old card's QR stops verifying
  member.planStartDate = changeDate;
  member.expiryDate = newExpiry;
  member.status = "ACTIVE";
  member.statusReason = "";
  member.remindersSent = [];
  const entry = await addPayment(member, { kind: "CHANGE", ...payment, periodFrom: changeDate, periodTo: newExpiry });

  try {
    await member.save();
  } catch (err) {
    if (err.code === 11000 && err.keyPattern && err.keyPattern.email) {
      return validationFailed(res, { membershipType: "This person already has a separate record with this plan (from before). Open that record instead." });
    }
    throw err;
  }

  const email = await trySend(() => sendCardEmail(member, "planChange", { payment: entry }));
  res.json({ member: serializeMember(member), email });
});

// POST /api/members/:id/status { action: "deactivate", reason } | { action: "reinstate" }
router.post("/:id/status", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const action = req.body && req.body.action;
  const reason = String((req.body && req.body.reason) || "").trim();

  if (action === "deactivate") {
    if (!reason) return validationFailed(res, { reason: "Enter the reason for debarring this member." });
    if (reason.length > 300) return validationFailed(res, { reason: "Must be at most 300 characters." });
    member.status = "INACTIVE";
    member.statusReason = reason;
  } else if (action === "reinstate") {
    if (member.status !== "INACTIVE") return res.status(400).json({ message: "This member is not debarred." });
    const expired = member.expiryDate && member.expiryDate < todayIST();
    member.status = expired ? "EXPIRED" : "ACTIVE";
    member.statusReason = "";
  } else {
    return res.status(400).json({ message: "Unknown action." });
  }
  await member.save();
  res.json({ member: serializeMember(member) });
});

// POST /api/members/:id/rekyc-done { note } — the office marks re-KYC as done (e.g. the member
// verified in person, or DigiLocker could not be used). The next one is due in 3 years.
router.post("/:id/rekyc-done", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  if (!rekycDueOn(member)) return res.status(400).json({ message: "Re-KYC does not apply to this membership type." });
  const note = String((req.body && req.body.note) || "").trim();
  if (!note) return validationFailed(res, { note: "Enter how the identity was checked." });
  if (note.length > 300) return validationFailed(res, { note: "Must be at most 300 characters." });
  member.kycChecks.push({ at: new Date(), method: "Office", note });
  await member.save();
  res.json({ member: serializeMember(member) });
});

// GET /api/members/:id/card.pdf
router.get("/:id/card.pdf", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const pdf = await generateIdCard(member);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="ID-Card-${member.membershipId}.pdf"`);
  res.send(pdf);
});

// GET /api/members/:id/receipts/:paymentId.pdf
router.get("/:id/receipts/:paymentId.pdf", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const payment = member.payments.id(req.params.paymentId);
  if (!payment || !payment.receiptNo) return res.status(404).json({ message: "Receipt not found." });
  const pdf = await generateReceipt(member, payment);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="Receipt-${payment.receiptNo.replace(/\//g, "-")}.pdf"`);
  res.send(pdf);
});

// POST /api/members/:id/send-card
router.post("/:id/send-card", async (req, res) => {
  const member = await loadMember(req, res);
  if (!member) return;
  const email = await trySend(() => sendCardEmail(member, "resend"));
  if (!email.sent) return res.status(502).json({ message: `Email could not be sent: ${email.error}`, email });
  res.json({ message: "ID card emailed.", email });
});

// GET /api/members/:id/files/:kind  (photo | signature | idProof)
router.get("/:id/files/:kind", async (req, res) => {
  if (!isDocumentField(req.params.kind)) return res.status(404).json({ message: "Unknown document." });
  const member = await loadMember(req, res);
  if (!member) return;
  const doc = member.documents && member.documents[req.params.kind];
  if (!doc || !doc.filename) return res.status(404).json({ message: "Document not uploaded." });
  await sendStoredFile(res, doc, { onMissing: () => res.status(404).json({ message: "The file could not be found." }) });
});

module.exports = router;
