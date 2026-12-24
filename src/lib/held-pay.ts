/**
 * Held pay: money we owe employees later — salary lines paid quarterly / half-yearly / yearly
 * (bonus, leave, gratuity…) and employer contributions held for the employee. Built only from what
 * payroll stored: each processed payslip's earned share (`payroll_run_snapshots.deferred`), the
 * "paid in payroll" markers and hand-recorded pay-outs (`salary_deferred_payouts`), read through
 * `held_pay_entries()`. Cycles follow the Indian financial year, exactly like payroll's own
 * `payoutCycleOf`, so this list and the payslip pay-out never disagree.
 */
import { payoutCycleOf, type PayoutCycle } from "@/lib/salary-structure";

export type HeldPayEntry = {
  kind: "accrual" | "payroll_paid" | "manual_paid";
  candidate_id: string;
  employee_code: string | null;
  full_name: string | null;
  unit_id: string;
  unit_code: string | null;
  unit_name: string | null;
  period_end: string | null;
  line_name: string;
  payout: PayoutCycle;
  held: boolean;
  amount: number | string;
  cycle_start: string | null;
  cycle_end: string | null;
  paid_on: string | null;
  paid_note: string | null;
  /** NULL = still works at this site; "left" = left Radiant; "moved" = no longer posted here. */
  left_site?: "left" | "moved" | null;
};

export type HeldPayStatus = "building" | "due" | "settle" | "part_paid" | "paid";

export type HeldPayMonth = { periodEnd: string; amount: number };

export type HeldPayLine = {
  key: string;
  candidateId: string;
  employeeCode: string;
  name: string;
  unitId: string;
  unitCode: string;
  unitName: string;
  line: string;
  category: string;
  payout: PayoutCycle;
  held: boolean;
  cycleStart: string;
  cycleEnd: string;
  cycleLabel: string;
  monthsInCycle: number;
  months: HeldPayMonth[];
  /** Built up so far (sum of processed months). */
  accrued: number;
  /** Paid so far (in payroll and by hand). */
  paid: number;
  /** Still owed: accrued − paid (never below 0). */
  owed: number;
  /** Paid above what was built up (0 = none). A hand-recorded pay-out with no processed month is not counted. */
  overpaid: number;
  /** Latest month's share — what each remaining month is expected to add. */
  lastMonth: number;
  /** Months of the cycle after the latest processed month. */
  monthsLeft: number;
  /** Expected total at cycle end: accrued + lastMonth × monthsLeft (follows rate changes). */
  expectedTotal: number;
  status: HeldPayStatus;
  paidOn: string | null;
  paidNote: string | null;
  /** The person left Radiant ("left") or this site ("moved"): payroll will not pay it automatically. */
  leftSite: "left" | "moved" | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const CYCLE_MONTHS: Record<PayoutCycle, number> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
};

/** A short category from the line name, so new lines group themselves without code changes. */
export function heldPayCategory(name: string): string {
  const n = (name || "").toLowerCase();
  if (/bonus|ex.?gratia/.test(n)) return "Bonus";
  if (/gratuity/.test(n)) return "Gratuity";
  if (/leave|l\.?\s*w\.?\s*w|\bel\b|encash/.test(n)) return "Leave";
  if (/holiday|festival|n\.?\s*f\.?\s*h/.test(n)) return "Holiday";
  if (/uniform|wash/.test(n)) return "Uniform / washing";
  if (/incentive|reward|attendance allowance/.test(n)) return "Incentive";
  return (
    (name || "Other")
      .replace(/\s*\(.*?\)\s*/g, " ")
      .replace(/\s+\d+(\.\d+)?%.*$/, "")
      .trim() || "Other"
  );
}

function monthIndex(d: string): number {
  const [y, m] = d.slice(0, 7).split("-").map(Number);
  return y * 12 + (m - 1);
}

/** Group payroll's stored rows into one line per person × site × pay line × cycle. */
export function buildHeldPay(entries: HeldPayEntry[], today: string): HeldPayLine[] {
  const out = new Map<string, HeldPayLine>();
  const keyOf = (cand: string, unit: string, line: string, cycleStart: string) =>
    `${cand}|${unit}|${line}|${cycleStart}`;
  const base = (
    e: HeldPayEntry,
    cycle: { start: string; end: string; label: string },
  ): HeldPayLine => ({
    key: keyOf(e.candidate_id, e.unit_id, e.line_name, cycle.start),
    candidateId: e.candidate_id,
    employeeCode: e.employee_code ?? "",
    name: e.full_name ?? "",
    unitId: e.unit_id,
    unitCode: e.unit_code ?? "",
    unitName: e.unit_name ?? "",
    line: e.line_name,
    category: heldPayCategory(e.line_name),
    payout: e.payout,
    held: e.held,
    cycleStart: cycle.start,
    cycleEnd: cycle.end,
    cycleLabel: cycle.label,
    monthsInCycle: CYCLE_MONTHS[e.payout] ?? 12,
    months: [],
    accrued: 0,
    paid: 0,
    owed: 0,
    overpaid: 0,
    lastMonth: 0,
    monthsLeft: 0,
    expectedTotal: 0,
    status: "building",
    paidOn: null,
    paidNote: null,
    leftSite: e.left_site ?? null,
  });

  for (const e of entries) {
    if (e.kind !== "accrual" || !e.period_end || e.payout === "monthly") continue;
    const amt = Number(e.amount) || 0;
    if (!(amt > 0)) continue;
    const c = payoutCycleOf(e.period_end, e.payout);
    const k = keyOf(e.candidate_id, e.unit_id, e.line_name, c.start);
    const row = out.get(k) ?? base(e, c);
    if (e.held) row.held = true;
    const same = row.months.find((m) => m.periodEnd === e.period_end);
    if (same) same.amount = r2(same.amount + amt);
    else row.months.push({ periodEnd: e.period_end, amount: r2(amt) });
    out.set(k, row);
  }

  const paidInPayroll = new Set<string>();
  for (const e of entries) {
    if (e.kind === "accrual" || !e.cycle_start) continue;
    const k = keyOf(e.candidate_id, e.unit_id, e.line_name, e.cycle_start);
    let row = out.get(k);
    if (!row) {
      // Paid with no stored accrual (e.g. recorded by hand for a cycle before payroll ran here).
      const c = payoutCycleOf(e.cycle_end || e.cycle_start, e.payout);
      row = base(e, c);
      out.set(k, row);
    }
    if (e.kind === "payroll_paid") paidInPayroll.add(k);
    row.paid = r2(row.paid + (Number(e.amount) || 0));
    if (!row.paidOn || (e.paid_on && e.paid_on > row.paidOn)) {
      row.paidOn = e.paid_on;
      row.paidNote = e.paid_note;
    }
  }

  for (const row of out.values()) {
    row.months.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
    row.accrued = r2(row.months.reduce((s, m) => s + m.amount, 0));
    const last = row.months[row.months.length - 1];
    row.lastMonth = last ? last.amount : 0;
    const endIdx = monthIndex(row.cycleEnd);
    const lastIdx = last ? monthIndex(last.periodEnd) : monthIndex(row.cycleStart) - 1;
    row.monthsLeft = Math.max(0, endIdx - lastIdx);
    row.owed = r2(Math.max(0, row.accrued - row.paid));
    if (row.months.length || paidInPayroll.has(row.key)) row.overpaid = r2(Math.max(0, row.paid - row.accrued));
    row.expectedTotal = r2(row.accrued + (row.paid > 0 ? 0 : row.lastMonth * row.monthsLeft));
    const ended = row.cycleEnd < today;
    if (row.paid > 0 && row.owed <= 0.5) row.status = "paid";
    else if (row.paid > 0) row.status = "part_paid";
    else if (row.leftSite) row.status = "settle";
    else row.status = ended ? "due" : "building";
    if (row.paid > 0) row.monthsLeft = 0;
    // A leaver earns nothing more here: no projection, settle what was built up.
    if (row.status === "settle") {
      row.monthsLeft = 0;
      row.expectedTotal = row.accrued;
    }
  }

  return [...out.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      a.employeeCode.localeCompare(b.employeeCode) ||
      a.cycleStart.localeCompare(b.cycleStart) ||
      a.unitCode.localeCompare(b.unitCode) ||
      a.line.localeCompare(b.line),
  );
}

export const HELD_STATUS_LABEL: Record<HeldPayStatus, string> = {
  building: "Building up",
  due: "Due — cycle ended, not paid",
  settle: "Left — settle in full & final",
  part_paid: "Part paid",
  paid: "Paid",
};

export type HeldPayTotals = {
  people: number;
  owed: number;
  due: number;
  expected: number;
  paid: number;
};

export function heldPayTotals(lines: HeldPayLine[]): HeldPayTotals {
  const people = new Set<string>();
  let owed = 0,
    due = 0,
    expected = 0,
    paid = 0;
  for (const l of lines) {
    if (l.owed > 0) people.add(l.candidateId);
    owed += l.owed;
    if (l.status === "due" || l.status === "part_paid" || l.status === "settle") due += l.owed;
    if (l.status === "building") expected += l.expectedTotal;
    paid += l.paid;
  }
  return {
    people: people.size,
    owed: r2(owed),
    due: r2(due),
    expected: r2(expected),
    paid: r2(paid),
  };
}
