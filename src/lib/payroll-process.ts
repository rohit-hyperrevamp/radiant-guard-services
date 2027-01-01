// Payroll processing.
//
// Once attendance is locked and the payroll run is APPROVED, processing the
// run parks every computed money line into its permanent ledger:
//
//   • employee deductions      → public.deductions            (source_kind = 'payroll_run')
//   • employer contributions   → public.employer_contributions
//   • benefits / add-ons       → public.additions             (source_kind = 'payroll_run')
//
// Employees put ON HOLD are skipped entirely — nothing is posted for them and
// a row is written to public.payroll_processing_holds so the exclusion is
// auditable. Processing is idempotent: everything previously posted for the
// run is cleared first.

import { todayIST } from "@/lib/contract-renewals";
import { statutoryHead } from "@/lib/statutory-heads";
import { isBillingAddOn } from "@/lib/contract-billing-addons";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";

export type ProcessLine = { name: string; amount: number };

export type ProcessableRow = {
  payrollLineKey?: string;
  calculationIssues?: { blocking: boolean; detail: string }[];
  candidateId: string;
  employeeCode: string;
  name: string;
  earnings?: ProcessLine[];
  deductions: ProcessLine[];
  employerContributions: ProcessLine[];
  additions: ProcessLine[];
  paidDays?: number;
  edDays?: number;
  gross?: number;
  netPay: number;
  /** Periodic salary lines earned this period, paid later (not in gross / net). */
  deferred?: { name: string; amount: number; payout: string }[];
  /** Debt parts recovered on this payslip (deduction id + amount) — the "owed to us" register reads them. */
  recoveries?: { id: string; amount: number }[];
};

export type ProcessResult = {
  processed: number;
  held: number;
  deductionRows: number;
  employerRows: number;
  additionRows: number;
  netTotal: number;
};

function pickDeductionTypeId(
  name: string,
  types: { id: string; code: string; name: string }[],
): string {
  const n = name.toLowerCase();
  const head = statutoryHead(name);
  const byCode = (code: string) => types.find((t) => t.code === code)?.id;
  if (head === "esic") return byCode("esi_employee") ?? byCode("general_deduction") ?? types[0].id;
  if (head === "epf") return byCode("epf_employee") ?? byCode("general_deduction") ?? types[0].id;
  if (head === "pt")
    return byCode("professional_tax") ?? byCode("general_deduction") ?? types[0].id;
  if (head === "lwf") return byCode("lwf_employee") ?? byCode("welfare_fund") ?? types[0].id;
  if (/uniform|kit\b/.test(n))
    return byCode("uniform") ?? byCode("general_deduction") ?? types[0].id;
  if (/gpaip|group\s*personal\s*accident/.test(n))
    return byCode("gpaip") ?? byCode("general_deduction") ?? types[0].id;
  if (/recruit/.test(n))
    return byCode("recruitment_fee") ?? byCode("general_deduction") ?? types[0].id;
  if (/advance/.test(n))
    return byCode("salary_advance") ?? byCode("general_deduction") ?? types[0].id;
  return byCode("general_deduction") ?? byCode("miscellaneous") ?? types[0].id;
}

function pickAdditionTypeId(
  name: string,
  types: { id: string; code: string; name: string }[],
): string {
  const n = name.toLowerCase();
  const byCode = (code: string) => types.find((t) => t.code === code)?.id;
  if (/bonus/.test(n)) return byCode("bonus") ?? byCode("miscellaneous") ?? types[0].id;
  if (/incentive/.test(n)) return byCode("incentive") ?? byCode("miscellaneous") ?? types[0].id;
  if (/arrear/.test(n)) return byCode("arrears") ?? byCode("miscellaneous") ?? types[0].id;
  if (/uniform/.test(n))
    return byCode("uniform_allowance") ?? byCode("miscellaneous") ?? types[0].id;
  if (/extra\s*duty|overtime|\bot\b/.test(n))
    return byCode("overtime_allowance") ?? byCode("miscellaneous") ?? types[0].id;
  if (/leave\s*encash/.test(n))
    return byCode("leave_encashment") ?? byCode("miscellaneous") ?? types[0].id;
  return byCode("miscellaneous") ?? types[0].id;
}

/** Contribution cadence — everything computed from a monthly register is monthly today. */
function frequencyOf(name: string): "monthly" | "annual" | "half_yearly" {
  const n = name.toLowerCase();
  if (/gpaip|group\s*personal\s*accident|annual|yearly|gratuity|bonus/.test(n)) return "annual";
  if (/half\s*yearly|semi/.test(n)) return "half_yearly";
  return "monthly";
}

/** Turn any Supabase/Postgrest error object into a real Error with a readable message. */
export function asError(e: unknown, context: string): Error {
  if (e instanceof Error) return e;
  const o = (e ?? {}) as Record<string, unknown>;
  const bits = [o.message, o.details, o.hint, o.code].filter(Boolean).join(" — ");
  return new Error(`${context}: ${bits || JSON.stringify(o)}`);
}

/** Persist the exact figures paid for a run version so amendments can diff against them. */
function buildSnapshots(args: {
  runId: string;
  unitId: string;
  version: number;
  rows: ProcessableRow[];
  heldIds: Set<string>;
  uid: string | null;
}) {
  // An employee can appear on several register rows (one per unit designation).
  // The snapshot is per candidate, so those rows are AGGREGATED — never dropped,
  // otherwise the paid figure is understated and a later amendment diff invents
  // a change for someone nobody touched.
  const byCandidate = new Map<string, ProcessableRow>();
  for (const r of args.rows) {
    if (!r.candidateId) continue;
    const prev = byCandidate.get(r.candidateId);
    if (!prev) {
      byCandidate.set(r.candidateId, { ...r });
      continue;
    }
    byCandidate.set(r.candidateId, {
      ...prev,
      paidDays: (Number(prev.paidDays) || 0) + (Number(r.paidDays) || 0),
      edDays: (Number(prev.edDays) || 0) + (Number(r.edDays) || 0),
      gross: (Number(prev.gross) || 0) + (Number(r.gross) || 0),
      netPay: (Number(prev.netPay) || 0) + (Number(r.netPay) || 0),
      earnings: [...(prev.earnings ?? []), ...(r.earnings ?? [])],
      deductions: [...(prev.deductions ?? []), ...(r.deductions ?? [])],
      employerContributions: [
        ...(prev.employerContributions ?? []),
        ...(r.employerContributions ?? []),
      ],
      additions: [...(prev.additions ?? []), ...(r.additions ?? [])],
      deferred: [...(prev.deferred ?? []), ...(r.deferred ?? [])],
      recoveries: [...(prev.recoveries ?? []), ...(r.recoveries ?? [])],
    });
  }
  // Adding decimals leaves tails like 12300.300000000001; drop them, keep every real digit.
  const exact = (n: number) => Number(n.toFixed(6));
  const payload = [...byCandidate.values()].map((r) => ({
    payroll_run_id: args.runId,
    unit_id: args.unitId,
    candidate_id: r.candidateId,
    version: args.version,
    employee_code: r.employeeCode ?? "",
    full_name: r.name ?? "",
    paid_days: Number(r.paidDays) || 0,
    ed_days: Number(r.edDays) || 0,
    gross: exact(Number(r.gross) || 0),
    total_deductions: exact((r.deductions ?? []).reduce((s, d) => s + (Number(d.amount) || 0), 0)),
    // Reliever / management fee lines are flagged billing add-ons: kept as a record, never in the total.
    total_employer: exact((r.employerContributions ?? []).filter((d) => !isBillingAddOn(d)).reduce(
      (s, d) => s + (Number(d.amount) || 0),
      0,
    )),
    net_pay: exact(Number(r.netPay) || 0),
    earnings: r.earnings ?? [],
    deductions: r.deductions ?? [],
    employer_contributions: r.employerContributions ?? [],
    additions: r.additions ?? [],
    deferred: r.deferred ?? [],
    recoveries: r.recoveries ?? [],
    on_hold: args.heldIds.has(r.candidateId),
    posted_by: args.uid,
  }));

  return payload;
}

type PayrollType = { id: string; code: string; name: string };

/**
 * Signed-in user id (from the local session — the atomic RPC re-checks auth
 * under invoker RLS) and the deduction/addition type masters, read together;
 * plus any caller check (`preflight`, e.g. the PT re-check) run alongside.
 * A failed preflight is reported first, exactly as when it ran before.
 */
export async function loadPostingContext(preflight?: Promise<unknown>): Promise<{ uid: string; deductionTypes: PayrollType[]; additionTypes: PayrollType[] }> {
  const [pre, session, types] = await Promise.allSettled([
    preflight ?? Promise.resolve(),
    supabase.auth.getSession(),
    Promise.all([
      supabase.from("deduction_types").select("id, code, name"),
      supabase.from("addition_types").select("id, code, name"),
    ]),
  ]);
  if (pre.status === "rejected") throw pre.reason;
  if (session.status === "rejected") throw session.reason;
  const uid = session.value.data.session?.user?.id;
  if (!uid) throw new Error("Log in to Radiant before saving payroll");
  if (types.status === "rejected") throw asError(types.reason, "Could not load payroll types");
  const [{ data: dTypes, error: dError }, { data: aTypes, error: aError }] = types.value;
  if (dError || aError) throw asError(dError || aError, "Could not load payroll types");
  return {
    uid,
    deductionTypes: (dTypes ?? []) as PayrollType[],
    additionTypes: (aTypes ?? []) as PayrollType[],
  };
}

/** One database transaction; never fall back to separate ledger writes. */
async function savePosting(payload: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc(
    "save_payroll_posting_atomic" as never,
    { _payload: payload } as never,
  );
  if (error) throw asError(error, "Payroll was not saved. No partial-save fallback was attempted");
}

type PostingRun = { runId: string; unitId: string; unitLabel: string; periodStart: string; periodEnd: string };

/** The ledger lines a payslip posts: used when processing, and when a held salary is released later. */
export function postingLines(
  { runId, unitId, unitLabel, periodStart, periodEnd }: PostingRun,
  payable: Pick<ProcessableRow, "candidateId" | "deductions" | "additions" | "employerContributions">[],
  deductionTypes: PayrollType[],
  additionTypes: PayrollType[],
) {
  const ref = `payroll_run:${runId}`;
  const periodLabel = `${unitLabel} · ${periodStart} → ${periodEnd}`;

  const deductionRows: Record<string, unknown>[] = [];
  const additionRows: Record<string, unknown>[] = [];
  const employerRows: Record<string, unknown>[] = [];

  for (const r of payable) {
    for (const d of r.deductions) {
      const amount = Math.round((Number(d.amount) || 0) * 100) / 100;
      if (amount <= 0) continue;
      deductionRows.push({
        unit_id: unitId,
        candidate_id: r.candidateId,
        deduction_type_id: pickDeductionTypeId(d.name, deductionTypes),
        deduction_name: d.name,
        deduction_date: periodEnd,
        amount,
        calculation_type: "lumpsum",
        entry_mode: "lumpsum",
        installments: 1,
        description: `Payroll ${periodLabel}`,
        status: "completed",
        source_kind: "payroll_run",
        source_ref: ref,
      });
    }
    for (const a of r.additions) {
      const amount = Math.round((Number(a.amount) || 0) * 100) / 100;
      if (amount <= 0) continue;
      additionRows.push({
        // Site-scoped like deductions: the posting RPC checks it matches the run.
        unit_id: unitId,
        candidate_id: r.candidateId,
        addition_type_id: pickAdditionTypeId(a.name, additionTypes),
        addition_name: a.name,
        addition_date: periodEnd,
        amount,
        calculation_type: "lumpsum",
        entry_mode: "lumpsum",
        installments: 1,
        description: `Payroll ${periodLabel}`,
        status: "completed",
        source_kind: "payroll_run",
        source_ref: ref,
      });
    }
    for (const e of r.employerContributions) {
      // Billed margin (reliever / management fee / service charges) never enters the contribution ledger.
      if (isBillingAddOn(e)) continue;
      const amount = Math.round((Number(e.amount) || 0) * 100) / 100;
      if (amount <= 0) continue;
      employerRows.push({
        candidate_id: r.candidateId,
        unit_id: unitId,
        payroll_run_id: runId,
        contribution_name: e.name,
        amount,
        frequency: frequencyOf(e.name),
        period_start: periodStart,
        period_end: periodEnd,
        contribution_date: periodEnd,
        status: "processed",
        notes: `Payroll ${periodLabel}`,
        source_kind: "payroll_run",
        source_ref: ref,
      });
    }
  }

  return { deductionRows, additionRows, employerRows };
}

export async function processPayrollRun(args: {
  runId: string;
  unitId: string;
  unitLabel: string;
  periodStart: string;
  periodEnd: string;
  rows: ProcessableRow[];
  heldCandidateIds: string[];
  holdReason?: string;
  version?: number;
  /** Caller check that must pass before saving (runs alongside the type reads). */
  preflight?: Promise<unknown>;
}): Promise<ProcessResult> {
  const { runId, unitId, unitLabel, periodStart, periodEnd, rows } = args;
  const lineKeys = new Set<string>();
  for (const row of rows) {
    if (row.calculationIssues?.some((i) => i.blocking)) throw new Error("Resolve saved contract exceptions before posting payroll");
    if (row.payrollLineKey && lineKeys.has(row.payrollLineKey)) throw new Error("Duplicate payroll duty line; no payroll was posted");
    if (row.payrollLineKey) lineKeys.add(row.payrollLineKey);
  }
  const held = new Set(args.heldCandidateIds);
  const payable = rows.filter((r) => !held.has(r.candidateId));

  const { uid, deductionTypes, additionTypes } = await loadPostingContext(args.preflight);
  if (deductionTypes.length === 0) throw new Error("No deduction types configured");
  if (additionTypes.length === 0) throw new Error("No addition types configured");

  const { deductionRows, additionRows, employerRows } = postingLines(args, payable, deductionTypes, additionTypes);

  const holdRows = Array.from(new Map(rows.map((r) => [r.candidateId, r])).values())
    .filter((r) => held.has(r.candidateId))
    .map((r) => ({
      payroll_run_id: runId,
      candidate_id: r.candidateId,
      unit_id: unitId,
      reason: args.holdReason?.trim() || "Excluded from payroll processing",
      status: "on_hold",
      created_by: uid,
    }));

  const result = {
    processed: payable.length,
    held: holdRows.length,
    deductionRows: deductionRows.length,
    employerRows: employerRows.length,
    additionRows: additionRows.length,
    netTotal: Math.round(payable.reduce((s, r) => s + (Number(r.netPay) || 0), 0) * 100) / 100,
  };
  await savePosting({
    mode: "regular",
    runId,
    unitId,
    periodStart,
    periodEnd,
    version: args.version ?? 1,
    deductions: deductionRows,
    additions: additionRows,
    contributions: employerRows,
    holds: holdRows,
    snapshots: buildSnapshots({
      runId,
      unitId,
      version: args.version ?? 1,
      rows,
      heldIds: held,
      uid,
    }),
    result,
  });

  return {
    processed: payable.length,
    held: holdRows.length,
    deductionRows: deductionRows.length,
    employerRows: employerRows.length,
    additionRows: additionRows.length,
    netTotal: Math.round(payable.reduce((s, r) => s + (Number(r.netPay) || 0), 0) * 100) / 100,
  };
}

/** Pay a held salary: posts the saved payslip's lines and lets the Bank file pay it. Returns the net pay. */
export async function releaseHeldSalary(args: PostingRun & {
  note: string;
  payslip: { candidate_id: string; deductions: ProcessLine[]; additions: ProcessLine[]; employer_contributions: ProcessLine[] };
}): Promise<number> {
  const { deductionTypes, additionTypes } = await loadPostingContext();
  if (!deductionTypes.length || !additionTypes.length) throw new Error("Deduction/addition types not configured");
  const p = args.payslip;
  const lines = postingLines(
    args,
    [{ candidateId: p.candidate_id, deductions: p.deductions ?? [], additions: p.additions ?? [], employerContributions: p.employer_contributions ?? [] }],
    deductionTypes,
    additionTypes,
  );
  const { data, error } = await supabase.rpc("payroll_release_hold" as never, {
    _run: args.runId,
    _candidate: p.candidate_id,
    _note: args.note,
    _lines: { deductions: lines.deductionRows, additions: lines.additionRows, contributions: lines.employerRows },
  } as never);
  if (error) throw asError(error, "The salary was not released");
  return Number(data) || 0;
}

// ---------------------------------------------------------------------------
// Amendments
//
// A period that has already been processed is never re-posted wholesale. When
// an amended (v2+) attendance sheet is approved, only the employees whose money
// actually moved get a delta line:
//
//   net increase  → additions   ("Payroll arrears — <period> v2")
//   net decrease  → deductions  ("Payroll recovery — <period> v2")
//   employer cost → employer_contributions adjustment (may be negative)
//
// Everything is keyed on source_ref = payroll_run:<id>:v<version>, so
// re-processing the same amendment replaces its own lines and nothing else.
// ---------------------------------------------------------------------------

export type SnapshotTotals = {
  paidDays: number;
  edDays: number;
  gross: number;
  totalDeductions: number;
  totalEmployer: number;
  netPay: number;
};

export type AmendmentDelta = {
  candidateId: string;
  employeeCode: string;
  name: string;
  before: SnapshotTotals;
  after: SnapshotTotals;
  /** Component-level figures so each register (ESI, EPF, PT, LWF…) can be adjusted head by head. */
  earningsBefore?: ProcessLine[];
  earningsAfter?: ProcessLine[];
  deductionsBefore?: ProcessLine[];
  deductionsAfter?: ProcessLine[];
  employerBefore?: ProcessLine[];
  employerAfter?: ProcessLine[];
};

/** name → amount, canonical-cased, summing duplicate heads. */
export function linesToMap(lines: ProcessLine[] | undefined | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines ?? []) {
    const key = (l?.name || "").trim();
    if (!key) continue;
    m.set(key, Math.round(((m.get(key) ?? 0) + (Number(l.amount) || 0)) * 100) / 100);
  }
  return m;
}

/** Per-head before/after/delta for two line sets (union of names, zero-filled). */
export function diffLines(
  before: ProcessLine[] | undefined | null,
  after: ProcessLine[] | undefined | null,
): Array<{ name: string; before: number; after: number; delta: number }> {
  const b = linesToMap(before);
  const a = linesToMap(after);
  const names = Array.from(new Set([...b.keys(), ...a.keys()]));
  return names
    .map((name) => {
      const bv = b.get(name) ?? 0;
      const av = a.get(name) ?? 0;
      return { name, before: bv, after: av, delta: Math.round((av - bv) * 100) / 100 };
    })
    .sort((x, y) => x.name.localeCompare(y.name));
}

export type AmendmentResult = {
  version: number;
  affected: number;
  arrears: number;
  recoveries: number;
  netImpact: number;
  employerImpact: number;
};

/**
 * The day an amendment's difference is dated: the day after the last payroll already processed at this client.
 * Payroll reads these lines only in the period that holds their date, so a date inside a month that is already
 * paid would never be paid or recovered.
 */
export async function nextOpenPayrollDay(unitId: string, periodEnd: string): Promise<string> {
  const { data, error } = await supabase
    .from("payroll_runs")
    .select("period_end")
    .eq("unit_id", unitId)
    .gt("period_start", periodEnd)
    .eq("payroll_status", "processed")
    .order("period_end", { ascending: false })
    .limit(1);
  if (error) throw error;
  const d = new Date(`${data?.[0]?.period_end ?? periodEnd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function processPayrollAmendment(args: {
  runId: string;
  unitId: string;
  unitLabel: string;
  periodStart: string;
  periodEnd: string;
  version: number;
  deltas: AmendmentDelta[];
  rows: ProcessableRow[];
  heldCandidateIds: string[];
  /** First day of the next payroll still open at this client (`nextOpenPayrollDay`); default = the day after this period. */
  applyFrom?: string;
}): Promise<AmendmentResult> {
  const { runId, unitId, unitLabel, periodStart, periodEnd, version } = args;
  const held = new Set(args.heldCandidateIds);
  const ref = `payroll_run:${runId}:v${version}`;
  const periodLabel = `${unitLabel} · ${periodStart} → ${periodEnd}`;

  // An amendment raised after the run was paid is NOT settled money — it is an
  // open item recovered/paid in the NEXT payroll. It is therefore dated to the
  // first day of the next window (the apply date) and left status = 'active'
  // so the next run picks it up, instead of being closed as 'completed'.
  const applyDate = args.applyFrom ?? (() => {
    const d = new Date(`${periodEnd}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  const registeredOn = todayIST();
  const fmtDate = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });

  const { uid, deductionTypes, additionTypes } = await loadPostingContext();
  if (!deductionTypes.length || !additionTypes.length)
    throw new Error("Deduction/addition types not configured");

  const additionRows: Record<string, unknown>[] = [];
  const deductionRows: Record<string, unknown>[] = [];
  const employerRows: Record<string, unknown>[] = [];
  let arrears = 0;
  let recoveries = 0;
  let employerImpact = 0;

  for (const d of args.deltas) {
    if (held.has(d.candidateId)) continue;
    const netDelta = Math.round(((d.after.netPay || 0) - (d.before.netPay || 0)) * 100) / 100;
    const empDelta =
      Math.round(((d.after.totalEmployer || 0) - (d.before.totalEmployer || 0)) * 100) / 100;
    const dayDelta = Math.round(((d.after.paidDays || 0) - (d.before.paidDays || 0)) * 100) / 100;
    const wagesMoved = diffLines(d.earningsBefore, d.earningsAfter).some((l) => Math.abs(l.delta) > 0.004);
    const reason =
      dayDelta === 0 && !wagesMoved
        ? `Statutory correction (v${version}) — PF/ESIC/PT/LWF revised, wages unchanged`
        : dayDelta === 0
        ? `Attendance amendment (v${version}) — pay revised`
        : dayDelta > 0
          ? `${dayDelta} extra payable day${Math.abs(dayDelta) === 1 ? "" : "s"} credited (v${version})`
          : `${Math.abs(dayDelta)} payable day${Math.abs(dayDelta) === 1 ? "" : "s"} paid extra, to recover (v${version})`;
    const note =
      `Reason: ${reason}. Payroll amendment v${version} — ${periodLabel}. ` +
      `Paid days ${d.before.paidDays} → ${d.after.paidDays}, net ₹${d.before.netPay} → ₹${d.after.netPay}. ` +
      `Registered on ${fmtDate(registeredOn)}; to be applied in the next payroll starting ${fmtDate(applyDate)}.`;

    const period = periodStart.slice(0, 7);

    // ---- 1. Wage side -----------------------------------------------------
    // The earnings movement (Basic, DA, HRA, Conv, WA…) is consolidated into a
    // SINGLE "Gross" line so the next payroll recovers/credits the whole wage
    // difference in one ledger row. The individual heads stay in the note.
    const earningDiffs = diffLines(d.earningsBefore, d.earningsAfter).filter(
      (l) => Math.abs(l.delta) > 0.004,
    );
    const deductionDiffs = diffLines(d.deductionsBefore, d.deductionsAfter).filter(
      (l) => Math.abs(l.delta) > 0.004,
    );
    // Billing add-ons are never contributions, before or after — no ledger delta for them.
    const employerDiffs = diffLines(
      (d.employerBefore ?? []).filter((x) => !isBillingAddOn(x)),
      (d.employerAfter ?? []).filter((x) => !isBillingAddOn(x)),
    ).filter((l) => Math.abs(l.delta) > 0.004);

    const earningDeltaTotal = Math.round(earningDiffs.reduce((s, l) => s + l.delta, 0) * 100) / 100;
    const deductionDeltaTotal =
      Math.round(deductionDiffs.reduce((s, l) => s + l.delta, 0) * 100) / 100;

    // Fall back to the totals-only path when the caller could not supply lines
    // (older snapshots have no component jsonb).
    const grossDelta = earningDiffs.length
      ? earningDeltaTotal
      : Math.round((netDelta + deductionDeltaTotal) * 100) / 100;
    const headBreakup = earningDiffs
      .map((l) => `${l.name} ₹${l.before.toFixed(2)} → ₹${l.after.toFixed(2)}`)
      .join(", ");
    const wageLines: Array<{ name: string; delta: number }> =
      Math.abs(grossDelta) > 0.004 ? [{ name: "Gross", delta: grossDelta }] : [];

    for (const l of wageLines) {
      const detail =
        `${note} Gross ₹${(d.before.gross ?? 0).toFixed(2)} → ₹${(d.after.gross ?? 0).toFixed(2)} — ` +
        `${l.delta >= 0 ? "credited" : "recovered"} ₹${Math.abs(l.delta).toFixed(2)}.` +
        (headBreakup ? ` Heads: ${headBreakup}.` : "");
      if (l.delta > 0) {
        arrears += l.delta;
        additionRows.push({
          // Site-scoped like the deduction rows, so only this site's next
          // payroll pays the arrear (not every site the guard works at).
          unit_id: unitId,
          candidate_id: d.candidateId,
          addition_type_id: pickAdditionTypeId(l.name, additionTypes),
          addition_name: `Gross arrears — amendment v${version} (${period})`,
          addition_date: applyDate,
          amount: Math.round(l.delta * 100) / 100,
          calculation_type: "lumpsum",
          entry_mode: "lumpsum",
          installments: 1,
          description: detail,
          status: "active",
          source_kind: "payroll_amendment",
          source_ref: ref,
        });
      } else {
        recoveries += Math.abs(l.delta);
        deductionRows.push({
          unit_id: unitId,
          candidate_id: d.candidateId,
          deduction_type_id: pickDeductionTypeId("general", deductionTypes),
          deduction_name: `Gross deduction — amendment v${version} (${period})`,
          deduction_date: applyDate,
          // Ledger adjustments use signed net-impact values. A gross recovery
          // is negative because it reduces the employee's next net payroll;
          // payroll consumption recognises this head and applies its magnitude
          // as a deduction.
          amount: Math.round(l.delta * 100) / 100,
          calculation_type: "lumpsum",
          entry_mode: "lumpsum",
          installments: 1,
          description: detail,
          status: "active",
          source_kind: "payroll_amendment",
          source_ref: ref,
        });
      }
    }

    // ---- 2. Employee deduction heads --------------------------------------
    // A lower gross means less ESI / EPF / PT was actually due. Keep both
    // increases and reductions in the deduction ledger under their own head.
    // Reductions are signed negative rows: moving them to Additions would hide
    // the correction from the statutory deduction register.
    for (const l of deductionDiffs) {
      const typeId = pickDeductionTypeId(l.name, deductionTypes);
      const detail =
        `${note} Head: ${l.name} — ₹${l.before.toFixed(2)} → ₹${l.after.toFixed(2)} ` +
        `(${l.delta >= 0 ? "additional recovery" : "excess deducted, refunded"} ₹${Math.abs(l.delta).toFixed(2)}).`;
      if (l.delta > 0) recoveries += l.delta;
      else arrears += Math.abs(l.delta);
      deductionRows.push({
        unit_id: unitId,
        candidate_id: d.candidateId,
        deduction_type_id: typeId,
        deduction_name: `${l.name} — amendment v${version} (${period})`,
        deduction_date: applyDate,
        amount: Math.round(l.delta * 100) / 100,
        calculation_type: "lumpsum",
        entry_mode: "lumpsum",
        installments: 1,
        description: detail,
        status: "active",
        source_kind: "payroll_amendment",
        source_ref: ref,
      });
    }

    // ---- 3. Employer contribution heads -----------------------------------
    // Employer EPF / ESI / EDLI / admin charges move with the wage too — post
    // each head separately (amount may be negative) so the contribution
    // register nets off correctly instead of showing one blended adjustment.
    const empLines = employerDiffs.length
      ? employerDiffs
      : Math.abs(empDelta) > 0.004
        ? [
            {
              name: "Employer cost",
              before: d.before.totalEmployer || 0,
              after: d.after.totalEmployer || 0,
              delta: empDelta,
            },
          ]
        : [];
    for (const l of empLines) {
      employerImpact += l.delta;
      employerRows.push({
        candidate_id: d.candidateId,
        unit_id: unitId,
        payroll_run_id: runId,
        contribution_name: `${l.name} — amendment v${version}`,
        amount: Math.round(l.delta * 100) / 100,
        frequency: frequencyOf(l.name),
        period_start: periodStart,
        period_end: periodEnd,
        contribution_date: applyDate,
        status: "active",
        notes:
          `${note} Head: ${l.name} — ₹${l.before.toFixed(2)} → ₹${l.after.toFixed(2)} ` +
          `(${l.delta >= 0 ? "increase" : "reversal"} ₹${Math.abs(l.delta).toFixed(2)}).`,
        source_kind: "payroll_amendment",
        source_ref: ref,
      });
    }
  }

  const result = {
    version,
    affected: new Set([...additionRows, ...deductionRows].map((r) => String(r.candidate_id ?? "")))
      .size,
    arrears: Math.round(arrears * 100) / 100,
    recoveries: Math.round(recoveries * 100) / 100,
    netImpact: Math.round((arrears - recoveries) * 100) / 100,
    employerImpact: Math.round(employerImpact * 100) / 100,
  };
  await savePosting({
    mode: "amendment",
    runId,
    unitId,
    periodStart,
    periodEnd,
    version,
    deductions: deductionRows,
    additions: additionRows,
    contributions: employerRows,
    holds: [],
    snapshots: buildSnapshots({ runId, unitId, version, rows: args.rows, heldIds: held, uid }),
    result,
  });

  return {
    version,
    affected: new Set(
      [...additionRows, ...deductionRows].map((r) =>
        String((r as { candidate_id?: string }).candidate_id ?? ""),
      ),
    ).size,

    arrears: Math.round(arrears * 100) / 100,
    recoveries: Math.round(recoveries * 100) / 100,
    netImpact: Math.round((arrears - recoveries) * 100) / 100,
    employerImpact: Math.round(employerImpact * 100) / 100,
  };
}

export async function fetchRunSnapshots(runId: string) {
  const data = await fetchAllPages((from, to) =>
    supabase
      .from("payroll_run_snapshots" as never)
      .select(
        "candidate_id, version, employee_code, full_name, paid_days, ed_days, gross, total_deductions, total_employer, net_pay, earnings, deductions, employer_contributions, additions, deferred, recoveries, on_hold, posted_at",
      )
      .eq("payroll_run_id", runId)
      .order("version", { ascending: true })
      .order("id")
      .range(from, to),
  );
  return (data ?? []) as unknown as Array<{
    candidate_id: string;
    version: number;
    employee_code: string;
    full_name: string;
    paid_days: number;
    ed_days: number;
    gross: number;
    total_deductions: number;
    total_employer: number;
    net_pay: number;
    earnings: ProcessLine[];
    deductions: ProcessLine[];
    employer_contributions: ProcessLine[];
    additions: ProcessLine[];
    deferred?: ProcessableRow["deferred"] | null;
    recoveries?: ProcessableRow["recoveries"] | null;
    on_hold: boolean;
    posted_at: string;
  }>;
}
