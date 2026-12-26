const express = require("express");
const Member = require("../members/Member");
const {
  MEMBERSHIP_TYPES,
  STATUSES,
  GENDERS,
  ID_PROOF_TYPES,
  PAYMENT_MODES,
  ORG_NAME,
  ORG_CODE,
  CONTACT,
  SOCIAL_LINKS,
  RENEWAL_OPENS_AFTER_DAYS,
  PENDING_APPLICATION_DAYS,
  DIGILOCKER_TYPES,
  PAYMENT_PAGES,
  PLAN_CHANGES,
} = require("../config/membership");
const content = require("../config/content");
const { activeProvider, paymentsProblem } = require("../payments/provider");
const { digilockerProblem } = require("../digilocker/provider");
const panCheck = require("../pan/service");
const { buildMemberFilter, pagination } = require("../members/query");
const { serializePublicRow, effectiveStatus, typeLabel } = require("../members/serialize");
const { sendStoredFile } = require("../documents/upload");
const visitors = require("./visitors");
const { isPlanDisabled, accessBlocked } = require("../settings/planAccess");
const { rekycRequired } = require("../members/rekyc");

const router = express.Router();

// GET /api/public/config — settings the frontend needs (types, fees, dropdowns, site text)
router.get("/config", (req, res) => {
  const provider = activeProvider();
  res.json({
    orgName: ORG_NAME,
    orgCode: ORG_CODE,
    // closed: switched off by the admin — not offered on the website (no new sign-ups).
    membershipTypes: Object.entries(MEMBERSHIP_TYPES).map(([key, t]) => ({ key, ...t, closed: isPlanDisabled(key) })),
    statuses: STATUSES,
    genders: GENDERS,    idProofTypes: ID_PROOF_TYPES,
    paymentModes: PAYMENT_MODES,
    contact: CONTACT,
    socialLinks: SOCIAL_LINKS,
    content,
    renewalOpensAfterDays: RENEWAL_OPENS_AFTER_DAYS,
    planChanges: PLAN_CHANGES, // Change Membership (admin): plan -> the plans it can move to
    pendingApplicationDays: PENDING_APPLICATION_DAYS,
    onlinePayments: {
      enabled: !paymentsProblem(),
      provider: provider && !paymentsProblem() ? provider.name : "",
    },
    paymentPages: PAYMENT_PAGES, // Zoho payment page per plan, used when online payments are off
    digilocker: {
      enabled: !digilockerProblem(),
      types: DIGILOCKER_TYPES,
    },
    panVerification: { enabled: panCheck.available() }, // Institutional join form; off while Cashfree is down
  });
});

// GET /api/public/members?search=&type=&status=&page=
// Listed members only, never with contact details. Every status is shown (Active, Expired,
// Debarred). Members whose access the admin has disabled are left out.
router.get("/members", async (req, res) => {
  const filter = { ...buildMemberFilter(req.query, ["name", "membershipId"]), showInPublicList: true };
  filter.accessDisabled = { $ne: true };
  const { page, limit, skip } = pagination(req.query, 50);
  const [items, total] = await Promise.all([
    Member.find(filter)
      // The plan start, Aadhaar and KYC dates are only for working out "Re-KYC due"; they are not sent.
      .select("name membershipId membershipType status joinDate expiryDate planStartDate aadhaar.verified aadhaar.verifiedAt kycChecks.at kycPending")
      .sort({ membershipId: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Member.countDocuments(filter),
  ]);
  res.json({ items: items.map(serializePublicRow), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// POST /api/public/presence { id } -> { online, visitors } — the strip at the bottom of the website
router.post("/presence", async (req, res) => {
  const id = req.body && req.body.id;
  if (!visitors.isVisitorId(id)) return res.status(400).json({ message: "Invalid visitor id." });
  res.json(await visitors.ping(id));
});

const validToken = (t) => /^[a-f0-9]{32}$/.test(String(t || ""));

// GET /api/public/verify/:token — target of the QR code on the ID card
router.get("/verify/:token", async (req, res) => {
  if (!validToken(req.params.token)) return res.status(404).json({ message: "No membership found for this card." });
  const m = await Member.findOne({ verifyToken: req.params.token }).lean();
  if (!m) {
    // The card of a plan that was changed (upgrade / downgrade): no longer valid.
    const old = await Member.findOne({ "planHistory.verifyToken": req.params.token }, "name planHistory membershipType accessDisabled").lean();
    const plan = old && old.planHistory.find((p) => p.verifyToken === req.params.token);
    if (!plan) return res.status(404).json({ message: "No membership found for this card." });
    if (accessBlocked(old)) return res.json({ status: "DISABLED" });
    return res.json({
      name: old.name,
      membershipId: plan.membershipId,
      membershipType: plan.membershipType,
      typeLabel: typeLabel(plan.membershipType),
      status: "REPLACED",
      endedOn: plan.endedOn,
      changedToLabel: typeLabel(plan.changedTo),
      hasPhoto: false,
    });
  }
  // This member's access disabled by the admin: the card no longer counts as valid and none of
  // the member's details are shown.
  if (accessBlocked(m)) return res.json({ status: "DISABLED" });
  // Re-KYC due and not done: the card is not valid until the member verifies again.
  if (rekycRequired(m)) return res.json({ status: "REKYC" });
  res.json({
    name: m.name,
    membershipId: m.membershipId,
    membershipType: m.membershipType,
    typeLabel: typeLabel(m.membershipType),
    status: effectiveStatus(m),
    joinDate: m.joinDate,
    expiryDate: m.expiryDate,
    hasPhoto: !!(m.documents && m.documents.photo && m.documents.photo.filename),
  });
});

// GET /api/public/verify/:token/photo — lets the person checking compare the face on the card
router.get("/verify/:token/photo", async (req, res) => {
  if (!validToken(req.params.token)) return res.status(404).end();
  const m = await Member.findOne({ verifyToken: req.params.token })
    .select("documents.photo membershipType accessDisabled joinDate planStartDate aadhaar.verified aadhaar.verifiedAt kycChecks.at kycPending")
    .lean();
  if (!m || accessBlocked(m) || rekycRequired(m)) return res.status(404).end();
  const photo = m.documents && m.documents.photo;
  if (!photo || !photo.filename) return res.status(404).end();
  await sendStoredFile(res, photo, { cacheControl: "private, max-age=300" });
});

module.exports = router;
