const Counter = require("./Counter");
const Member = require("./Member");
const { ORG_CODE, MEMBERSHIP_TYPES } = require("../config/membership");

// Atomic +1 on a named counter. Two saves at the same moment can never get the same number.
async function nextSeq(name) {
  const counter = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { returnDocument: "after", upsert: true }
  );
  return counter.seq;
}

const pad = (n) => String(n).padStart(6, "0");

// True when a member has this ID now, or had it before a plan change (retired IDs are never
// given again). exceptId: leave this member's current ID out (the member being edited).
function idInUse(id, exceptId = null) {
  return Member.exists({
    $or: [{ membershipId: id, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }, { "planHistory.membershipId": id }],
  });
}

// The highest number used with this prefix, by a member now or by a plan that was changed
// (0 when none). Only IDs that are the prefix and a number count, e.g. LM0008.
async function highestNumber(prefix) {
  const re = new RegExp(`^${prefix}(\\d{1,15})$`);
  const members = await Member.find({ $or: [{ membershipId: re }, { "planHistory.membershipId": re }] })
    .select("membershipId planHistory.membershipId")
    .lean();
  let highest = 0;
  for (const m of members) {
    for (const id of [m.membershipId, ...(m.planHistory || []).map((p) => p.membershipId)]) {
      const match = re.exec(id || "");
      if (match) highest = Math.max(highest, Number(match[1]));
    }
  }
  return highest;
}

// The plan's prefix (config/membership.js) and that plan's own running number
// (counter "member-no-<prefix>"): AM0001, AM0002 … next to HM0001, EM0001 …
// Members registered before this kept their old ID (AM00002, ORG-2026-000123).
// The admin can also type an ID by hand: the next number always follows the highest one used, so
// gaps are never filled (LM0001, LM0005, LM0008 -> LM0009).
async function nextMembershipId(membershipType) {
  const type = MEMBERSHIP_TYPES[membershipType];
  if (!type || !type.idPrefix) throw new Error(`No ID prefix for membership type ${membershipType}`);
  // Only ever raises the counter, so a number that was given once is not given again.
  const highest = await highestNumber(type.idPrefix);
  await Counter.updateOne({ _id: `member-no-${type.idPrefix}` }, { $max: { seq: highest } }, { upsert: true });
  for (;;) {
    const id = `${type.idPrefix}${String(await nextSeq(`member-no-${type.idPrefix}`)).padStart(4, "0")}`;
    if (!(await idInUse(id))) return id;
  }
}

// An ID the admin types: spaces dropped, capital letters. Letters, digits, "-" and "/" only.
const MEMBERSHIP_ID_RE = /^[A-Z0-9][A-Z0-9/-]{0,29}$/;
function normalizeMembershipId(v) {
  return String(v == null ? "" : v).replace(/\s+/g, "").toUpperCase();
}
function membershipIdProblem(id) {
  return MEMBERSHIP_ID_RE.test(id) ? "" : 'Use letters, numbers, "-" or "/" only (at most 30).';
}

// ORG/R/2026/000045 — printed on payment receipts.
async function nextReceiptNo(date) {
  const seq = await nextSeq("receipt");
  const year = (date || new Date()).getUTCFullYear();
  return `${ORG_CODE}/R/${year}/${pad(seq)}`;
}

// ORG-ORD-000123 — sent to the payment gateway as the invoice/reference number.
async function nextOrderNo() {
  return `${ORG_CODE}-ORD-${pad(await nextSeq("order"))}`;
}

module.exports = { idInUse, nextMembershipId,normalizeMembershipId, membershipIdProblem, nextReceiptNo, nextOrderNo };
