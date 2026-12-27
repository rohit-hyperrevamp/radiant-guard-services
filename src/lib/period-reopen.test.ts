import { expect, it } from "vitest";
import { findPendingReopen, reopenOpens } from "./period-reopen";

it("opens everything above, in order", () => {
  expect(reopenOpens("attendance", "T/1")).toEqual(["Invoice T/1 (it keeps its number)", "Payroll", "Attendance"]);
  expect(reopenOpens("payroll", null)).toEqual(["Payroll"]);
  expect(reopenOpens("invoice", "T/1")).toHaveLength(1);
});
it("finds the waiting request for the same period or payment only", () => {
  const s = { direct: false, pending: [{ target: "payroll" as const, start: "2026-11-01", end: "2026-11-30", at: "" }, { target: "payment" as const, payment_id: "p1", at: "" }] };
  expect(findPendingReopen(s, "payroll", { start: "2026-11-01", end: "2026-11-30" })).toBeTruthy();
  expect(findPendingReopen(s, "payroll", { start: "2026-10-01", end: "2026-10-31" })).toBeUndefined();
  expect(findPendingReopen(s, "attendance", { start: "2026-11-01", end: "2026-11-30" })).toBeUndefined();
  expect(findPendingReopen(s, "payment", { paymentId: "p2" })).toBeUndefined();
  // Asking for the main invoice does not make the OT invoice of the same site "waiting".
  const inv = { direct: false, pending: [{ target: "invoice" as const, invoice_id: "main", start: "a", end: "b", at: "" }] };
  expect(findPendingReopen(inv, "invoice", { start: "a", end: "b", invoiceId: "ot" })).toBeUndefined();
  expect(findPendingReopen(inv, "invoice", { start: "a", end: "b", invoiceId: "main" })).toBeTruthy();
  expect(findPendingReopen(inv, "invoice", { start: "a", end: "b" })).toBeTruthy();
});
