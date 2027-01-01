import { invoiceDayFormulaRate, invoiceExtraDutyRate } from "@/lib/invoice-duty-rates";
import type { SalaryOt } from "@/lib/salary-structure";

/**
 * OT has two sides (owner 1-Jan-2027): what the client is billed and what the guard is paid. These helpers only
 * describe the saved settings in plain words; the invoice and payroll engines do the real calculation.
 */
export type BillingOtMethod = "day" | "hours" | "hourly" | "formula";
export type BillingOtInput = {
  basis: string; hourlyRate: string; hourlyEsic: string;
  /** The role's invoice OT formula = price of one OT duty. */
  formula: string;
  dayFormula: string; monthly: number; days: number;
  components: { name?: unknown; amount?: unknown; includeInOt?: unknown }[];
};

const dayPart = (dayFormula: string) => (dayFormula.trim() ? `(${dayFormula.trim()})` : "monthly_billing / billing_days");
/** One OT duty = day rate ÷ hours × the post's duty hours (× times). */
export function billingHoursFormula(hours: number, shift: number, dayFormula: string, times = 1): string {
  return `${dayPart(dayFormula)} / ${hours} * ${shift}${times !== 1 ? ` * ${times}` : ""}`;
}
export function readBillingHoursFormula(formula: string, shift: number, dayFormula: string): { hours: number; times: number } | null {
  const head = `${dayPart(dayFormula)} / `;
  const f = formula.trim();
  if (!f.startsWith(head)) return null;
  const m = /^(\d{1,2}) \* (\d{1,2})(?: \* (\d+(?:\.\d+)?))?$/.exec(f.slice(head.length));
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 24 && Number(m[2]) === shift ? { hours: Number(m[1]), times: Number(m[3] ?? 1) } : null;
}

/** What the invoice really does today: a per-hour rate wins, then the invoice formula, else OT bills at the normal day rate. */
export function billingOtMethod(b: BillingOtInput, shift: number): BillingOtMethod {
  if (b.basis === "hourly") return "hourly";
  if (!b.formula.trim()) return "day";
  return readBillingHoursFormula(b.formula, shift, b.dayFormula) ? "hours" : "formula";
}
export function billingDayRate(b: BillingOtInput): number {
  const ctx = { monthlyBilling: b.monthly, billingDays: b.days };
  return invoiceDayFormulaRate(b.dayFormula, b.components, ctx) ?? (b.days > 0 ? b.monthly / b.days : 0);
}
/** Billed for one full OT duty (null = the formula cannot be worked out here). */
export function billingOtPerDuty(b: BillingOtInput, shift: number): number | null {
  if (b.basis !== "hourly" && !b.formula.trim()) return billingDayRate(b);
  return invoiceExtraDutyRate(b.components, {
    monthlyBilling: b.monthly, billingDays: b.days, edRateFormula: b.formula,
    hourlyEd: b.basis === "hourly" ? { rate: Number(b.hourlyRate) || 0, esic: Number(b.hourlyEsic) || 0, shiftHours: shift } : null,
  });
}
/** Paid for one full OT duty in a full month (null = depends on the month: formula). */
export function salaryOtPerDuty(ot: SalaryOt, lines: { amount?: unknown; includeInOt?: unknown }[], days: number, shift: number): number | null {
  if (ot.basis === "hourly") return (ot.hourlyRate ?? 0) * shift;
  if (ot.basis === "formula" || !(days > 0)) return null;
  const base = lines.filter((l) => ot.basis !== "components" || l.includeInOt !== false).reduce((s, l) => s + (Number(l.amount) || 0), 0);
  return (base / days) * ot.multiplier * (ot.hours ? shift / ot.hours : 1);
}
