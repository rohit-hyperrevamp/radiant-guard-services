import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchForIds } from "@/lib/supabase-batch";
import { oneRead } from "@/lib/one-read";
import { dashboardFinanceRows, financeRowIsCurrent, splitSavedRegisterTotals, type FinanceRosterUnit, type SavedFinanceRow } from "@/lib/finance-totals";

/** Above this many sites of one window, the whole window is read in one answer. */
const ONE_READ_FROM = 150;

type Periods = Map<string, { start: string; end: string }>;

/**
 * Saved finance_period_totals for exactly these site periods. Rows are read per
 * period window (most sites share one or two), never every period a site ever
 * had: a large window is one period-filtered scan (~2 pages), a small one a
 * few unit-id chunks.
 */
export async function readSavedFinanceRows(periods: Periods, db = supabase): Promise<SavedFinanceRow[]> {
  const groups = new Map<string, { start: string; end: string; ids: string[] }>();
  for (const [id, p] of periods) {
    const key = `${p.start}|${p.end}`;
    const g = groups.get(key) ?? { start: p.start, end: p.end, ids: [] };
    g.ids.push(id);
    groups.set(key, g);
  }
  const table = () => db.from("finance_period_totals" as never).select("*");
  const paged = (g: { start: string; end: string; ids: string[] }) => fetchForIds<SavedFinanceRow>(g.ids, {
    chunk: (chunk, from, to) => table().eq("period_start" as never, g.start as never).eq("period_end" as never, g.end as never).in("unit_id" as never, chunk as never).order("unit_id" as never).range(from, to) as never,
    scan: (from, to) => table().eq("period_start" as never, g.start as never).eq("period_end" as never, g.end as never).order("unit_id" as never).range(from, to) as never,
    idOf: (row) => row.unit_id,
  });
  const all = [...groups.values()];
  const small = all.filter((g) => g.ids.length <= ONE_READ_FROM);
  // Many small windows travel together in one answer instead of one request each.
  const joined = small.length > 1
    ? oneRead<SavedFinanceRow>(db, "finance_totals_for_periods", { p_periods: small.flatMap((g) => g.ids.map((u) => ({ u, s: g.start, e: g.end }))) },
      async () => (await Promise.all(small.map(paged))).flat())
    : Promise.all(small.map(paged)).then((x) => x.flat());
  const parts = await Promise.all([joined, ...all.filter((g) => g.ids.length > ONE_READ_FROM).map(async (g) => {
    const wanted = new Set(g.ids);
    const rows = await oneRead<SavedFinanceRow>(db, "register_finance_totals", { _start: g.start, _end: g.end }, () => paged(g));
    return rows.filter((row) => wanted.has(String(row.unit_id)));
  })]);
  return parts.flat();
}

const recomputeRequested = new Set<string>();
/**
 * Ask the server worker (once per site period per page session) to recompute
 * totals that are missing or stale. Never awaited by the screen; failures are
 * ignored — the register computes those sites live anyway.
 */
export function requestFinanceRecompute(periods: Periods, unitIds: string[], db = supabase): Promise<void> {
  const todo = unitIds.filter((u) => {
    const p = periods.get(u);
    const key = p ? `${u}|${p.start}|${p.end}` : "";
    if (!p || recomputeRequested.has(key)) return false;
    recomputeRequested.add(key);
    return true;
  });
  const call = db.rpc as unknown as (fn: string, args: unknown) => Promise<{ error: { message: string } | null }>;
  const jobs: Promise<unknown>[] = [];
  for (let i = 0; i < todo.length; i += 250) {
    // Supabase query builders are thenables WITHOUT .catch — wrap in a real
    // Promise. This background request must never break the register.
    jobs.push(
      Promise.resolve()
        .then(() =>
          call.call(db, "request_finance_totals", {
            p_periods: todo.slice(i, i + 250).map((u) => ({ u, s: periods.get(u)?.start, e: periods.get(u)?.end })),
          }),
        )
        .catch(() => undefined),
    );
  }
  return Promise.all(jobs).then(() => undefined);
}

/** Register first paint: saved current totals, plus the sites that still need a live compute. */
export async function readRegisterSavedTotals(periods: Periods, db = supabase) {
  const saved = await readSavedFinanceRows(periods, db);
  return splitSavedRegisterTotals(periods, saved);
}

/** Approved attendance for the viewed windows only, never every sheet a site ever had. */
async function readApprovedSheets(periods: Periods): Promise<Set<string>> {
  const windows = [...periods.values()];
  if (!windows.length) return new Set();
  // One read for all windows of the month; the exact site + period check is below.
  const rows = await fetchAllPages<{ unit_id: string; period_start: string; period_end: string }>((from, to) => supabase.from("attendance_sheets").select("unit_id, period_start, period_end")
    .in("period_start", [...new Set(windows.map((w) => w.start))]).in("period_end", [...new Set(windows.map((w) => w.end))]).eq("status", "approved").order("id").range(from, to));
  const out = new Set<string>();
  for (const r of rows) {
    const p = periods.get(r.unit_id);
    if (p && p.start === r.period_start && p.end === r.period_end) out.add(r.unit_id);
  }
  return out;
}

export async function readDashboardFinance(periods: Periods, roster: FinanceRosterUnit[] = []) {
  const ids = [...periods.keys()];
  // Only the viewed month's rows (period-filtered), not every month of every site.
  const [saved, approved] = await Promise.all([readSavedFinanceRows(periods), readApprovedSheets(periods)]);
  const byId = new Map(saved.map((r) => [r.unit_id, r]));
  const pending = ids.filter((id) => { const row = byId.get(id); return !row || !financeRowIsCurrent(row); });
  // Ask the worker for missing/stale totals in the background; the screen never waits on it.
  if (pending.length) void requestFinanceRecompute(periods, pending);
  const rows = dashboardFinanceRows(periods, saved, roster, approved);
  // Pending clients stay listed, but their missing amounts never enter the report totals.
  const pnlTotals = rows.filter(r => r.totals_status === "ready" && !r.internal).reduce((s, r) => ({ contract: s.contract + r.contract_value, invoice: s.invoice + r.invoice_amount, payroll: s.payroll + r.payroll_cost, employer: s.employer + r.employer_contribution }), { contract: 0, invoice: 0, payroll: 0, employer: 0 });
  return { pnlRows: rows, pnlTotals, pending: pending.length };
}
