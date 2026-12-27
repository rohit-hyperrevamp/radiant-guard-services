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
  /** The lines of the monthly bill (for the line-by-line breakdown). */
  billingLines?: BillingLine[];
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

/* ---------- Line-by-line breakdown (owner 18-Dec) ---------- */

export type BillingLineSection = "earning" | "employer" | "reliever" | "fee" | "rounding";
/** One line of a role's monthly billing rate (Basic, DA, ER PF, ESIC, reliever, fee…). */
export type BillingLine = { name: string; section: BillingLineSection; monthly: number };
export type BreakdownRow = { key: string; name: string; section: BillingLineSection | "other"; standard: number; actual: number | null };

type LineSrc = { name?: unknown; amount?: unknown };

/**
 * The lines of one role's monthly billing rate, in bill order, named the standard way and merged
 * (two "PF" lines become one). A last "Rounding" line holds whatever the saved rounding of the
 * totals adds or takes, so the lines always add up to the role's monthly bill exactly.
 */
export function roleBillingLines(
  input: { components?: LineSrc[]; benefits?: LineSrc[]; employerContributions?: LineSrc[] },
  monthlyBill: number,
  helpers: {
    isReliever: (l: LineSrc) => boolean;
    isFee: (l: LineSrc) => boolean;
    nameOf: (n: string) => string;
  },
): BillingLine[] {
  const out: BillingLine[] = [];
  const add = (name: string, section: BillingLineSection, amount: number) => {
    if (!amount) return;
    const label = helpers.nameOf(name) || name;
    const hit = out.find((l) => l.section === section && l.name.toLowerCase() === label.toLowerCase());
    if (hit) hit.monthly = r2(hit.monthly + amount);
    else out.push({ name: label, section, monthly: r2(amount) });
  };
  const addOn = (l: LineSrc) => helpers.isReliever(l) || helpers.isFee(l);
  for (const l of input.components ?? []) add(String(l.name ?? ""), "earning", Number(l.amount) || 0);
  for (const l of input.benefits ?? []) if (!addOn(l)) add(String(l.name ?? ""), "earning", Number(l.amount) || 0);
  for (const l of input.employerContributions ?? []) if (!addOn(l)) add(String(l.name ?? ""), "employer", Number(l.amount) || 0);
  for (const l of [...(input.benefits ?? []), ...(input.employerContributions ?? [])]) {
    if (helpers.isReliever(l)) add(String(l.name ?? ""), "reliever", Number(l.amount) || 0);
  }
  for (const l of [...(input.benefits ?? []), ...(input.employerContributions ?? [])]) {
    if (helpers.isFee(l)) add(String(l.name ?? ""), "fee", Number(l.amount) || 0);
  }
  const rest = r2(monthlyBill - out.reduce((s, l) => s + l.monthly, 0));
  if (Math.abs(rest) >= 0.01) out.push({ name: "Rounding", section: "rounding", monthly: rest });
  return out;
}

const SECTION_ORDER: Record<BreakdownRow["section"], number> = { earning: 0, employer: 1, reliever: 2, fee: 3, rounding: 4, other: 5 };

/**
 * Standard vs actual, line by line, for one role or several (the "All" view adds them up by name).
 * Standard line = the line's share of the standard bill; actual line = the same share of the bill
 * for the duties attendance gives at the agreed day rate. "Other on the bill" carries whatever the
 * real invoice has beyond that (Extra Duty at its own rate, Present limits, part-day hours…), so the
 * actual column always adds up to the invoice.
 */
export function roleLineBreakdown(
  roles: { compare: RoleCompare; lines: BillingLine[] }[],
): BreakdownRow[] {
  const rows = new Map<string, BreakdownRow>();
  let anyActual = false;
  let other = 0;
  for (const { compare: c, lines } of roles) {
    const monthly = lines.reduce((s, l) => s + l.monthly, 0);
    const stdShare = monthly > 0 ? c.standardAmount / monthly : 0;
    const atDayRate = c.actualDuties == null ? null : c.dayRate * c.actualDuties;
    const actShare = atDayRate == null || monthly <= 0 ? null : atDayRate / monthly;
    if (c.actualAmount != null) anyActual = true;
    // Paise are handed out from the running total, so the lines add up to the bill exactly.
    let run = 0;
    const part = (l: BillingLine, share: number) => r2(r2((run + l.monthly) * share) - r2(run * share));
    for (const l of lines) {
      const key = `${l.section}|${l.name.toLowerCase()}`;
      const row = rows.get(key) ?? { key, name: l.name, section: l.section, standard: 0, actual: null };
      row.standard = r2(row.standard + part(l, stdShare));
      if (actShare != null) row.actual = r2((row.actual ?? 0) + part(l, actShare));
      rows.set(key, row);
      run += l.monthly;
    }
    if (c.actualAmount != null) {
      const split = lines.length && actShare != null ? r2(lines.reduce((s, l) => s + l.monthly * actShare, 0)) : 0;
      other = r2(other + c.actualAmount - split);
    }
  }
  const list = [...rows.values()].sort((a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section]);
  if (anyActual) {
    for (const row of list) if (row.actual == null) row.actual = 0;
    if (Math.abs(other) >= 0.01) list.push({ key: "other", name: "Other on the bill", section: "other", standard: 0, actual: other });
  }
  return list;
}
