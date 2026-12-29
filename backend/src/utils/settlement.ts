export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID";

/**
 * Where a billed order stands. Money received is the advance taken with the
 * order plus every payment recorded on its invoice, so a balance paid in full
 * after an advance settles the order (#45).
 */
export function settle(totalAmount: number, advancePaid: number, paymentsTotal: number) {
  const received = Math.round((advancePaid + paymentsTotal) * 100) / 100;
  const balanceDue = Math.max(0, Math.round((totalAmount - received) * 100) / 100);
  const paymentStatus: PaymentStatus = received <= 0 ? "UNPAID" : balanceDue <= 0 ? "PAID" : "PARTIAL";
  return { received, balanceDue, paymentStatus, overpaid: received > totalAmount };
}
