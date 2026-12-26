const { REKYC_TYPES, REKYC_YEARS } = require("../config/membership");
const { todayIST, addDays, addMonths } = require("../shared/dates");

// Re-KYC for Life and Institutional members: every REKYC_YEARS years, counted from their last
// KYC, they verify their Aadhaar through DigiLocker again. On the due date their access is
// blocked (only the re-KYC step in their account works, and their card does not verify) until
// they do it, or the office marks it done.
//
// The last KYC is the latest of: the last re-KYC, the Aadhaar check on the join form, the
// start of the current plan (an upgrade to Life starts the count again) and the joining date.
//
// Life members imported from the Society's old records (Member.kycPending, members/importLife.js)
// have had no KYC here: theirs is due from the day they were imported, whatever the joining date.

const appliesTo = (member) => !!member && REKYC_TYPES.includes(member.membershipType);
const isPending = (member) => appliesTo(member) && !!member.kycPending;

function lastKycDate(member) {
  const checks = member.kycChecks || [];
  const dates = [
    checks.length ? checks[checks.length - 1].at : null,
    member.aadhaar && member.aadhaar.verified ? member.aadhaar.verifiedAt : null,
    member.planStartDate,
    member.joinDate,
  ]
    .filter(Boolean)
    .map((d) => new Date(d));
  return dates.length ? new Date(Math.max(...dates)) : null;
}

// The day re-KYC is due, or null for plans without re-KYC.
function rekycDueOn(member) {
  if (!appliesTo(member)) return null;
  if (isPending(member)) return member.createdAt || todayIST();
  const last = lastKycDate(member);
  if (!last) return null;
  const day = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate()));
  return addMonths(day, REKYC_YEARS * 12);
}

// True from the due date until re-KYC is done.
function rekycRequired(member) {
  if (isPending(member)) return true;
  const due = rekycDueOn(member);
  return !!due && todayIST() >= due;
}

// An imported member who has verified but has no signature on record (DigiLocker has none): they
// upload it next, and only then is the ID card complete, emailed and open for download.
function signatureNeeded(member) {
  if (!member || member.source !== "IMPORT" || rekycRequired(member)) return false;
  const signature = member.documents && member.documents.signature;
  return !(signature && signature.filename);
}

// For the member's account and the admin.
function rekycInfo(member) {
  if (!appliesTo(member)) return null;
  const checks = member.kycChecks || [];
  return {
    required: rekycRequired(member),
    pending: isPending(member), // imported, never verified yet
    dueOn: rekycDueOn(member),
    lastKycOn: isPending(member) ? null : lastKycDate(member),
    last: checks.length ? checks[checks.length - 1] : null,
  };
}

// MongoDB filter: members whose re-KYC is due (for the admin's "Re-KYC due" tab).
function rekycDueFilter() {
  // Last KYC on or before this day (any time of it) = due. Dates with a time of day (re-KYC,
  // Aadhaar check, plan change) are compared by day, like rekycDueOn does.
  const before = addDays(addMonths(todayIST(), -REKYC_YEARS * 12), 1);
  const notAfter = (field) => ({ $or: [{ [field]: null }, { [field]: { $lt: before } }] });
  return {
    membershipType: { $in: REKYC_TYPES },
    $or: [
      { kycPending: true },
      {
        joinDate: { $lt: before },
        $and: [
          notAfter("planStartDate"),
          { $or: [{ "aadhaar.verified": { $ne: true } }, notAfter("aadhaar.verifiedAt")] },
          { kycChecks: { $not: { $elemMatch: { at: { $gte: before } } } } },
        ],
      },
    ],
  };
}

module.exports = { rekycDueOn, rekycRequired, signatureNeeded, rekycInfo, rekycDueFilter, lastKycDate };
