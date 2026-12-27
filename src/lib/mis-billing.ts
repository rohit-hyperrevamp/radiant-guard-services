/**
 * MIS billing values — taken straight from the invoice.
 *
 * The MIS sheet must never invent its own rate. The invoice bills a duty at
 *   per-duty rate = monthly contract value ÷ the contract's billing-days rule
 * (e.g. ₹28,026.11 ÷ 27 = ₹1,038.00) and charges every billed duty at that
 * rate. Extra Duty normally bills at that rate; explicit site exceptions pass
 * the invoice's separate Extra Duty rate into the same reconciliation helper.
 *
 * Both MIS exports (per-invoice and the combined charter export) build their
 * numbers here so the sheet always reconciles with the invoice.
 */
import { roundDutyDays } from "./duty-days";

import { taxSplit } from "./gst-tax";
import { resolvePayrollDayCount, type PayrollDayBaseLike } from "@/lib/payroll-days";

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Inclusive list of ISO dates in a payroll period. */
export function periodDateList(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  if (!sy || !ey) return out;
  const cursor = new Date(sy, (sm ?? 1) - 1, sd ?? 1);
  const end = new Date(ey, (em ?? 1) - 1, ed ?? 1);
  while (cursor <= end && out.length < 400) {
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, "0");
    const d = String(cursor.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

/**
 * Number of days the monthly contract value is divided by to reach the per-duty
 * billing rate — exactly the rule the invoice uses: the resource's billing-days
 * basis when configured, otherwise its payroll-days basis, otherwise the days in
 * the cycle. A billing divisor is a contractual constant, so it is never clamped
 * down to the length of the period.
 */
export function resolveBillingDivisor(
  bases: { billingDayBase?: PayrollDayBaseLike | null; payrollDayBase?: PayrollDayBaseLike | null },
  periodDates: string[],
): number {
  const billing = resolvePayrollDayCount(bases.billingDayBase ?? null, periodDates, { clampToPeriod: false });
  if (billing && billing > 0) return billing;
  const payroll = resolvePayrollDayCount(bases.payrollDayBase ?? null, periodDates);
  if (payroll && payroll > 0) return payroll;
  return periodDates.length || 30;
}

/** Per-duty billing rate for a monthly contract value in this period. */
export function billingRatePerDay(
  monthlyBillable: number,
  bases: { billingDayBase?: PayrollDayBaseLike | null; payrollDayBase?: PayrollDayBaseLike | null },
  periodDates: string[],
): number {
  const divisor = resolveBillingDivisor(bases, periodDates);
  return divisor > 0 ? r2(monthlyBillable / divisor) : 0;
}

export type MisBillingLine = {
  perDay: number;
  /** Regular duties billed = all billed duties minus Extra Duty. */
  workingDays: number;
  otDays: number;
  /** Extra Duty rate used by the invoice, including explicit site exceptions. */
  otRate: number;
  otAmount: number;
  regularBilling: number;
  otBilling: number;
  totalBilling: number;
  cgst: number;
  sgst: number;
  igst: number;
  gstTotal: number;
  grandTotal: number;
};

/**
 * Split one employee's invoice amount into the MIS columns.
 *
 * `total` is the amount the invoice actually bills for this line; the regular
 * portion is whatever remains after the Extra Duty duties, so the sheet's
 * Total Billing always equals the invoice to the rupee.
 */
export function misBillingLine({
  perDay,
  billedDays,
  otDays,
  total,
  intraState,
  gstOption,
  maxWorkingDays,
  extraDutyRate,
}: {
  perDay: number;
  billedDays: number;
  otDays: number;
  total: number;
  intraState: boolean;
  gstOption?: string | null;
  /**
   * Billing divisor for the period (e.g. 27). A month can never bill more
   * regular duties than the contract's divisor — anything beyond it is Extra
    * Duty. Separate-rate callers must use actual attendance ED and omit this cap.
   */
  maxWorkingDays?: number | null;
  /** Explicit invoice exception; other sites retain the regular duty rate. */
  extraDutyRate?: number | null;
}): MisBillingLine {
  let ot = Math.max(0, roundDutyDays(otDays));
  let workingDays = Math.max(0, roundDutyDays(billedDays - ot));
  const cap = maxWorkingDays == null ? null : Math.max(0, roundDutyDays(maxWorkingDays));
  if (cap != null && cap > 0 && workingDays > cap) {
    ot = roundDutyDays(ot + (workingDays - cap));
    workingDays = cap;
  }
  const otRate = extraDutyRate ?? perDay;
  const otBilling = r2(otRate * ot);
  const totalBilling = r2(total);
  const regularBilling = r2(totalBilling - otBilling);
  const tax = taxSplit(totalBilling, intraState, gstOption);

  return {
    perDay: r2(perDay),
    workingDays,
    otDays: ot,
    otRate: r2(otRate),
    otAmount: otBilling,
    regularBilling,
    otBilling,
    totalBilling,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    gstTotal: tax.total,
    grandTotal: r2(totalBilling + tax.total),
  };
}

/** Site and invoice columns an extra-charge row shares with the site's other rows. */
const MIS_SITE_KEYS = [
  "invoice_no", "invoice_date", "entity", "vendor_name", "branch_name", "state", "branch_sap_code", "zone", "cli_id",
  "district", "pin_code", "address", "gst_no", "invoice_month", "service_start_date", "service_end_date",
];

/**
 * One MIS row per extra charge billed on the invoice (arrears, equipment…), named by its description,
 * so the sheet's total equals the invoice's taxable value — as the state-wise MIS already does.
 */
export function misExtraChargeRow(
  site: Record<string, unknown>,
  charge: { description: string; amount: number },
  tax: { intraState: boolean; gstOption?: string | null },
): Record<string, unknown> {
  const amount = r2(charge.amount);
  const { cgst, sgst, igst } = taxSplit(amount, tax.intraState, tax.gstOption);
  const gst = r2(cgst + sgst + igst);
  return {
    ...Object.fromEntries(MIS_SITE_KEYS.map((k) => [k, site[k] ?? ""])),
    employee_name: charge.description,
    designation: charge.description,
    working_days_billing_with_ot: amount,
    total_regular_billing: amount,
    total_billing: amount,
    service_charge_claimed: amount,
    basic_billing_claimed: amount,
    cgst, sgst, igst,
    gst_18: gst,
    grand_total: r2(amount + gst),
    invoice_value: r2(amount + gst),
  };
}
