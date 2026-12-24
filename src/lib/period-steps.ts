// The four steps of a site's month, in order: Attendance → Payroll → Invoice → Payment.
// Only reads statuses the registers already use; it decides nothing itself.
import type { PeriodStatus } from "@/lib/period-status";

export type StepKey = "attendance" | "payroll" | "invoice" | "payment";
export type StepState = "done" | "now" | "wait";
export type PeriodStep = { key: StepKey; label: string; note: string; state: StepState };

export function periodSteps(s: PeriodStatus | undefined, payment: "none" | "unpaid" | "part" | "paid"): PeriodStep[] {
  const att = s?.attendance ?? "none";
  const approved = att === "approved";
  const payroll = s?.payroll ?? "open";
  const invoice = s?.invoice ?? "open";
  const invoiced = invoice === "processed";
  return [
    { key: "attendance", label: "Attendance", state: approved ? "done" : "now",
      note: approved ? "Approved" : att === "submitted" ? "Waiting for approval" : att === "rejected" ? "Sent back" : "To be marked" },
    { key: "payroll", label: "Payroll", state: payroll === "processed" ? "done" : approved ? "now" : "wait",
      note: payroll === "processed" ? "Processed" : payroll === "approved" ? "Approved, to process" : approved ? "Ready" : "After attendance" },
    { key: "invoice", label: "Invoice", state: invoiced ? "done" : approved ? "now" : "wait",
      note: invoiced ? "Generated" : invoice === "in_progress" ? "In progress" : approved ? "Ready" : "After attendance" },
    { key: "payment", label: "Payment", state: invoiced && payment === "paid" ? "done" : invoiced ? "now" : "wait",
      note: !invoiced ? "After invoice" : payment === "paid" ? "Complete" : payment === "part" ? "Part received" : "Pending" },
  ];
}
