import type { PayrollDayBaseLike } from "@/lib/payroll-days";
import { billingRatePerDay, resolveBillingDivisor } from "@/lib/mis-billing";
import { invoiceDayFormulaRate } from "@/lib/invoice-duty-rates";

/**
 * Invoice register breakdown: per contract role, the STANDARD bill the agreement promises
 * (people × duties per person from the role's billing-days rule × day rate = people × monthly
 * bill) against the ACTUAL bill from attendance (the invoice engine's per-person amounts and
 * the billed duties: P, HD, PH and Extra Duty). Actual is null until attendance exists.
 */
export type RoleRateLike = {
  designationId: string | null;
  designationName: string;
  quantity: number;
  billRate: number;
  billingDayBase: PayrollDayBaseLike | null;
  payrollDayBase: PayrollDayBaseLike | null;
  dayRateFormula?: { expr: string; components: unknown[] } | null;
};
export type RolePersonLike = {
  designationId: string | null;
  designationName: string;
  billedDays: number;
  invoiceAmount: number;
  payrollAmount: number;
  employerCost: number;
};
export type RoleCompare = {
  key: string;
  name: string;
  /** People the agreement provides for (contract quantity). */
  people: number;
  /** People with attendance on this role this period. */
  actualPeople: number;
  dutiesPerPerson: number;
  dayRate: number;
  monthlyRate: number;
  standardDuties: number;
  standardAmount: number;
  actualDuties: number | null;
  actualAmount: number | null;
  /** Payroll gross + employer cost of the actual duties (for margin). */
  actualCost: number | null;
  /** Role has attendance but no rate on the contract. */
  offContract?: boolean;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const keyOf = (id: string | null, name: string) => id ?? `name:${name.trim().toLowerCase()}`;

/** `share` (0–1) = part of the period passed so far: standard is pro-rated while a period is still running. */
export function roleBillingCompare(
  rates: RoleRateLike[],
  people: RolePersonLike[] | null,
  dates: string[],
  share = 1,
): RoleCompare[] {
  const sh = Math.min(1, Math.max(0, share));
  const rows = new Map<string, RoleCompare>();
  for (const rate of rates) {
    const key = keyOf(rate.designationId, rate.designationName);
    const divisor = Math.max(1, resolveBillingDivisor(rate, dates) || dates.length || 1);
    const agreed = rate.dayRateFormula
      ? invoiceDayFormulaRate(rate.dayRateFormula.expr, rate.dayRateFormula.components as never[], {
          monthlyBilling: rate.billRate,
          billingDays: divisor,
        })
      : null;
    const dayRate = agreed != null ? r2(agreed) : billingRatePerDay(rate.billRate, rate, dates);
    const qty = Math.max(0, Number(rate.quantity) || 0);
    const prev = rows.get(key);
    if (prev) {
      // Same role on two duty lengths: add the people and money, keep one row.
      prev.people += qty;
      prev.standardDuties = r2(prev.standardDuties + qty * divisor * sh);
      prev.standardAmount = r2(
        prev.standardAmount + (agreed != null ? dayRate * divisor : rate.billRate) * qty * sh,
      );
      continue;
    }
    rows.set(key, {
      key,
      name: rate.designationName,
      people: qty,
      actualPeople: 0,
      dutiesPerPerson: divisor,
      dayRate,
      monthlyRate: rate.billRate,
      standardDuties: r2(qty * divisor * sh),
      standardAmount: r2((agreed != null ? dayRate * divisor : rate.billRate) * qty * sh),
      actualDuties: null,
      actualAmount: null,
      actualCost: null,
    });
  }
  if (people && people.length) {
    for (const p of people) {
      const key = keyOf(p.designationId, p.designationName);
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          name: p.designationName,
          people: 0,
          actualPeople: 0,
          dutiesPerPerson: 0,
          dayRate: 0,
          monthlyRate: 0,
          standardDuties: 0,
          standardAmount: 0,
          actualDuties: null,
          actualAmount: null,
          actualCost: null,
          offContract: true,
        };
        rows.set(key, row);
      }
      row.actualPeople += 1;
      row.actualDuties = (row.actualDuties ?? 0) + p.billedDays;
      row.actualAmount = r2((row.actualAmount ?? 0) + p.invoiceAmount);
      row.actualCost = r2((row.actualCost ?? 0) + p.payrollAmount + p.employerCost);
    }
    // Attendance has arrived: contract roles nobody worked bill 0 actually.
    for (const row of rows.values())
      if (row.actualAmount == null) {
        row.actualDuties = 0;
        row.actualAmount = 0;
        row.actualCost = 0;
      }
  }
  return Array.from(rows.values());
}

/** The "All" toggle: every role added together. */
export function roleCompareTotal(rows: RoleCompare[]): RoleCompare {
  const anyActual = rows.some((r) => r.actualAmount != null);
  const sum = (f: (r: RoleCompare) => number | null) => rows.reduce((s, r) => s + (f(r) ?? 0), 0);
  return {
    key: "all",
    name: "All",
    people: sum((r) => r.people),
    actualPeople: sum((r) => r.actualPeople),
    dutiesPerPerson: 0,
    dayRate: 0,
    monthlyRate: 0,
    standardDuties: sum((r) => r.standardDuties),
    standardAmount: r2(sum((r) => r.standardAmount)),
    actualDuties: anyActual ? sum((r) => r.actualDuties) : null,
    actualAmount: anyActual ? r2(sum((r) => r.actualAmount)) : null,
    actualCost: anyActual ? r2(sum((r) => r.actualCost)) : null,
  };
}
