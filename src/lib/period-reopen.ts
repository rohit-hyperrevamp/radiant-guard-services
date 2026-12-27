export type ReopenTarget = "attendance" | "payroll" | "invoice" | "payment";
export type PendingReopen = { target: ReopenTarget; payment_id?: string | null; invoice_id?: string | null; start?: string | null; end?: string | null; by?: string | null; at: string };
export type ReopenState = { direct: boolean; pending: PendingReopen[] };

/** The request already waiting for exactly this payment, or this record and period. */
export function findPendingReopen(state: ReopenState | undefined, target: ReopenTarget, key: { start?: string | null; end?: string | null; paymentId?: string | null; invoiceId?: string | null }) {
  return state?.pending.find((p) => p.target === target &&
    (target === "payment" ? p.payment_id === key.paymentId : p.start === key.start && p.end === key.end
      // A state-wise invoice waits only for its own request: the main one never blocks the OT one.
      && (target !== "invoice" || !key.invoiceId || !p.invoice_id || p.invoice_id === key.invoiceId)));
}

/** What one approval opens, in order (period_reopen_apply does exactly this). */
export function reopenOpens(target: ReopenTarget, invoiceNo?: string | null): string[] {
  if (target === "payment") return ["The payment is removed; the invoice shows as pending again"];
  const steps = invoiceNo ? [`Invoice ${invoiceNo} (it keeps its number)`] : [];
  if (target === "payroll" || target === "attendance") steps.push("Payroll");
  if (target === "attendance") steps.push("Attendance");
  return steps;
}
