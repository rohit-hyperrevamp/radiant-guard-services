import { roundDutyDays } from "./duty-days";
/** Explicit site-only invoice exception; payroll and attendance rules are separate. */
export const CLI4096_UNIT_ID = "41887f48-31ea-48ef-9005-24c81a21fc93";
const r2 = (value: number) => Math.round(value * 100) / 100;
export const isCli2989Caretaker = (unitCode?: string | null, designationName?: string | null) =>
  unitCode?.trim().toUpperCase() === "CLI2989" && /care\s*takers?/i.test(designationName ?? "");

/** Unrounded contract duty rate (monthly billing ÷ billing days). */
export function exactDayRateFor(monthly: number, billingDays: number): number | null {
  return Number.isFinite(monthly) && monthly > 0 && billingDays > 0 ? monthly / billingDays : null;
}

/** Bajaj Financial Securities: hourly ED rate is shown on invoices as days (rate × shift hours). */
export const showsHourlyEdAsDays = (customerName?: string | null) =>
  /bajaj\s+financial\s+securities/i.test(customerName ?? "");

/**
 * Poonawalla Fincorp invoices bill an Extra Duty day that was a Present day — moved to ED by the payroll-days cap
 * or the monthly reliever rule — as one more duty at the contract day rate. Hand-entered ED (reliever lines, worked
 * weekly offs, part-day hours) stays at the ED rate. Payroll still pays these days as Extra Duty: invoice pricing only.
 */
export const billsWholeEdAtDayRate = (customerName?: string | null) => /poonawalla\s+fincorp/i.test(customerName ?? "");

export type MovedEdEntry = { ot_hours?: unknown; moved_from_p?: unknown; ed_from_cap?: unknown; rule_orig_code?: unknown };
/** Whole ED duties on a line that were Present days moved to ED by the cap / reliever rule. */
export function wholeExtraDutyDays(entries: MovedEdEntry[]): number {
  return entries.reduce((sum, e) => {
    const moved = e.moved_from_p === true || e.ed_from_cap === true || String(e.rule_orig_code ?? "").trim().toUpperCase() === "P";
    return moved ? sum + Math.floor((Number(e.ot_hours) || 0) + 1e-6) : sum;
  }, 0);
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

export function invoiceExtraDutyRate(
  unitId: string,
  components: { name?: unknown; amount?: unknown }[],
  contract?: { unitCode?: string | null; designationName?: string | null; monthlyBilling?: number; billingDays?: number; savedExtraDutyRate?: number; hourlyEd?: HourlyEdBilling | null },
): number | null {
  // Contract role set to "Custom per-hour rate": bill (ED wage + ESIC) per hour.
  const hourly = hourlyEdBillingRate(contract?.hourlyEd);
  if (hourly != null) return hourly * Math.max(1, contract?.hourlyEd?.shiftHours ?? 8);
  if (isCli2989Caretaker(contract?.unitCode, contract?.designationName)) {
    const monthly = contract?.monthlyBilling;
    const days = contract?.billingDays;
    return typeof monthly === "number" && Number.isFinite(monthly) && monthly >= 0 && typeof days === "number" && days > 0
      ? monthly / days * 2 : null;
  }
  if (contract?.unitCode?.trim().toUpperCase() === "CLI290" && /\bsupervisor\b/i.test(contract.designationName ?? "")) {
    const monthly = contract.monthlyBilling;
    return typeof monthly === "number" && Number.isFinite(monthly) && monthly > 0
      ? r2(monthly / 26 * 2)
      : null;
  }
  // CLI1473 Fulham rate card: OT rate per duty = (OT wage + ER ESIC 3.25%) / 26, no other heads and no service charge.
  // OT wage = the role's OT components (Guard: Basic + Spl. Allowance 13,450 -> 534.12; Lady Bouncer: + Additional
  // Working Hrs 4,100 = 17,550 -> 696.94). Payroll ED pay comes from the same OT components, so both agree.
  if (contract?.unitCode?.trim().toUpperCase() === "CLI1473") {
    const otWage = components.reduce(
      (sum, c) => ((c as { includeInOt?: unknown }).includeInOt === false ? sum : sum + (Number(c.amount) || 0)),
      0,
    );
    return otWage > 0 ? r2((otWage + r2(otWage * 0.0325)) / 26) : null;
  }
  if (unitId !== CLI4096_UNIT_ID) return null;
  const base = components.reduce((sum, component) => {
    const name = String(component.name ?? "").toLowerCase().replace(/[^a-z]/g, "");
    return /^(basic|basicsalary|basicpay|da|vda|dearnessallowance)$/.test(name)
      ? sum + (Number(component.amount) || 0)
      : sum;
  }, 0);
  return r2(base / 26 * 2);
}

export function splitInvoiceDuties(args: {
  billedDays: number;
  otDays: number;
  regularRate: number;
  extraDutyRate: number;
  shiftHours?: number;
  hourly?: boolean;
  extraDutyHourly?: boolean;
  exactExtraDutyRate?: boolean;
}) {
  // Day quantities keep 4 decimals (57.5 h ÷ 8 = 7.1875 days, never 7.19).
  const edDays = Math.min(Math.max(0, roundDutyDays(args.otDays)), Math.max(0, roundDutyDays(args.billedDays)));
  const regularDays = Math.max(0, roundDutyDays(args.billedDays - edDays));
  const factor = args.hourly ? Math.max(1, args.shiftHours ?? 8) : 1;
  const edFactor = args.extraDutyHourly ? Math.max(1, args.shiftHours ?? 8) : factor;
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
export function restateBillingLinesUnit<L extends DutyBillingLine>(lines: L[], unit: "days" | "hours" | null | undefined, shiftHours: number): L[] {
  if (!unit || !(shiftHours > 0)) return lines;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return lines.map((line) => {
    const isHours = line.unitLabel === "hrs";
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
