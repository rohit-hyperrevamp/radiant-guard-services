/**
 * Salary structure = the payroll side of a contract role, kept SEPARATE from the billing
 * structure. Billing lines (components / benefits / deductions / employer_contributions)
 * feed the invoice; the role's `salary_structure` holds its own lines with their own
 * amounts and formulas and feeds payroll only. A role without a salary structure pays
 * exactly its billing lines, as before.
 *
 * Earning lines may be paid monthly (default) or quarterly / half-yearly / yearly
 * (`payout`). Periodic lines stay out of the monthly payslip; each month's earned share
 * is kept on the payslip snapshot (`deferred`) and paid at the end of the cycle
 * (Indian financial year: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar; Apr–Sep, Oct–Mar; Apr–Mar).
 */
import { normalizeFormulaLineBases } from "@/lib/base-components";

export type PayoutCycle = "monthly" | "quarterly" | "half_yearly" | "yearly";

export const PAYOUT_CYCLES: PayoutCycle[] = ["monthly", "quarterly", "half_yearly", "yearly"];
export const PAYOUT_LABEL: Record<PayoutCycle, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

/**
 * The guard's own OT rate, kept inside the role's salary structure (owner 1-Jan-2027: OT billed to the client and OT
 * paid to the guard are two settings). Absent = same as the role's OT setting, so nothing changes until someone separates it.
 * It travels with the salary structure: dated rates, renewals, copies and the salary permission all apply to it.
 */
export type SalaryOtBasis = "components" | "gross" | "earned_gross" | "formula" | "hourly";
export type SalaryOt = {
  basis: SalaryOtBasis;
  multiplier: number;
  /** basis "formula": pay for one OT duty. */
  formula: string | null;
  /** basis "hourly": pay for one OT hour. */
  hourlyRate: number | null;
  /** A day's pay is divided by this many hours to get one OT hour; null = the post's own duty hours. */
  hours: number | null;
};
const SALARY_OT_BASES: SalaryOtBasis[] = ["components", "gross", "earned_gross", "formula", "hourly"];
export function normalizeSalaryOt(raw: unknown): SalaryOt | null {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null) as Record<string, unknown> | null;
  const basis = o?.basis as SalaryOtBasis;
  if (!o || !SALARY_OT_BASES.includes(basis)) return null;
  const hours = Number(o.hours);
  return {
    basis,
    multiplier: Number(o.multiplier) > 0 ? Number(o.multiplier) : 1,
    formula: basis === "formula" ? String(o.formula ?? "").trim() || null : null,
    hourlyRate: basis === "hourly" ? Math.max(0, Number(o.hourlyRate) || 0) : null,
    hours: basis !== "formula" && basis !== "hourly" && hours >= 1 && hours <= 24 ? hours : null,
  };
}

export type SalaryStructureJson = {
  ot?: SalaryOt;
  components: Record<string, unknown>[];
  benefits: Record<string, unknown>[];
  deductions: Record<string, unknown>[];
  employer_contributions: Record<string, unknown>[];
};

type LineLike = {
  name?: string;
  amount?: number | string | null;
  calcType?: string;
  percentage?: number;
  baseComponents?: unknown;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  roundOff?: boolean;
  unroundedAmount?: number | null;
  contractOverride?: boolean;
  fixedCalcMethod?: string;
  payout?: PayoutCycle | null;
};

const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : [];

/** The role's salary structure, or null when salary follows the billing lines. */
export function salaryStructureOf(row: Record<string, unknown> | null | undefined): SalaryStructureJson | null {
  const raw = (row?.salary_structure ?? row?.salaryStructure ?? null) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s: SalaryStructureJson = {
    components: arr(raw.components),
    benefits: arr(raw.benefits),
    deductions: arr(raw.deductions),
    employer_contributions: arr(raw.employer_contributions ?? raw.employerContributions),
  };
  const ot = normalizeSalaryOt(raw.ot);
  if (ot) s.ot = ot;
  return s.components.length + s.benefits.length > 0 ? s : null;
}

/** Payroll's OT fields from the salary's own OT; nothing when the salary uses the common OT setting. */
export function salaryOtFields(raw: unknown) {
  const ot = normalizeSalaryOt(raw);
  return ot
    ? { otBasis: ot.basis, otMultiplier: ot.multiplier, otFormula: ot.formula, otHourlyRate: ot.hourlyRate, otHourlyEsic: null, otRateHours: ot.hours }
    : {};
}

export function payoutOf(line: { payout?: unknown } | null | undefined): PayoutCycle {
  const p = line?.payout;
  return PAYOUT_CYCLES.includes(p as PayoutCycle) ? (p as PayoutCycle) : "monthly";
}

/** The line as a fixed amount (no formula, no percentage, no rounding left to do). */
export function asFixedLine<T extends LineLike>(line: T, amount: number): T {
  return {
    ...line,
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    formulaMode: null,
    formulaExpression: null,
    amount: Math.round((Number(amount) || 0) * 100) / 100,
    roundOff: false,
    unroundedAmount: null,
    contractOverride: true,
    fixedCalcMethod: line.fixedCalcMethod === "per_duty" ? line.fixedCalcMethod : "flat",
  };
}

/** The line with its own formula. */
export function asFormulaLine<T extends LineLike>(line: T, formula: string): T {
  return { ...line, formulaMode: "advanced", formulaExpression: formula, contractOverride: false };
}

export type DeferredLine = {
  name: string;
  amount: number;
  payout: PayoutCycle;
  /** An employer contribution held by the company (cost every month) and paid to the employee at cycle end. */
  held?: boolean;
  /** The line's own formula (earnings): the accrual follows it, not the saved amount. */
  formulaMode?: string | null;
  formulaExpression?: string | null;
  /** Marker on the payslip that PAID a cycle in payroll (not an accrual). */
  paidCycle?: { start: string; end: string; label: string };
};

/**
 * Payroll copy of a saved contract_resources / contract_rate_revisions row: with a salary
 * structure, its monthly lines replace the billing lines and its periodic earnings travel as
 * `salary_deferred`. Rows without one are returned unchanged (same object).
 */
export function toSalaryRow<R extends Record<string, unknown>>(row: R): R {
  const s = salaryStructureOf(row);
  // Payroll follows the salary structure only. A role without one has NO salary lines —
  // it never borrows the billing lines; payroll blocks it ("No salary structure").
  if (!s) {
    return {
      ...row,
      components: [],
      benefits: [],
      deductions: [],
      employer_contributions: [],
      salary_deferred: [],
      salary_ot: null,
      salary_missing: true,
    };
  }
  const monthly = (l: Record<string, unknown>) => payoutOf(l) === "monthly";
  const deferred: DeferredLine[] = [...s.components, ...s.benefits]
    .filter((l) => !monthly(l))
    .map((l) => ({
      name: String(l.name ?? ""),
      amount: Number(l.amount) || 0,
      payout: payoutOf(l),
      ...(typeof l.formulaExpression === "string" && l.formulaExpression.trim()
        ? { formulaMode: (l.formulaMode as string | null | undefined) ?? "advanced", formulaExpression: l.formulaExpression }
        : {}),
    }));
  // Employer contributions with a payout cycle stay a monthly employer cost AND accrue for the
  // employee; payroll pays the total in the month the cycle ends (applyPeriodicPayouts).
  for (const l of s.employer_contributions) {
    if (monthly(l) || (l as { billingAddOn?: unknown }).billingAddOn === true) continue;
    deferred.push({ name: String(l.name ?? ""), amount: Number(l.amount) || 0, payout: payoutOf(l), held: true });
  }
  return {
    ...row,
    components: s.components.filter(monthly),
    benefits: s.benefits.filter(monthly),
    deductions: s.deductions,
    employer_contributions: s.employer_contributions,
    salary_deferred: deferred,
    salary_ot: s.ot ?? null,
    salary_missing: false,
  };
}

/**
 * This period's earned share of each periodic line:
 * - an earning with its own formula: the formula on this month's earned pay;
 * - a held employer contribution: exactly the contribution this payslip records as cost;
 * - otherwise the monthly amount scaled like the regular wage (earned gross without
 *   Extra Duty ÷ contract gross).
 */
export function deferredEarned(
  lines: DeferredLine[] | null | undefined,
  wages: { earnedGross: number; contractGross: number; components?: { name: string; amount: number }[]; employerContributions?: { name: string; amount: number }[]; deferredFormulaEarned?: Record<string, number> } | null | undefined,
  isExtraDuty: (name: string) => boolean = (n) => /\b(extra\s*duty|ot|overtime)\b/i.test(n),
): DeferredLine[] {
  if (!lines?.length || !wages || !(wages.contractGross > 0)) return [];
  const ed = (wages.components ?? []).filter((c) => isExtraDuty(c.name)).reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const factor = Math.max(0, (Number(wages.earnedGross) || 0) - ed) / wages.contractGross;
  const contribution = (name: string) => (wages.employerContributions ?? []).find((c) => c.name === name);
  return lines
    .map(({ formulaMode: _m, formulaExpression: _f, ...l }) => {
      const fromFormula = wages.deferredFormulaEarned?.[l.name];
      const held = l.held ? contribution(l.name) : undefined;
      const amount = fromFormula != null ? fromFormula : held ? Number(held.amount) || 0 : (Number(l.amount) || 0) * factor;
      return { ...l, amount: Math.round(amount * 100) / 100 };
    })
    .filter((l) => l.amount > 0);
}

/** The pay-out cycle (Indian financial year) a payroll period ending on `periodEnd` belongs to. */
export function payoutCycleOf(periodEnd: string, payout: PayoutCycle): { start: string; end: string; label: string } {
  const [y, m] = periodEnd.slice(0, 7).split("-").map(Number);
  const fyStart = m >= 4 ? y : y - 1; // FY starts in April
  const monthsIn = payout === "quarterly" ? 3 : payout === "half_yearly" ? 6 : payout === "yearly" ? 12 : 1;
  const idx = (m - 4 + 12) % 12; // 0 = April
  const first = Math.floor(idx / monthsIn) * monthsIn;
  const at = (k: number) => ({ yy: fyStart + Math.floor((3 + k) / 12), mm: ((3 + k) % 12) + 1 });
  const a = at(first);
  const b = at(first + monthsIn - 1);
  const lastDay = new Date(Date.UTC(b.yy, b.mm, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const mon = (k: { yy: number; mm: number }) =>
    new Date(Date.UTC(k.yy, k.mm - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  return {
    start: `${a.yy}-${pad(a.mm)}-01`,
    end: `${b.yy}-${pad(b.mm)}-${pad(lastDay)}`,
    label: monthsIn === 1 ? mon(a) : `${mon(a)} – ${mon(b)}`,
  };
}

/** A role's salary structure in editor shape (line types given by the caller). */
export type SalaryLinesOf<C, B> = { components: C[]; benefits: B[]; deductions: B[]; employerContributions: B[]; ot?: SalaryOt | null };

export function salaryLinesFromJson<C = Record<string, unknown>, B = Record<string, unknown>>(
  row: Record<string, unknown> | null | undefined,
): SalaryLinesOf<C, B> | null {
  const s = salaryStructureOf(row);
  if (!s) return null;
  return {
    components: s.components.map((c) => ({ ...c, amount: Number(c.amount) || 0 })) as unknown as C[],
    benefits: normalizeFormulaLineBases<B>(s.benefits),
    deductions: normalizeFormulaLineBases<B>(s.deductions),
    employerContributions: normalizeFormulaLineBases<B>(s.employer_contributions),
    ...(s.ot ? { ot: s.ot } : {}),
  };
}

/** Saved form: null when there is no salary structure (salary follows billing). */
export function salaryLinesToJson(s: SalaryLinesOf<unknown, unknown> | null | undefined): SalaryStructureJson | null {
  if (!s || s.components.length + s.benefits.length === 0) return null;
  return {
    components: s.components as Record<string, unknown>[],
    benefits: s.benefits as Record<string, unknown>[],
    deductions: s.deductions as Record<string, unknown>[],
    employer_contributions: s.employerContributions as Record<string, unknown>[],
    ...(normalizeSalaryOt(s.ot) ? { ot: normalizeSalaryOt(s.ot)! } : {}),
  };
}

/**
 * A rate row whose salary structure is an exact copy of its billing lines (what the
 * 15-Dec backfill did for invoiced sites, and "Copy all billing lines" does in the editor).
 * Rows that already have a salary structure are returned unchanged.
 */
export function withSalaryCopyOfBilling<R extends Record<string, unknown>>(row: R): R {
  if (salaryStructureOf(row)) return row;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    ...row,
    salary_structure: {
      components: arr(row.components),
      benefits: arr(row.benefits),
      deductions: arr(row.deductions),
      employer_contributions: arr(row.employer_contributions),
    },
  };
}


export type SnapshotHistory = { payroll_run_id: string; candidate_id: string; version: number; deferred: DeferredLine[] | null; period_end: string };
export type ManualPayout = { candidate_id: string; line_name: string; cycle_start: string; amount: number };
export type DuePayout = { name: string; payout: PayoutCycle; cycle: { start: string; end: string; label: string }; amount: number; months: number };

/**
 * Periodic lines whose cycle ENDS in this payroll month: the cycle's accruals from earlier processed
 * payslips (latest version of each run, this site) plus this month's share, minus anything already
 * paid for that cycle, by hand or on an earlier payslip (its paidCycle marker). Earlier months of the cycle that were never processed simply add nothing.
 */
export function periodicPayoutsDue(
  periodStart: string,
  periodEnd: string,
  candidateId: string,
  current: DeferredLine[],
  history: SnapshotHistory[],
  manual: ManualPayout[] = [],
): DuePayout[] {
  const latest = new Map<string, SnapshotHistory>();
  for (const h of history) {
    if (h.candidate_id !== candidateId || h.period_end >= periodStart) continue;
    const prev = latest.get(h.payroll_run_id);
    if (!prev || Number(h.version) > Number(prev.version)) latest.set(h.payroll_run_id, h);
  }
  const out = new Map<string, DuePayout>();
  const add = (d: DeferredLine, end: string) => {
    if (!d || d.paidCycle || d.payout === "monthly" || !(Number(d.amount) > 0)) return;
    const thisCycle = payoutCycleOf(periodEnd, d.payout);
    if (thisCycle.end.slice(0, 7) !== periodEnd.slice(0, 7)) return; // cycle does not end this month
    const c = payoutCycleOf(end, d.payout);
    if (c.start !== thisCycle.start) return;
    const key = `${d.name}|${d.payout}`;
    const row = out.get(key) ?? { name: d.name, payout: d.payout, cycle: thisCycle, amount: 0, months: 0 };
    row.amount = Math.round((row.amount + Number(d.amount)) * 100) / 100;
    row.months += 1;
    out.set(key, row);
  };
  for (const h of latest.values()) for (const d of h.deferred ?? []) add(d, h.period_end);
  for (const d of current) add(d, periodEnd);
  const paidInPayroll = [...latest.values()].flatMap((h) => h.deferred ?? []).filter((d) => d?.paidCycle);
  return [...out.values()]
    .map((r) => {
      const already = manual.filter((m) => m.candidate_id === candidateId && m.line_name === r.name && m.cycle_start === r.cycle.start).reduce((x, m) => x + (Number(m.amount) || 0), 0)
        + paidInPayroll.filter((d) => d.name === r.name && d.payout === r.payout && d.paidCycle?.start === r.cycle.start).reduce((x, d) => x + (Number(d.amount) || 0), 0);
      return { ...r, amount: Math.round(Math.max(0, r.amount - already) * 100) / 100 };
    })
    .filter((r) => r.amount > 0);
}

/**
 * Adds the due pay-outs to the payslip as their own earning lines ("Bonus — Apr 2026 – Mar 2027"):
 * paid with net pay, outside the PF/ESIC base (deductions are already worked out), and not counted
 * again as employer cost (that was recorded each month).
 */
export function applyPeriodicPayouts<W extends { components: { name: string; amount: number }[]; earnedGross: number; netPay: number }>(wages: W, due: DuePayout[]): W {
  if (!due.length) return wages;
  const total = due.reduce((x, d) => x + d.amount, 0);
  return {
    ...wages,
    components: [...wages.components, ...due.map((d) => ({ name: `${d.name} — ${d.cycle.label} payout`, amount: d.amount, periodicPayout: true }))],
    earnedGross: Math.round((wages.earnedGross + total) * 100) / 100,
    netPay: Math.round((wages.netPay + total) * 100) / 100,
  };
}

/** Payslip markers recording that payroll paid these cycles (read by the periodic pay list). */
export function payoutMarkers(due: DuePayout[]): DeferredLine[] {
  return due.map((d) => ({ name: d.name, amount: d.amount, payout: d.payout, paidCycle: d.cycle }));
}

/**
 * Employer-cost correction for periodic pay (owner 18-Dec): a bonus earned this month is a cost
 * this month (its accrual), and the month that pays it out must not count it again. Held employer
 * contributions are already in the monthly contributions, so only their pay-out comes off.
 * = accrued periodic earnings − amounts paid out on this payslip.
 */
export function periodicCostAdjustment(deferred: DeferredLine[] | null | undefined): number {
  let adj = 0;
  for (const d of deferred ?? []) {
    const amt = Number(d?.amount) || 0;
    if (d?.paidCycle) adj -= amt;
    else if (!d?.held && d?.payout !== "monthly") adj += amt;
  }
  return Math.round(adj * 100) / 100;
}
