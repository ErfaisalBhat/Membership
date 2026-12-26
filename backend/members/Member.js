const crypto = require("crypto");
const mongoose = require("mongoose");
const { STATUSES } = require("../config/membership");
const { personFields } = require("./memberFields");

const paymentSchema = new mongoose.Schema(
  {
    // CHANGE = the admin moved the member to another plan (upgrade / downgrade).
    kind: { type: String, enum: ["NEW", "RENEWAL", "CHANGE"], required: true },
    amount: { type: Number, required: true },
    mode: { type: String, required: true }, // UPI, Cash ... or "Online"
    reference: { type: String, default: "" },
    date: { type: Date, required: true },
    periodFrom: Date,
    periodTo: Date, // null for Life
    receiptNo: { type: String, default: "" }, // empty for ₹0 (waived) payments
    source: { type: String, enum: ["OFFLINE", "ONLINE"], default: "OFFLINE" },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentOrder", default: null },
  },
  { timestamps: true }
);

// A plan the member held before an upgrade / downgrade. It ended on `endedOn`; its ID and the
// QR token of its ID card are retired (never given again, the old card no longer verifies).
const pastPlanSchema = new mongoose.Schema(
  {
    membershipType: { type: String, required: true },
    membershipId: { type: String, required: true },
    verifyToken: { type: String, default: "" },
    from: Date, // when this plan started
    endedOn: Date, // the date of the change
    expiryDate: Date, // what its expiry was (null = lifetime)
    changedTo: String, // the plan it was changed to
    changedToId: String,
  },
  { _id: true, timestamps: true }
);

const memberSchema = new mongoose.Schema(
  {
    ...personFields,
    // One person (email) = one member record = one plan = one membership ID. The plan is
    // changed on this record (POST /api/members/:id/change-plan); the old one goes to planHistory.
    // (People registered earlier may still have one record per plan.)
    email: { ...personFields.email, index: true },
    // The Society's old records do not always have a mobile number (members/importMembers.js).
    whatsapp: { ...personFields.whatsapp, required() { return this.source !== "IMPORT"; } },

    // Never used by another member, nor an ID retired by a plan change (members.routes.js idProblem).
    membershipId: { type: String, required: true, index: true },
    // Start of the current plan: the joining date, or the date of the last plan change.
    planStartDate: { type: Date, default: null },
    planHistory: { type: [pastPlanSchema], default: [] },
    status: { type: String, enum: STATUSES, default: "ACTIVE", index: true },
    statusReason: { type: String, default: "" },
    // Access disabled by the admin (Members page or the member's page): cannot log in, download
    // the ID card or have the card verified. Not a debarment: the status is unchanged.
    accessDisabled: { type: Boolean, default: false, index: true },

    // ADMIN = registered by the admin; ONLINE = joined and paid on the website;
    // IMPORT = an earlier member brought in from the Society's records (members/importMembers.js).
    source: { type: String, enum: ["ADMIN", "ONLINE", "IMPORT"], default: "ADMIN" },

    joinDate: { type: Date, required: true },
    expiryDate: { type: Date, default: null, index: true }, // null = never expires
    payments: [paymentSchema],

    remarks: { type: String, default: "" },

    // Re-KYC (members/rekyc.js): every completed one, newest last. method "DigiLocker" = the
    // member verified their Aadhaar; "Office" = the admin marked it done. Only the last 4
    // digits of the Aadhaar number are kept.
    kycChecks: {
      type: [
        new mongoose.Schema(
          {
            at: { type: Date, required: true },
            method: { type: String, enum: ["DigiLocker", "Office"], required: true },
            nameOnAadhaar: { type: String, default: "" },
            last4: { type: String, default: "" },
            verificationId: { type: String, default: "" },
            note: { type: String, default: "" },
            // The member's details this re-KYC replaced (members/rekycUpdate.js). Only kept in
            // the database, never sent to the browser.
            previous: { type: Object },
          },
          { _id: true }
        ),
      ],
      default: [],
    },
    // Imported and not verified yet: re-KYC is due now, whatever the joining date. Until it is
    // done the member gets no email except the login code.
    kycPending: { type: Boolean, default: false, index: true },
    // An imported member's last DigiLocker attempt whose Aadhaar name was not the name in the
    // Society's records. Shown to the admin only.
    kycMismatch: {
      at: { type: Date, default: null },
      nameOnAadhaar: { type: String, default: "" },
      last4: { type: String, default: "" },
    },

    // The Secretary's signature on this member's ID card: the one current when they were
    // registered (settings/secretarySignature.js). "" = the original signature. Never changed
    // afterwards, so a new signature only appears on cards of members registered later.
    secretarySignature: { type: String, default: "" },

    // Random token used in the ID card QR code, so the verify link can't be guessed.
    verifyToken: {
      type: String,
      unique: true,
      default: () => crypto.randomBytes(16).toString("hex"),
    },
    // The copy of the ID card in Google Drive (idcard/cardStore.js).
    idCardFile: {
      driveId: { type: String, default: "" },
      fingerprint: { type: String, default: "" },
      savedAt: { type: Date, default: null },
    },
    // Keys like "2027-03-31:30" so each reminder is sent once per expiry date.
    remindersSent: { type: [String], default: [] },
  },
  { timestamps: true }
);

// Kept from when a person could hold several plans (one record each); new members are limited
// to one record per email in members.routes.js.
memberSchema.index({ email: 1, membershipType: 1 }, { unique: true });
memberSchema.index({ membershipId: 1, membershipType: 1 }, { unique: true });
// Retired IDs and old card tokens are looked up when giving IDs and verifying cards.
memberSchema.index({ "planHistory.membershipId": 1 });
memberSchema.index({ "planHistory.verifyToken": 1 });

module.exports = mongoose.model("Member", memberSchema);
