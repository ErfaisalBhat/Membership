const express = require("express");
const mongoose = require("mongoose");
const Application = require("../join/Application");
const Member = require("../members/Member");
const PaymentOrder = require("../payments/PaymentOrder");
const ZohoPayment = require("../payments/ZohoPayment");
const { referenceRegex, verifyApplication } = require("../payments/zohoPage");
const { coversFee, withoutSurcharge } = require("../payments/amounts");
const { MEMBERSHIP_TYPES, PAYMENT_PAGES, isMembershipType } = require("../config/membership");
const { currentFees, saveFees } = require("../settings/fees");
const { planAccessInfo, setPlanEnabled } = require("../settings/planAccess");
const { requireAdmin } = require("../auth/requireAdmin");
const { validatePayment } = require("../members/validateMember");
const { serializeApplication } = require("../members/serialize");
const { pagination } = require("../members/query");
const { todayIST, displayDate } = require("../shared/dates");
const { sendCsv } = require("../shared/csv");
const { isDocumentField, sendStoredFile, memberUpload, pickFiles, checkFileContents, removeUploaded } = require("../documents/upload");
const {
  secretarySignatureInfo,
  secretarySignatureImage,
  currentSecretarySignature,
  saveSecretarySignature,
} = require("../settings/secretarySignature");
const { sendCardEmail, sendApplicationApprovedEmail, sendApplicationRejectedEmail, sendApplicationResetEmail, trySend } = require("../mail/mailer");
const { providerByName, paymentsProblem, activeProvider } = require("../payments/provider");
const {
  createMemberFromApplication,
  registerPaidApplication,
  confirmFromBrowser,
  serializeOrder,
  orderNote,
  closeUnfinishedOrders,
} = require("../payments/service");

// Admin pages for online sign-ups and payments. Mounted at /api/admin.

const router = express.Router();
router.use(requireAdmin);

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const one = (v) => (Array.isArray(v) ? v[0] : v);

function searchFilter(query, fields) {
  const search = String(one(query.search) || "").trim().slice(0, 100);
  if (!search) return {};
  const rx = new RegExp(escapeRegex(search), "i");
  return { $or: fields.map((f) => ({ [f]: rx })) };
}

async function loadById(Model, id, res, label) {
  if (!mongoose.isValidObjectId(id)) {
    res.status(404).json({ message: `${label} not found.` });
    return null;
  }
  const doc = await Model.findById(id);
  if (!doc) res.status(404).json({ message: `${label} not found.` });
  return doc;
}

// ---------- Overview ----------

// GET /api/admin/overview — numbers for the admin dashboard cards.
router.get("/overview", async (req, res) => {
  const [pendingApplications, approvedApplications] = await Promise.all([
    Application.countDocuments({ status: "PENDING" }),
    Application.countDocuments({ status: "APPROVED" }),
  ]);
  res.json({
    pendingApplications,
    approvedApplications,
    onlinePayments: { enabled: !paymentsProblem(), provider: activeProvider() ? activeProvider().name : "", problem: paymentsProblem() },
  });
});

// ---------- Plan fees ----------

// GET /api/admin/fees -> { fees: [{ key, label, fee, regularFee }], paymentPages }
router.get("/fees", (req, res) => {
  res.json({ fees: currentFees(), paymentPages: Object.keys(PAYMENT_PAGES) });
});

// PUT /api/admin/fees { fees: { ANNUAL: { fee, regularFee }, ... } }
// New applicants and renewals pay the new fees at once. Payments already made keep their amount.
router.put("/fees", async (req, res) => {
  const result = await saveFees(req.body && req.body.fees, req.admin && req.admin.email);
  if (result.errors) return res.status(400).json({ message: "Please correct the highlighted fees.", errors: result.errors });
  res.json(result);
});

// ---------- Switching a plan off (Conference) ----------

// GET /api/admin/plan-access -> { plans: [{ key, label, enabled }] }
router.get("/plan-access", (req, res) => {
  res.json({ plans: planAccessInfo() });
});

// PUT /api/admin/plan-access { type, enabled }
// Off: the plan is not shown on the website and takes no new applications or payments.
// Its existing members keep their account, ID card and renewals. On: the plan is offered again.
router.put("/plan-access", async (req, res) => {
  const { type, enabled } = req.body || {};
  if (typeof enabled !== "boolean" || !(await setPlanEnabled(type, enabled, req.admin && req.admin.email))) {
    return res.status(400).json({ message: "This plan cannot be switched on or off." });
  }
  res.json({ plans: planAccessInfo() });
});

// ---------- Secretary's signature on ID cards ----------

// GET /api/admin/secretary-signature -> { custom, originalName, updatedAt, updatedBy }
router.get("/secretary-signature", (req, res) => {
  res.json(secretarySignatureInfo());
});

// GET /api/admin/secretary-signature/image — the signature new members get now.
router.get("/secretary-signature/image", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("png").send(await secretarySignatureImage(currentSecretarySignature()));
});

// PUT /api/admin/secretary-signature (multipart, field "signature": a JPG or PNG)
// Only members registered from now on (including applications not yet approved) get it.
router.put("/secretary-signature", memberUpload, async (req, res) => {
  const files = pickFiles(req.files);
  const file = files.signature;
  // Only the signature field is used here; anything else sent along is removed.
  await removeUploaded(Object.fromEntries(Object.entries(files).filter(([k]) => k !== "signature")));
  if (!file) return res.status(400).json({ message: "Choose the signature image (JPG or PNG)." });
  const problems = await checkFileContents({ signature: file });
  if (Object.keys(problems).length) {
    await removeUploaded({ signature: file });
    return res.status(400).json({ message: "The signature must be a valid JPG or PNG image." });
  }
  res.json(await saveSecretarySignature(file, req.admin && req.admin.email));
});

// ---------- Applications ----------

// GET /api/admin/applications?status=PENDING&type=&search=&page=&limit=
router.get("/applications", async (req, res) => {
  const status = ["UNPAID", "PENDING", "APPROVED", "PAID", "REJECTED", "CANCELLED"].includes(one(req.query.status)) ? one(req.query.status) : "PENDING";
  const filter = { status, ...searchFilter(req.query, ["name", "email", "whatsapp"]) };
  if (isMembershipType(one(req.query.type))) filter.membershipType = one(req.query.type);
  // Rejected ones newest rejection first; the others by when they applied.
  const sort = status === "REJECTED" ? { reviewedAt: -1, createdAt: -1 } : { createdAt: -1 };
  const { page, limit, skip } = pagination(req.query);
  const [items, total] = await Promise.all([
    Application.find(filter).sort(sort).skip(skip).limit(limit),
    Application.countDocuments(filter),
  ]);
  // Last payment attempt per application, so the admin can see failed tries.
  const orders = await PaymentOrder.find({ applicationId: { $in: items.map((a) => a._id) } })
    .sort({ createdAt: -1 })
    .select("applicationId status createdAt")
    .lean();
  const lastAttempt = {};
  for (const o of orders) if (!lastAttempt[o.applicationId]) lastAttempt[o.applicationId] = { status: o.status, at: o.createdAt };

  res.json({
    items: items.map((a) => ({ ...serializeApplication(a), lastAttempt: lastAttempt[a._id] || null })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  });
});

// GET /api/admin/applications/export.csv?status=REJECTED&type=&search=  (same filters as the list;
// before /applications/:id so "export.csv" is not taken for an application ID)
router.get("/applications/export.csv", async (req, res) => {
  const status = ["UNPAID", "PENDING", "APPROVED", "PAID", "REJECTED", "CANCELLED"].includes(one(req.query.status)) ? one(req.query.status) : "PENDING";
  const filter = { status, ...searchFilter(req.query, ["name", "email", "whatsapp"]) };
  if (isMembershipType(one(req.query.type))) filter.membershipType = one(req.query.type);
  const sort = status === "REJECTED" ? { reviewedAt: -1, createdAt: -1 } : { createdAt: -1 };
  const items = await Application.find(filter).sort(sort).lean();
  const header = [
    "Name", "Contact Person", "Email", "WhatsApp", "Plan", "Status", "Applied On", "Reviewed On", "Reason",
    "Gender", "Date of Birth", "Father's / Husband's Name", "Mother's Name", "Address Line 1", "Address Line 2", "City", "State",
    "Pincode", "Institution", "Department", "Designation", "ID Proof", "Aadhaar Verified", "PAN",
  ];
  const rows = items.map((a) => [
    a.name, a.contactPerson, a.email, a.whatsapp, MEMBERSHIP_TYPES[a.membershipType]?.label || a.membershipType,
    a.status, displayDate(a.createdAt), displayDate(a.reviewedAt), a.reviewNote || a.cancelReason,
    a.gender, displayDate(a.dob), a.fatherName, a.motherName, a.address?.line1, a.address?.line2, a.address?.city,
    a.address?.state, a.address?.pincode, a.affiliation?.institution, a.affiliation?.department,
    a.affiliation?.designation, a.idProofType, a.aadhaar?.verified ? "Yes" : "No", a.pan?.number,
  ]);
  sendCsv(res, `applications-${status.toLowerCase()}`, header, rows);
});

// GET /api/admin/applications/:id
router.get("/applications/:id", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  // Zoho payment page: check again in case Zoho's webhook arrived after the applicant submitted.
  if (application.status === "PENDING" && application.paidOnPage && !application.paymentVerified) {
    await verifyApplication(application);
  }
  const orders = await PaymentOrder.find({ applicationId: application._id }).sort({ createdAt: -1 }).lean();
  // Paid on the payment page: the payment as reported by the webhook (transaction ID, amount ...).
  // amount: without the gateway's convenience fee.
  const page = application.paymentReference
    ? await ZohoPayment.findOne({ paymentId: referenceRegex(application.paymentReference) }).lean()
    : null;
  const planFee = MEMBERSHIP_TYPES[application.membershipType]?.fee;
  const pagePayment = application.paymentReference
    ? {
        transactionId: application.paymentReference,
        status: page ? page.status : "",
        amount: page ? withoutSurcharge(page.amount, planFee) : 0,
        method: page ? page.method : "",
        paidAt: page ? page.paidAt || page.createdAt : null,
      }
    : null;
  res.json({ application: serializeApplication(application, { full: true }), orders: orders.map(serializeOrder), pagePayment });
});

// GET /api/admin/applications/:id/files/:kind
router.get("/applications/:id/files/:kind", async (req, res) => {
  if (!isDocumentField(req.params.kind)) return res.status(404).json({ message: "Unknown document." });
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  const doc = application.documents && application.documents[req.params.kind];
  if (!doc || !doc.filename) return res.status(404).json({ message: "Document not uploaded." });
  await sendStoredFile(res, doc, { onMissing: () => res.status(404).json({ message: "The file could not be found." }) });
});

const isOpen = (application) => Application.OPEN_STATUSES.includes(application.status);

// The online payment an application was paid with beforehand (pay-first flow), if any.
const paidOrderOf = (application) => (application.paymentOrderId ? PaymentOrder.findById(application.paymentOrderId) : null);

// Rejected or cancelled after paying: note on the payment that it is not used yet (it shows
// under Payments -> Needs attention). It is kept for the applicant's next application, which
// clears the note. No refunds are made.
async function flagUnusedPayment(application, what) {
  const order = await paidOrderOf(application);
  if (!order || order.status !== "PAID" || order.memberId) return false;
  order.failureReason = `Application ${what}. The payment is kept for this applicant's next application.`;
  await order.save();
  return true;
}

// POST /api/admin/applications/:id/approve
// Paid beforehand (pay-first flow): the member is registered now and the ID card emailed.
// Older unpaid applications: the applicant is emailed a link to pay.
router.post("/applications/:id/approve", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  if (application.status !== "PENDING") return res.status(400).json({ message: "Only applications waiting for review can be approved." });
  if (await Member.exists({ email: application.email })) {
    return res.status(409).json({ message: "A member with this email address already exists." });
  }
  if (application.paymentOrderId) {
    const order = await paidOrderOf(application);
    if (!order || order.status !== "PAID" || order.memberId) {
      return res.status(400).json({ message: "The payment for this application is no longer available, so it cannot be approved." });
    }
    application.reviewedAt = new Date();
    application.reviewNote = "";
    const { member, email } = await registerPaidApplication(application, order);
    return res.json({
      application: serializeApplication(application, { full: true }),
      memberId: member._id,
      membershipId: member.membershipId,
      email,
    });
  }
  if (application.paidOnPage || application.paymentReference) {
    // Paid on the Zoho payment page (verified by the webhook, or checked by the admin in Zoho).
    application.reviewedAt = new Date();
    application.reviewNote = "";
    // The amount Zoho actually received (the fee may have changed since); else the current fee.
    // A payment that is the fee plus Zoho's convenience fee is recorded as the fee.
    const zoho = application.paymentReference ? await ZohoPayment.findOne({ paymentId: referenceRegex(application.paymentReference) }).lean() : null;
    const fee = MEMBERSHIP_TYPES[application.membershipType].fee;
    const { member, entry } = await createMemberFromApplication(application, {
      amount: zoho && zoho.amount > 0 && !coversFee(zoho.amount, fee) ? zoho.amount : fee,
      mode: "Online",
      reference: application.paymentReference ? String(application.paymentReference).slice(0, 100) : "Online payment page",
      date: todayIST(),
      source: "OFFLINE",
    });
    if (application.paymentReference) {
      await ZohoPayment.updateOne({ paymentId: referenceRegex(application.paymentReference) }, { $set: { applicationId: application._id } });
    }
    const email = await trySend(() => sendCardEmail(member, "welcome", { payment: entry }));
    return res.json({ application: serializeApplication(application, { full: true }), memberId: member._id, membershipId: member.membershipId, email });
  }
  application.status = "APPROVED";
  application.reviewedAt = new Date();
  application.reviewNote = "";
  await application.save();
  const email = await trySend(() => sendApplicationApprovedEmail(application));
  res.json({ application: serializeApplication(application, { full: true }), email });
});

// POST /api/admin/applications/:id/reject { reason }
// The reason is emailed to the applicant; the uploaded documents are kept.
router.post("/applications/:id/reject", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  if (!isOpen(application)) return res.status(400).json({ message: "Only applications waiting for review or payment can be rejected." });
  const reason = String((req.body && req.body.reason) || "").trim().slice(0, 500);
  if (!reason) return res.status(400).json({ message: "Enter the reason. It is sent to the applicant.", errors: { reason: "Enter the reason." } });

  application.status = "REJECTED";
  application.reviewedAt = new Date();
  application.reviewNote = reason;
  // The Zoho payment ID is not genuine: it is not carried over to a new application.
  if (req.body && req.body.paymentNotFound && application.paidOnPage) {
    application.invalidPaymentReference = application.paymentReference || "(none)";
    application.paymentReference = "";
    application.paidOnPage = false;
  }
  await application.save(); // its documents are kept (stored files are never deleted)
  await PaymentOrder.updateMany(
    { applicationId: application._id, status: "CREATED" },
    { $set: { status: "FAILED", failureReason: "Closed: the application was rejected." } }
  );
  // A payment Zoho confirmed is kept for a new application (see join.routes unusedPaymentReference).
  const paid = (await flagUnusedPayment(application, "rejected")) || !!application.paymentReference;
  const email = await trySend(() => sendApplicationRejectedEmail(application, reason, { paid }));
  res.json({ application: serializeApplication(application, { full: true }), email });
});

// POST /api/admin/applications/:id/reset
// The applicant fills the application form again; a payment they made is kept. The rejection is
// withdrawn (the application is closed as "Reset", so the join page no longer shows "not
// approved"), and the applicant is emailed a link to the form. Their new application takes over
// the payment automatically (join.routes: unusedPaidOrder / unusedPaymentReference), so they do
// not pay again. Its documents are kept.
router.post("/applications/:id/reset", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  if (application.status !== "REJECTED") return res.status(400).json({ message: "Only rejected applications can be reset." });
  if (await Member.exists({ email: application.email })) {
    return res.status(409).json({ message: "A member with this email address already exists." });
  }
  if (await Application.exists({ _id: { $ne: application._id }, email: application.email, status: { $in: Application.OPEN_STATUSES } })) {
    return res.status(409).json({ message: "This applicant has already submitted a new application." });
  }

  // Is the payment of this application still unused (so the new application takes it over)?
  const order = await paidOrderOf(application);
  const orderKept = !!order && order.status === "PAID" && !order.memberId;
  const referenceKept =
    !!application.paymentReference &&
    !(await Application.exists({
      _id: { $ne: application._id },
      paymentReference: application.paymentReference,
      status: { $nin: ["REJECTED", "CANCELLED"] },
    }));

  application.status = "CANCELLED";
  application.cancelReason = "Reset by the office: the applicant fills the form again.";
  await application.save(); // its documents are kept
  if (orderKept) {
    order.failureReason = "Application reset. The payment is kept for this applicant's new application.";
    await order.save();
  }
  const paid = orderKept || referenceKept;
  const email = await trySend(() => sendApplicationResetEmail(application, { paid, amount: orderKept ? order.amount : null }));
  console.log(`[APPLICATION] ${application._id} (${application.email}): reset by ${(req.admin && req.admin.email) || "admin"}${paid ? ", payment kept" : ""}.`);
  res.json({ application: serializeApplication(application, { full: true }), paid, email });
});

// POST /api/admin/applications/:id/record-payment { amount, mode, reference, date }
// The applicant paid offline (bank transfer, cash ...): approve and register them now.
router.post("/applications/:id/record-payment", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  if (!isOpen(application)) return res.status(400).json({ message: "Only applications waiting for review or payment can be registered." });
  if (application.paymentOrderId) {
    return res.status(400).json({ message: "This applicant has already paid online. Use Approve to register them." });
  }
  if (await Member.exists({ email: application.email })) {
    return res.status(409).json({ message: "A member with this email address already exists." });
  }

  const errors = {};
  const payment = validatePayment(req.body || {}, errors, { defaultDate: todayIST(), prefix: "payment" });
  if (Object.keys(errors).length) return res.status(400).json({ message: "Please correct the highlighted fields.", errors });

  if (!application.reviewedAt) application.reviewedAt = new Date();
  const { member, entry } = await createMemberFromApplication(application, { ...payment, source: "OFFLINE" });
  await PaymentOrder.updateMany(
    { applicationId: application._id, status: "CREATED" },
    { $set: { status: "FAILED", failureReason: "Closed: the applicant paid offline." } }
  );
  const email = await trySend(() => sendCardEmail(member, "welcome", { payment: entry }));
  res.json({ memberId: member._id, membershipId: member.membershipId, email });
});

// POST /api/admin/applications/:id/cancel { reason }
router.post("/applications/:id/cancel", async (req, res) => {
  const application = await loadById(Application, req.params.id, res, "Application");
  if (!application) return;
  if (!isOpen(application)) return res.status(400).json({ message: "Only applications waiting for review or payment can be cancelled." });
  application.status = "CANCELLED";
  application.cancelReason = String((req.body && req.body.reason) || "Cancelled by the admin.").slice(0, 300);
  await application.save(); // its documents are kept
  await flagUnusedPayment(application, "cancelled");
  res.json({ application: serializeApplication(application) });
});

// ---------- Payments (online orders) ----------

function paymentFilter(query) {
  const filter = { ...searchFilter(query, ["name", "email", "orderNo", "providerPaymentId", "receiptNo"]) };
  const status = one(query.status);
  if (["CREATED", "PAID", "FAILED"].includes(status)) filter.status = status;
  // ?final=1: only payments that ended (paid or failed), e.g. the Dashboard's recent list.
  else if (one(query.final) === "1") filter.status = { $in: ["PAID", "FAILED"] };
  const purpose = one(query.purpose);
  if (["NEW", "RENEWAL"].includes(purpose)) filter.purpose = purpose;
  if (one(query.attention) === "1") {
    filter.failureReason = { $ne: "" };
    filter.status = { $in: ["PAID", "CREATED"] };
  }
  return filter;
}

// GET /api/admin/payments/export.csv  (same filters as the list)
router.get("/payments/export.csv", async (req, res) => {
  await closeUnfinishedOrders();
  const orders = await PaymentOrder.find(paymentFilter(req.query)).sort({ createdAt: -1 }).lean();
  const members = await Member.find({ _id: { $in: orders.map((o) => o.memberId).filter(Boolean) } }).select("membershipId").lean();
  const membershipIds = new Map(members.map((m) => [String(m._id), m.membershipId]));

  const STATUS = { PAID: "Paid", CREATED: "In progress", FAILED: "Failed" };
  const header = [
    "Date", "Order No", "Name", "Email", "Membership ID", "For", "Plan", "Amount", "Currency", "Status",
    "Paid On", "Receipt No", "Method", "Transaction ID", "Period From", "Period To", "Note",
  ];
  const rows = orders.map((o) => [
    displayDate(o.createdAt), o.orderNo, o.name, o.email, (o.memberId && membershipIds.get(String(o.memberId))) || "",
    o.purpose === "NEW" ? "New membership" : "Renewal", MEMBERSHIP_TYPES[o.membershipType]?.label || o.membershipType,
    o.amount, o.currency, STATUS[o.status] || o.status, o.paidAt ? displayDate(o.paidAt) : "", o.receiptNo,
    o.paymentMethod, o.providerPaymentId, o.periodFrom ? displayDate(o.periodFrom) : "",
    o.periodFrom ? (o.periodTo ? displayDate(o.periodTo) : "Lifetime") : "", orderNote(o.failureReason),
  ]);
  sendCsv(res, "payments", header, rows);
});

// GET /api/admin/payments?status=&purpose=&search=&attention=1&page=
router.get("/payments", async (req, res) => {
  await closeUnfinishedOrders(); // attempts left open for over 20 minutes show as failed
  const filter = paymentFilter(req.query);
  const { page, limit, skip } = pagination(req.query);
  const [items, total] = await Promise.all([
    PaymentOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    PaymentOrder.countDocuments(filter),
  ]);
  // Flag orders whose member / application record no longer exists, so the page
  // doesn't link to a "not found" screen.
  const memberIds = items.map((o) => o.memberId).filter(Boolean);
  const appIds = items.map((o) => o.applicationId).filter(Boolean);
  const [members, apps] = await Promise.all([
    Member.find({ _id: { $in: memberIds } }).select("_id").lean(),
    Application.find({ _id: { $in: appIds } }).select("_id").lean(),
  ]);
  const haveMember = new Set(members.map((m) => String(m._id)));
  const haveApp = new Set(apps.map((a) => String(a._id)));
  res.json({
    items: items.map((o) => ({
      ...serializeOrder(o),
      memberMissing: !!o.memberId && !haveMember.has(String(o.memberId)),
      applicationMissing: !!o.applicationId && !haveApp.has(String(o.applicationId)),
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  });
});

// POST /api/admin/payments/:id/check — ask the gateway again (e.g. a webhook was missed).
router.post("/payments/:id/check", async (req, res) => {
  const order = await loadById(PaymentOrder, req.params.id, res, "Payment");
  if (!order) return;
  if (order.status !== "CREATED" && !(order.status === "FAILED" && order.provider !== "test")) {
    return res.status(400).json({ message: "Only open or failed payments can be checked." });
  }
  if (!providerByName(order.provider)) return res.status(400).json({ message: "Unknown payment provider." });
  const updated = await confirmFromBrowser(order, {});
  res.json({ order: serializeOrder(updated) });
});

module.exports = router;
