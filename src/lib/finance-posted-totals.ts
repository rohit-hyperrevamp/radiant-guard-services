import { billingMarkupOf, isBillingAddOn, managementFeeOf } from "./contract-billing-addons";
import { periodicCostAdjustment, type DeferredLine } from "./salary-structure";

export type PostedPayrollSnapshot = {
  payroll_run_id: string; version: number; unit_id: string;
  gross: number; total_deductions: number; net_pay: number; total_employer: number | null;
  employer_contributions: { name?: string; amount?: number }[] | null;
  /** Periodic pay accrued on this payslip / pay-out markers (bonus cost belongs to the month it is earned). */
  deferred?: DeferredLine[] | null;
};

/** Amendments store full snapshots; adding every saved version double-counts payroll. */
export function latestPostedPayrollTotals(snapshots: PostedPayrollSnapshot[]) {
  const latest = new Map<string, number>();
  for (const s of snapshots) latest.set(s.payroll_run_id, Math.max(latest.get(s.payroll_run_id) ?? 0, s.version));
  const out = new Map<string, { gross: number; deductions: number; net: number; employer: number; employerCost: number; billingAddons: number; managementFee: number }>();
  for (const s of snapshots) {
    if (s.version !== latest.get(s.payroll_run_id)) continue;
    const t = out.get(s.unit_id) ?? { gross: 0, deductions: 0, net: 0, employer: 0, employerCost: 0, billingAddons: 0, managementFee: 0 };
    t.gross += Number(s.gross) || 0; t.deductions += Number(s.total_deductions) || 0; t.net += Number(s.net_pay) || 0;
    // Zero is a valid posted value, not a reason to borrow a different calculation.
    // New snapshots carry reliever / management fee as flagged lines outside total_employer;
    // older ones counted them inside it. Either way they are billed margin, not a contribution.
    const lines = s.employer_contributions ?? [];
    const flagged = lines.filter((l) => (l as { billing_add_on?: boolean }).billing_add_on);
    const inTotal = lines.filter((l) => !(l as { billing_add_on?: boolean }).billing_add_on);
    const total = s.total_employer == null ? inTotal.reduce((n, l) => n + (Number(l.amount) || 0), 0) : Number(s.total_employer);
    const markupIn = total === 0 ? 0 : billingMarkupOf(inTotal);
    const legacyAddOns = total === 0 ? 0 : inTotal.filter(isBillingAddOn).reduce((n, l) => n + (Number(l.amount) || 0), 0);
    t.employer += Math.round((total - legacyAddOns) * 100) / 100;
    t.billingAddons += markupIn + flagged.reduce((n, l) => n + (Number(l.amount) || 0), 0);
    t.employerCost += Math.round((total - markupIn + periodicCostAdjustment(s.deferred)) * 100) / 100;
    t.managementFee += managementFeeOf(s.employer_contributions ?? []);
    out.set(s.unit_id, t);
  }
  return out;
}