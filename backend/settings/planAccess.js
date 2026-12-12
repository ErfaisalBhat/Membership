const Setting = require("./Setting");
const { MEMBERSHIP_TYPES } = require("../config/membership");

// Plans whose members the admin can switch off all at once (admin panel, Plan fees page).
// While a plan is switched off, its members cannot log in to the member account or download
// their ID card, the QR code on their card shows "Access disabled", they are left out of the
// public members list and get no renewal reminders. Nothing on the member records changes:
// switching the plan back on gives everyone their access again.
const SWITCHABLE = ["CONFERENCE"];

const KEY = "disabledPlans";
let disabled = new Set();

// Called once at start-up, after the database is connected.
async function loadPlanAccess() {
  const doc = await Setting.findOne({ key: KEY }).lean();
  const list = doc && Array.isArray(doc.value && doc.value.plans) ? doc.value.plans : [];
  disabled = new Set(list.filter((k) => SWITCHABLE.includes(k)));
}

const isPlanDisabled = (type) => disabled.has(type);
const disabledPlans = () => [...disabled];

// True when this member cannot use their account or card: their own access was disabled by the
// admin (Member.accessDisabled), or their plan is switched off.
const accessBlocked = (member) => !!(member && (member.accessDisabled || isPlanDisabled(member.membershipType)));
// MongoDB filter for members whose access is NOT blocked.
const accessAllowedFilter = () => ({ accessDisabled: { $ne: true }, membershipType: { $nin: disabledPlans() } });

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
  disabledPlans,
  accessBlocked,
  accessAllowedFilter,
  planAccessInfo,
  setPlanEnabled,
};
