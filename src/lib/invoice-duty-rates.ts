import { roundDutyDays } from "./duty-days";
import { evaluateExpression, slugifyVar } from "./formula-engine";
const r2 = (value: number) => Math.round(value * 100) / 100;

/** Unrounded contract duty rate (monthly billing ÷ billing days). */
export function exactDayRateFor(monthly: number, billingDays: number): number | null {
  return Number.isFinite(monthly) && monthly > 0 && billingDays > 0 ? monthly / billingDays : null;
}

/**
 * Contract switch "Bill every whole Extra Duty day at the day rate" (client_contracts.invoice_whole_ed_day_rate):
 * a whole duty that was MARKED PRESENT and only stored as Extra Duty by the system (the Payroll Days limit,
 * `ed_from_cap`, or the most-working-days reliever rule, `rule_orig_code`) bills as one more duty at the contract
 * day rate. Extra Duty MARKED on the sheet (OT row, worked weekly off, double shift, a reliever OT choice) stays
 * Extra Duty at the role's ED rate, as do part-day extra hours. Invoice pricing only — payroll is unchanged.
 */
export type ExtraDutyOrigin = {
  ot_hours?: unknown;
  ed_from_cap?: boolean | null;
  rule_applied?: boolean | null;
  rule_orig_code?: string | null;
  rule_orig_ot?: unknown;
};

/** Whole duties on one entry that were marked Present and moved into Extra Duty by the system. */
export function presentMarkedExtraDutyDays(e: ExtraDutyOrigin): number {
  const ot = Number(e.ot_hours) || 0;
  if (e.rule_applied === true && String(e.rule_orig_code ?? "").trim() !== "") {
    // The original Extra Duty marked on that day stays Extra Duty; only the moved Present part counts.
    return Math.max(0, Math.floor(ot - (Number(e.rule_orig_ot) || 0) + 1e-6));
  }
  if (e.ed_from_cap === true) return Math.min(1, Math.floor(ot + 1e-6));
  return 0;
}

/** Whole ED duties on a line that bill at the day rate: only Present marks the system moved (ot_hours is in duties). */
export function wholeExtraDutyDays(entries: ExtraDutyOrigin[]): number {
  return entries.reduce((sum, e) => sum + presentMarkedExtraDutyDays(e), 0);
}

/**
 * Contract setting "Bill double shifts at 2x" (client_contracts.invoice_double_shift_2x): whole extra shifts entered on
 * a Present (P) day — the guard worked his own shift and a second full one. Holiday, weekly-off and reliever-line
 * Extra Duty and part-day extra hours are not double shifts.
 */
/** Invoice line kind of double shifts billed at 2x (an add-on line: it never carries the monthly contracted value). */
export const DOUBLE_SHIFT_LINE_KIND = "Double shift (OT HRS*2x)";

export function doubleShiftDays(entries: { code?: unknown; ot_hours?: unknown }[]): number {
  return entries.reduce(
    (sum, e) => sum + (String(e.code ?? "").trim().toUpperCase() === "P" ? Math.floor((Number(e.ot_hours) || 0) + 1e-6) : 0),
    0,
  );
}

export type HourlyEdBilling = { rate?: number | null; esic?: number | null; shiftHours?: number | null };

/** Invoice Extra Duty rate per hour for a custom hourly ED role: wage + ESIC per hour. */
export function hourlyEdBillingRate(ed?: HourlyEdBilling | null): number | null {
  if (!ed) return null;
  const rate = Number(ed.rate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const esic = Number(ed.esic);
  return r2(rate + (Number.isFinite(esic) && esic > 0 ? esic : 0));
}

/**
 * Contract role "Invoice Extra Duty rate formula" (contract_resources.invoice_ed_rate_formula): the per-duty ED billing
 * rate as a formula over the role's pay lines (basic, da, …), `ot_wage` (lines ticked for Extra Duty),
 * `monthly_billing` (saved monthly billing incl. benefits) and `billing_days` (the line's billing divisor).
 * `round(x, 2)` rounds to paise. Blank = no formula. Returns null when the formula needs a value that is unknown here.
 */
export function invoiceEdFormulaRate(
  formula: string | null | undefined,
  components: { name?: unknown; amount?: unknown; includeInOt?: unknown }[],
  ctx: { monthlyBilling?: number; billingDays?: number } = {},
): number | null {
  const expr = String(formula ?? "").trim();
  if (!expr) return null;
  const monthly = ctx.monthlyBilling;
  const days = ctx.billingDays;
  if (/\bmonthly_billing\b/.test(expr) && !(typeof monthly === "number" && Number.isFinite(monthly))) return null;
  if (/\bbilling_days\b/.test(expr) && !(typeof days === "number" && days > 0)) return null;
  const vars: Record<string, number> = {};
  let otWage = 0;
  for (const c of components) {
    const amount = Number(c.amount) || 0;
    const key = slugifyVar(String(c.name ?? ""));
    if (key) vars[key] = (vars[key] ?? 0) + amount;
    if (c.includeInOt !== false) otWage += amount;
  }
  vars.ot_wage = otWage;
  vars.monthly_billing = monthly ?? 0;
  vars.billing_days = days ?? 0;
  let value: number;
  try {
    value = evaluateExpression(expr, vars);
  } catch {
    return null;
  }
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Contract role "Invoice day rate" (contract_resources.invoice_day_rate_formula): the agreed per-duty billing rate when a
 * client pays a flat day rate (e.g. a PO "Rs. 545.24 Per Day") instead of monthly billing ÷ billing days. Same
 * variables as the ED formula (pay lines, `monthly_billing`, `billing_days`). Invoice only — wages, payroll and the
 * billing divisor are unchanged. Blank = monthly billing ÷ billing days.
 */
export function invoiceDayFormulaRate(
  formula: string | null | undefined,
  components: { name?: unknown; amount?: unknown; includeInOt?: unknown }[],
  ctx: { monthlyBilling?: number; billingDays?: number } = {},
): number | null {
  return invoiceEdFormulaRate(formula, components, ctx);
}

export function invoiceExtraDutyRate(
  components: { name?: unknown; amount?: unknown; includeInOt?: unknown }[],
  contract?: { monthlyBilling?: number; billingDays?: number; edRateFormula?: string | null; edFormulaFirst?: boolean; hourlyEd?: HourlyEdBilling | null },
): number | null {
  // A formula dated with the rate decides the bill; the per-hour rate then only pays the guards.
  if (contract?.edFormulaFirst) {
    const dated = invoiceEdFormulaRate(contract.edRateFormula, components, contract);
    if (dated != null) return dated;
  }
  // Contract role set to "Custom per-hour rate": bill (ED wage + ESIC) per hour.
  const hourly = hourlyEdBillingRate(contract?.hourlyEd);
  if (hourly != null) return hourly * Math.max(1, contract?.hourlyEd?.shiftHours ?? 8);
  // Contract role's own invoice ED rate formula.
  return invoiceEdFormulaRate(contract?.edRateFormula, components, contract);
}

/**
 * Clock hours one Extra Duty stands for on the invoice. When the dated formula sets the duty's price and the role also
 * carries the client's per-hour OT rate, the two together say it (₹1,077.93 a duty at ₹134.74 an hour = 8 hours);
 * otherwise an Extra Duty is the post's own shift.
 */
export function invoiceExtraDutyHours(edRate: number | null, hourlyEd: HourlyEdBilling | null | undefined, edFormulaFirst: boolean, shiftHours: number): number {
  const hourly = edFormulaFirst ? hourlyEdBillingRate(hourlyEd) : null;
  if (hourly == null || !(hourly > 0) || edRate == null) return shiftHours;
  const hours = Math.round(edRate / hourly);
  return hours >= 1 && hours <= 24 && Math.abs(edRate / hourly - hours) < 0.01 ? hours : shiftHours;
}

export function splitInvoiceDuties(args: {
  billedDays: number;
  otDays: number;
  regularRate: number;
  extraDutyRate: number;
  shiftHours?: number;
  /** Clock hours of one Extra Duty when they differ from the shift (invoiceExtraDutyHours). */
  extraDutyHours?: number;
  hourly?: boolean;
  extraDutyHourly?: boolean;
  exactExtraDutyRate?: boolean;
}) {
  // Day quantities keep 4 decimals (57.5 h ÷ 8 = 7.1875 days, never 7.19).
  const edDays = Math.min(Math.max(0, roundDutyDays(args.otDays)), Math.max(0, roundDutyDays(args.billedDays)));
  const regularDays = Math.max(0, roundDutyDays(args.billedDays - edDays));
  const factor = args.hourly ? Math.max(1, args.shiftHours ?? 8) : 1;
  const edFactor = args.extraDutyHourly ? Math.max(1, args.extraDutyHours ?? args.shiftHours ?? 8) : factor;
  const exactEdRate = args.extraDutyRate / edFactor;
  const edRate = r2(exactEdRate);
  const regularQuantity = roundDutyDays(regularDays * factor);
  const edQuantity = roundDutyDays(edDays * edFactor);
  const regularAmount = r2(args.regularRate * regularQuantity);
  const edAmount = r2((args.exactExtraDutyRate ? exactEdRate : edRate) * edQuantity);
  return {
    regularDays, edDays, regularQuantity, edQuantity,
    regularRate: args.regularRate, edRate, regularAmount, edAmount,
    actual: r2(regularAmount + edAmount),
  };
}

/** Output layout must not change the agreed regular/ED pricing. */
export function invoiceDutyBillingLines(args: {
  dutySplit: ReturnType<typeof splitInvoiceDuties> | null;
  edLines?: boolean;
  unitRate: number;
  unitQuantity: number;
  actual: number;
  unitLabel: string;
  extraDutyUnitLabel: string;
}) {
  const split = args.dutySplit;
  if (split && args.edLines !== false) {
    return [
      { kind: "P Days", rate: split.regularRate, quantity: split.regularQuantity, amount: split.regularAmount, unitLabel: args.unitLabel },
      { kind: "Extra Duty", rate: split.edRate, quantity: split.edQuantity, amount: split.edAmount, unitLabel: args.extraDutyUnitLabel },
    ].filter((line) => line.quantity > 0);
  }
  return [{
    kind: args.edLines === true ? "P Days" : "",
    rate: split && args.unitQuantity > 0 ? args.actual / args.unitQuantity : args.unitRate,
    quantity: args.unitQuantity,
    amount: args.actual,
    unitLabel: args.unitLabel,
  }];
}
type DutyBillingLine = { kind: string; rate: number; quantity: number; amount: number; unitLabel: string };

/**
 * The invoice "Rates shown as" switch (contract invoice_ed_unit): restate every duty line per hour or per day.
 * Display only - each line keeps its amount; quantity converts by the shift hours and the rate is amount / quantity.
 */
export function restateBillingLinesUnit<L extends DutyBillingLine>(lines: L[], unit: "days" | "hours" | null | undefined, dutyHours: number, extraDutyHours = dutyHours): L[] {
  if (!unit || !(dutyHours > 0)) return lines;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return lines.map((line) => {
    const isHours = line.unitLabel === "hrs";
    const shiftHours = line.kind === "Extra Duty" ? extraDutyHours : dutyHours;
    if (unit === "hours" && !isHours) {
      const quantity = r2(line.quantity * shiftHours);
      return { ...line, quantity, rate: quantity > 0 ? r2(line.amount / quantity) : r2(line.rate / shiftHours), unitLabel: "hrs" };
    }
    if (unit === "days" && isHours) {
      const quantity = roundDutyDays(line.quantity / shiftHours);
      return { ...line, quantity, rate: quantity > 0 ? r2(line.amount / quantity) : r2(line.rate * shiftHours), unitLabel: "Duty" };
    }
    return line;
  });
}
