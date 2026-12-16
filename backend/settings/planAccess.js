const Setting = require("./Setting");
const { MEMBERSHIP_TYPES } = require("../config/membership");

// Plans the admin can switch off (Dashboard of the admin panel). A switched-off plan is closed to
// new sign-ups: it is not shown on the website (home page, plans, join form) and nobody can apply
// or start a payment for it. Its existing members are NOT affected: they keep logging in,
// downloading their ID card, renewing, and their card stays valid when scanned.
// Switching the plan back on puts it on the website again.
const SWITCHABLE = ["CONFERENCE"];

const KEY = "disabledPlans";
let disabled = new Set();

// Called once at start-up, after the database is connected.
async function loadPlanAccess() {
  const doc = await Setting.findOne({ key: KEY }).lean();
  const list = doc && Array.isArray(doc.value && doc.value.plans) ? doc.value.plans : [];
  disabled = new Set(list.filter((k) => SWITCHABLE.includes(k)));
}

// True when this plan is closed to new sign-ups.
const isPlanDisabled = (type) => disabled.has(type);

// True when this member cannot use their account or card: the admin disabled this member's own
// access (Member.accessDisabled). A switched-off plan does not block its members.
const accessBlocked = (member) => !!(member && member.accessDisabled);
// MongoDB filter for members whose access is NOT blocked.
const accessAllowedFilter = () => ({ accessDisabled: { $ne: true } });

// [{ key, label, enabled }] for the admin page.
function planAccessInfo() {
  return SWITCHABLE.filter((k) => MEMBERSHIP_TYPES[k]).map((key) => ({
    key,
    label: MEMBERSHIP_TYPES[key].label,
    enabled: !disabled.has(key),
  }));
}

// Returns false for a plan that cannot be switched off.
async function setPlanEnabled(type, enabled, adminEmail = "") {
  if (!SWITCHABLE.includes(type)) return false;
  const next = new Set(disabled);
  if (enabled) next.delete(type);
  else next.add(type);
  await Setting.findOneAndUpdate(
    { key: KEY },
    { $set: { value: { plans: [...next] }, updatedAt: new Date(), updatedBy: adminEmail } },
    { upsert: true }
  );
  disabled = next;
  return true;
}

module.exports = {
  loadPlanAccess,
  isPlanDisabled,
  accessBlocked,
  accessAllowedFilter,
  planAccessInfo,
  setPlanEnabled,
};
