// Does a payment cover the fee? Zoho may add a convenience fee (with GST) that the payer pays on
// top of the fee, e.g. Rs. 1.01 for a Rs. 1 fee, Rs. 502.96 for Rs. 500. So the amount paid may
// be a little more than the fee, never less. The extra goes to Zoho: receipts show the fee.
const EXTRA_SHARE = 0.05; // at most 5% of the fee more ...
const EXTRA_MIN = 5; // ... or Rs. 5, whichever is more

function coversFee(paid, fee) {
  const p = Number(paid);
  const f = Number(fee);
  if (!Number.isFinite(p) || !Number.isFinite(f)) return false;
  return p >= f - 0.001 && p <= f + Math.max(EXTRA_MIN, f * EXTRA_SHARE) + 0.001;
}

// The amount paid without Zoho's convenience fee: the fee when the payment covers it, otherwise
// the amount as paid (e.g. the fee has changed since).
function withoutSurcharge(paid, fee) {
  const p = Number(paid) || 0;
  return coversFee(p, fee) ? Number(fee) : p;
}

module.exports = { coversFee, withoutSurcharge };
