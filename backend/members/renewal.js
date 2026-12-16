const { MEMBERSHIP_TYPES, RENEWAL_OPENS_AFTER_DAYS } = require("../config/membership");
const { todayIST, addDays, addMonths, computeExpiry, daysBetween } = require("../shared/dates");

// First day of the membership period that ends on the member's expiry date: the registration
// date in the first year, the start of the renewed period afterwards (one plan period back from
// the expiry, as computeExpiry counts it).
function currentPeriodStart(member, months) {
  return addMonths(addDays(member.expiryDate, 1), -months);
}

// The day online renewal opens for this member.
function renewalOpensOn(member) {
  const type = MEMBERSHIP_TYPES[member.membershipType];
  if (!type || !type.validityMonths || !member.expiryDate) return null;
  return addDays(currentPeriodStart(member, type.validityMonths), RENEWAL_OPENS_AFTER_DAYS);
}
const { effectiveStatus } = require("./serialize");

// The period a renewal pays for.
// Still valid: starts the day after the current expiry. Already expired: starts on `startIfExpired`.
function renewalPeriod(member, startIfExpired) {
  const months = MEMBERSHIP_TYPES[member.membershipType].validityMonths;
  const today = todayIST();
  const stillValid = member.expiryDate && member.expiryDate >= today;
  const periodFrom = stillValid ? addDays(member.expiryDate, 1) : startIfExpired;
  return { periodFrom, periodTo: computeExpiry(periodFrom, months) };
}

// Whether the member can renew online right now, and for how much.
function renewalInfo(member) {
  const type = MEMBERSHIP_TYPES[member.membershipType];
  if (!type || !type.validityMonths) return { canRenew: false, reason: "Life memberships never expire, so there is nothing to renew." };
  if (type.adminOnly) return { canRenew: false, reason: `${type.label}ship is extended by the Society. Please contact the membership office.` };

  const status = effectiveStatus(member);
  if (status === "INACTIVE") {
    return { canRenew: false, reason: "Your membership has been debarred. Please contact the membership office." };
  }

  const today = todayIST();
  const daysLeft = daysBetween(today, member.expiryDate);
  // Not yet open.
  const opensOn = renewalOpensOn(member);
  if (status === "ACTIVE" && opensOn && today < opensOn) {
    return { canRenew: false, opensOn, reason: `Online renewal opens ${RENEWAL_OPENS_AFTER_DAYS} days after your membership registration.` };
  }

  const { periodFrom, periodTo } = renewalPeriod(member, today);
  return { canRenew: true, amount: type.fee, periodFrom, periodTo, daysLeft };
}

module.exports = { renewalPeriod, renewalInfo };
