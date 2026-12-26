const { MEMBERSHIP_TYPES } = require("../config/membership");
const { rekycRequired } = require("./rekyc");
const { renewalInfo } = require("./renewal");

// What a member brought in from the Society's old records (members/importMembers.js) still has to
// do after logging in. One step at a time; the account opens when all are done:
//
//   PAYMENT    plans that expire (Annual, Conference): pay the renewal fee. Life members have nothing to pay.
//   REKYC      verify through DigiLocker, which fills in their details (for every other member
//              too when their 3-yearly re-KYC is due)
//   DOCUMENTS  upload their signature (DigiLocker has none) and a valid ID card, as on the join form
//
// No email is sent before the last step, except login codes. Then the ID card is emailed, with
// the receipt of the payment.

// Nothing recorded since the import: neither paid online nor recorded by the office (Renew on the
// member's page, e.g. for cash). Someone who joined so recently that renewal is not open yet has
// just paid, so they are not asked.
function paymentNeeded(member) {
  const type = MEMBERSHIP_TYPES[member.membershipType];
  if (!member.kycPending || !type || !type.validityMonths || (member.payments || []).length) return false;
  return renewalInfo(member).canRenew;
}

// Both are needed. Someone who only uploaded a signature, before the ID card was asked for, does this
// step once more.
function documentsNeeded(member) {
  if (member.source !== "IMPORT" || rekycRequired(member)) return false;
  const has = (key) => !!(member.documents && member.documents[key] && member.documents[key].filename);
  return !has("signature") || !has("idProof");
}

// "PAYMENT", "REKYC", "DOCUMENTS", or "" when the account is open.
function nextStep(member) {
  if (paymentNeeded(member)) return "PAYMENT";
  if (rekycRequired(member)) return "REKYC";
  return documentsNeeded(member) ? "DOCUMENTS" : "";
}

module.exports = { nextStep };
