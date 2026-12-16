// Payment mode "Waived": nothing is paid, so the amount is 0, there is no reference and no receipt.
export const WAIVED = "Waived";

// The payment fields after the admin picks a mode. Picking Waived sets the amount to 0 and clears
// the reference; leaving Waived puts the plan's fee back.
export function withMode(payment, mode, fee) {
  if (mode === WAIVED) return { ...payment, mode, amount: 0, reference: "" };
  if (payment.mode === WAIVED) return { ...payment, mode, amount: fee ?? "" };
  return { ...payment, mode };
}
