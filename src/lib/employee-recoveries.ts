// Money an employee owes Radiant (uniform, advance, loan, fine, joining fee …)
// and how payroll recovers it (owner 18-Dec).
//
// A deduction row is a debt: `amount` in total, recovered in `installments`
// equal monthly parts (1 = all at once). Instalment plans made on the
// Deductions page as separate dated rows (emi_group_id) are each a debt of
// their own. Every payslip that takes a part records it in the snapshot's
// `recoveries` ({ id, amount }), so "recovered" is always read from processed
// payslips — never typed — and an amendment (new snapshot version) replaces
// what that run recovered.
//
// Rules:
// - due from the deduction date; a part missed (no pay that month, or the
//   limit below) simply waits for the next payslip — nothing is lost;
// - a deduction without a site is recovered only at the person's home site
//   (so two sites never both take it);
// - total deductions on a payslip stay within half of the earned gross
//   (Payment of Wages Act s.7(3)) and net pay never goes below zero; the rest
//   carries to the next month.
import { ledgerItemName } from "@/lib/pay-item-names";

export type RecoverableDeduction = {
  id: string;
  candidate_id: string;
  deduction_name: string;
  deduction_date: string;
  amount: number | string;
  installments?: number | string | null;
  source_kind?: string | null;
  entry_mode?: string | null;
  include_in_total_days?: boolean | null;
  unit_id?: string | null;
  description?: string | null;
};

/** A line payroll added by itself this month, with where it came from (shown to whoever runs payroll). */
export type AutoLine = { kind: "recovery" | "payout"; candidateId: string; line: string; amount: number; source: string };

/** One recovered part as stored on a payslip snapshot. */
export type RecoveryRecord = { id: string; amount: number };

/** Recovered parts read back from processed payslips (latest version of each run). */
export type RecoveryHistoryRow = {
  deduction_id: string;
  unit_id: string;
  period_start: string;
  period_end: string;
  amount: number | string;
};

export type DueRecovery = {
  id: string;
  name: string;
  date: string;
  due: number;
  total: number;
  recovered: number;
  instalment: number;
  instalments: number;
  /** Where the debt came from, in plain words (uniform hand-over, Deductions page …). */
  source: string;
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Debts payroll recovers with carry-forward. Payroll's own carry-forward lines
 * (statutory amendment refunds/recoveries), negative rows and day-adjustment
 * entries keep their one-period rule.
 */
export function isRecoverable(
  d: Pick<RecoverableDeduction, "source_kind" | "amount" | "entry_mode" | "include_in_total_days">,
): boolean {
  if (d.source_kind === "payroll_amendment" || d.source_kind === "payroll_run") return false;
  // Rows imported from Pages Payroll are records of what Pages already deducted.
  if (/^pages_/.test(d.source_kind ?? "")) return false;
  if (!((Number(d.amount) || 0) > 0)) return false;
  if (d.entry_mode === "days_x_per_day" && d.include_in_total_days) return false;
  return true;
}

/** Sum recovered per deduction, leaving out the run being worked out (same site + same period). */
export function recoveredOutside(
  rows: RecoveryHistoryRow[],
  unitId: string,
  periodStart: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.unit_id === unitId && r.period_start === periodStart) continue;
    out.set(r.deduction_id, round2((out.get(r.deduction_id) ?? 0) + (Number(r.amount) || 0)));
  }
  return out;
}

/** How many payslips (other than the one being recalculated) already took a part of each debt. */
export function recoveredPartsOutside(
  rows: RecoveryHistoryRow[],
  unitId: string,
  periodStart: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.unit_id === unitId && r.period_start === periodStart) continue;
    if (!((Number(r.amount) || 0) > 0)) continue;
    out.set(r.deduction_id, (out.get(r.deduction_id) ?? 0) + 1);
  }
  return out;
}

const fmtDay = (iso: string) => {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? String(iso)
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};
const inr = (n: number) =>
  `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Plain-words origin of a debt: the uniform hand-over (number, items), the site's uniform fee, or the Deductions page. */
export function recoverySource(d: Pick<RecoverableDeduction, "source_kind" | "description" | "deduction_date" | "deduction_name">): string {
  const desc = String(d.description ?? "");
  const day = fmtDay(d.deduction_date);
  if (d.source_kind === "issuance") {
    const no = desc.match(/issuance\s+(\S+)/i)?.[1];
    const what = desc.split(" — ")[1]?.replace(/\s*\(unit uniform not included.*$/i, "").trim();
    return `Uniform hand-over${no ? ` ${no}` : ""} on ${day}${what ? ` — ${what}` : ""}`;
  }
  if (d.source_kind === "unit_fee") return `Uniform fee (site's uniform is not in the contract), ${day}`;
  return `Entered on the Deductions page, dated ${day}`;
}

/** What this payslip should take for one debt (before the payslip limit). */
export function recoveryDue(d: RecoverableDeduction, recovered: number, partsDone?: number): DueRecovery | null {
  const total = round2(Number(d.amount) || 0);
  const instalments = Math.max(1, Math.floor(Number(d.installments) || 1));
  const per = round2(total / instalments);
  const outstanding = round2(total - (Number(recovered) || 0));
  if (!(outstanding > 0.004)) return null;
  // The last part takes the paise left over by rounding (each part is off by at most half a paisa).
  const paise = Math.min(per / 2, instalments * 0.005 + 0.001);
  const due = outstanding - per <= paise ? outstanding : per;
  // Parts are counted from the payslips that really took one, so a changed plan (3 parts → 2) or a
  // month the payslip limit cut short still reads "part 2 of 3", never restarting at 1.
  const left = Math.max(1, Math.ceil((outstanding - paise) / (per || outstanding) - 1e-6));
  const done = partsDone ?? Math.floor(round2(recovered) / (per || 1) + 1e-6);
  const instalment = partsDone != null ? done + 1 : Math.min(instalments, done + 1);
  const ofParts = partsDone != null ? done + left : instalments;
  return {
    id: d.id,
    name: ledgerItemName(d.deduction_name),
    date: d.deduction_date,
    due: round2(due),
    total,
    recovered: round2(recovered),
    instalment,
    instalments: ofParts,
    source:
      `${recoverySource(d)} · ${inr(total)}` +
      (instalments > 1 ? ` in ${instalments} monthly parts` : " in one go") +
      (recovered > 0 ? ` · ${inr(recovered)} already recovered` : ""),
  };
}

/** Payslip line name: the item, with "part k of n" for instalment plans. A last part cut short by the
 *  payslip limit is not the last one, so it reads "part k" only. */
export function recoveryLineName(
  r: Pick<DueRecovery, "name" | "instalment" | "instalments"> & { due?: number },
  taken?: number,
): string {
  if (r.instalments > 1 && r.instalment >= r.instalments && taken != null && r.due != null && taken < r.due - 0.004)
    return `${r.name} — part ${r.instalment}`;
  return r.instalments > 1 ? `${r.name} — part ${r.instalment} of ${r.instalments}` : r.name;
}

type PayslipTotals = {
  earnedGross: number;
  totalDeductions: number;
  netPay: number;
  deductions: { name: string; amount: number }[];
};

/**
 * Adds due recoveries to a payslip, oldest first, within the limit: total
 * deductions ≤ 50% of earned gross and net pay ≥ 0. Returns the payslip and
 * exactly what was taken (for the snapshot).
 */
export function applyRecoveries<W extends PayslipTotals>(
  wages: W,
  due: DueRecovery[],
  capShare = 0.5,
): { wages: W; applied: RecoveryRecord[] } {
  const gross = Number(wages.earnedGross) || 0;
  let room = round2(
    Math.min(Number(wages.netPay) || 0, gross * capShare - (Number(wages.totalDeductions) || 0)),
  );
  const lines = [...wages.deductions];
  const applied: RecoveryRecord[] = [];
  const ordered = [...due].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  for (const r of ordered) {
    if (!(room > 0.004)) break;
    const take = round2(Math.min(r.due, room));
    if (!(take > 0)) continue;
    lines.push({ name: recoveryLineName(r, take), amount: take });
    applied.push({ id: r.id, amount: take });
    room = round2(room - take);
  }
  if (!applied.length) return { wages, applied };
  const taken = round2(applied.reduce((s, a) => s + a.amount, 0));
  return {
    wages: {
      ...wages,
      deductions: lines,
      totalDeductions: round2((Number(wages.totalDeductions) || 0) + taken),
      netPay: round2((Number(wages.netPay) || 0) - taken),
    },
    applied,
  };
}

// ---------------------------------------------------------------------------
// "Owed to us" register

export type OwedStatus = "not_started" | "recovering" | "recovered" | "waiting" | "settle";

export type OwedSource = RecoverableDeduction & {
  status?: string | null;
  deduction_type_code?: string | null;
  description?: string | null;
  /** Instalment plans saved as one row per month share a group id. */
  emi_group_id?: string | null;
  emi_total?: number | null;
  employee_code?: string | null;
  full_name?: string | null;
  unit_code?: string | null;
  unit_name?: string | null;
  /** Site that recovers it: the deduction's own site, else the person's home site. */
  recover_unit_id?: string | null;
  left_site?: "left" | "moved" | null;
};

/** Category shown in the register (type code first, else the name). */
export function owedKind(
  d: Pick<OwedSource, "deduction_type_code" | "deduction_name" | "source_kind">,
): string {
  const code = (d.deduction_type_code ?? "").toLowerCase();
  const n = `${code} ${d.deduction_name ?? ""}`.toLowerCase();
  if (
    d.source_kind === "issuance" ||
    /uniform|shoe|belt|\bcap\b|shirt|trouser|jacket|\bkit\b/.test(n)
  )
    return "Uniform";
  if (/advance/.test(n)) return "Advance";
  if (/loan/.test(n)) return "Loan";
  if (/fine|penalt|damage|loss|theft/.test(n)) return "Fine / damage";
  if (
    d.source_kind === "unit_fee" ||
    /joining|recruit|gpaip|fee|training|police|id_card|name_plate|registration/.test(n)
  )
    return "Fees";
  return "Other";
}

export type OwedRow = {
  key: string;
  ids: string[];
  candidateId: string;
  employeeCode: string;
  person: string;
  name: string;
  kind: string;
  description: string;
  date: string;
  unitId: string | null;
  unitCode: string;
  unitName: string;
  total: number;
  instalments: number;
  perInstalment: number;
  recovered: number;
  pending: number;
  /** Taken from payslips above the total (0 = none). */
  overRecovered: number;
  partsPaid: number;
  lastRecoveredIn: string | null;
  status: OwedStatus;
  leftSite: "left" | "moved" | null;
  /** Months recovered, oldest first: period end + amount. */
  history: { periodEnd: string; amount: number }[];
};

export const OWED_STATUS_LABEL: Record<OwedStatus, string> = {
  not_started: "Not started",
  recovering: "Recovering",
  recovered: "Recovered",
  waiting: "Waiting — nothing taken yet",
  settle: "Left — recover in full & final",
};

/**
 * One row per debt (an instalment plan saved as monthly rows is one debt): total, split,
 * recovered (from processed payslips), pending. `today` decides "waiting" — due in a month
 * already over with nothing taken.
 */
export function buildOwedRegister(
  rows: OwedSource[],
  history: RecoveryHistoryRow[],
  today: string,
): OwedRow[] {
  const recoveredBy = new Map<string, { periodEnd: string; amount: number }[]>();
  for (const h of history) {
    recoveredBy.set(h.deduction_id, [
      ...(recoveredBy.get(h.deduction_id) ?? []),
      { periodEnd: h.period_end, amount: round2(Number(h.amount) || 0) },
    ]);
  }
  const groups = new Map<string, OwedSource[]>();
  for (const d of rows) {
    if (!isRecoverable(d)) continue;
    const key = d.emi_group_id || d.id;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const out: OwedRow[] = [];
  for (const [key, parts] of groups) {
    parts.sort((a, b) => a.deduction_date.localeCompare(b.deduction_date));
    const first = parts[0]!;
    const total = round2(parts.reduce((s, d) => s + (Number(d.amount) || 0), 0));
    const instalments =
      parts.length > 1 ? parts.length : Math.max(1, Math.floor(Number(first.installments) || 1));
    const per = round2(total / instalments);
    const byMonth = new Map<string, number>();
    for (const d of parts)
      for (const h of recoveredBy.get(d.id) ?? [])
        byMonth.set(h.periodEnd, round2((byMonth.get(h.periodEnd) ?? 0) + h.amount));
    const hist = [...byMonth.entries()]
      .map(([periodEnd, amount]) => ({ periodEnd, amount }))
      .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
    const taken = round2(hist.reduce((s, h) => s + h.amount, 0));
    const recovered = Math.min(total, taken);
    const overRecovered = round2(Math.max(0, taken - total));
    const pending = round2(Math.max(0, total - recovered));
    const leftSite = first.left_site ?? null;
    const status: OwedStatus =
      pending <= 0.004
        ? "recovered"
        : leftSite
          ? "settle"
          : recovered > 0
            ? "recovering"
            : first.deduction_date.slice(0, 7) < today.slice(0, 7)
              ? "waiting"
              : "not_started";
    out.push({
      key,
      ids: parts.map((d) => d.id),
      candidateId: first.candidate_id,
      employeeCode: first.employee_code ?? "",
      person: first.full_name ?? "",
      name: first.deduction_name.replace(/\s*[—-]\s*(emi|instal?ment|part)\s*\d+.*$/i, ""),
      kind: owedKind(first),
      description: first.description ?? "",
      date: first.deduction_date,
      unitId: first.recover_unit_id ?? first.unit_id ?? null,
      unitCode: first.unit_code ?? "",
      unitName: first.unit_name ?? "",
      total,
      instalments,
      perInstalment: per,
      recovered,
      pending,
      overRecovered,
      partsPaid: Math.min(instalments, Math.floor(recovered / (per || 1) + 1e-6)),
      lastRecoveredIn: hist.length ? hist[hist.length - 1]!.periodEnd : null,
      status,
      leftSite,
      history: hist,
    });
  }
  return out.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      a.person.localeCompare(b.person) ||
      a.name.localeCompare(b.name),
  );
}

export function owedTotals(rows: OwedRow[]): {
  total: number;
  recovered: number;
  pending: number;
  people: number;
  settle: number;
} {
  return {
    settle: round2(rows.filter((r) => r.status === "settle").reduce((s, r) => s + r.pending, 0)),
    total: round2(rows.reduce((s, r) => s + r.total, 0)),
    recovered: round2(rows.reduce((s, r) => s + r.recovered, 0)),
    pending: round2(rows.reduce((s, r) => s + r.pending, 0)),
    people: new Set(rows.filter((r) => r.pending > 0).map((r) => r.candidateId)).size,
  };
}
