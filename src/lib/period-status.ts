import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Period lifecycle shared by Attendance → Payroll → Invoice.
 *
 * Attendance (`attendance_sheets.status`)
 *   draft      → open, editable
 *   submitted  → awaiting approval, locked for the field officer
 *   approved   → locked; only an approver/admin can reopen
 *   rejected   → back to open
 *
 * Payroll & Invoice (`payroll_runs`)
 *   Stay OPEN until the attendance sheet for that unit+period is approved and
 *   handed off. Once the register has been run, they are marked PROCESSED
 *   (`payroll_status` / `invoice_status`), which locks the money for the
 *   period until an admin reopens it.
 */

export type AttendanceStatus = "draft" | "submitted" | "approved" | "rejected" | "none";
export type MoneyStatus = "open" | "ready" | "approved" | "processed";

export type PeriodStatus = {
  unitId: string;
  attendance: AttendanceStatus;
  handedOff: boolean;
  payroll: MoneyStatus;
  invoice: InvoiceStage;
  runId: string | null;
  /** A final invoice (numbered) has been generated for this site and period. */
  finalised?: boolean;
  /** The client's real (Tally) invoice copy has been uploaded to the sheet. */
  realInvoice?: boolean;
};

/**
 * Invoice stage — four plain steps:
 * open = attendance not approved (even if something was generated or uploaded);
 * ready = approved, nothing generated or uploaded;
 * in_progress = approved and the client's real invoice uploaded, or only a secondary
 *   part of a split invoice generated — the main final invoice is still missing;
 * processed = attendance approved AND the main final invoice generated (fully complete).
 */
export type InvoiceStage = "open" | "ready" | "in_progress" | "processed";
export type InvoiceStageFilter = "all" | InvoiceStage;
export const INVOICE_STAGE_FILTERS: InvoiceStageFilter[] = ["all", "open", "ready", "in_progress", "processed"];

export function invoiceStageOf(p: {
  approved: boolean;
  /** The main final invoice for the period is generated. */
  finalised: boolean;
  realInvoice: boolean;
  markedProcessed?: boolean;
  /** Some part of a split invoice is generated (main or not). */
  partFinalised?: boolean;
}): InvoiceStage {
  // Processed only lists fully completed sites: approved attendance and the main invoice generated.
  if (!p.approved) return "open";
  if (p.finalised) return "processed";
  return p.realInvoice || p.markedProcessed || p.partFinalised ? "in_progress" : "ready";
}

export function matchesInvoiceStage(status: PeriodStatus | undefined, filter: InvoiceStageFilter): boolean {
  return filter === "all" || (status?.invoice ?? "open") === filter;
}

export type PeriodStatusMap = Map<string, PeriodStatus>;

export const PERIOD_STATUS_QK = "period-status-v1";

export function periodStatusQueryKey(unitIds: string[], start: string, end: string) {
  return [PERIOD_STATUS_QK, unitIds.join(","), start, end] as const;
}

export async function fetchPeriodStatuses(
  unitIds: string[],
  periodStart: string,
  periodEnd: string,
): Promise<PeriodStatusMap> {
  const ids = Array.from(new Set(unitIds.filter(Boolean)));
  const out: PeriodStatusMap = new Map();
  if (!ids.length) return out;

  const [{ data: sheets }, { data: runs }, { data: finals }] = await Promise.all([
    supabase
      .from("attendance_sheets" as never)
      .select("unit_id, status, tally_invoice_path")
      .in("unit_id", ids)
      .eq("period_start", periodStart)
      .eq("period_end", periodEnd),
    supabase
      .from("payroll_runs" as never)
      .select("id, unit_id, status, payroll_status, invoice_status")
      .in("unit_id", ids)
      .eq("period_start", periodStart)
      .eq("period_end", periodEnd),
    supabase
      .from("final_invoice_units" as never)
      .select("unit_id, part_key")
      .in("unit_id", ids)
      .eq("period_start", periodStart)
      .eq("period_end", periodEnd),
  ]);
  // A generated final invoice has used its number for good, so the site is
  // "Invoice processed" from that moment; the Tally copy can still be uploaded.
  const finalRows = (finals ?? []) as unknown as Array<{ unit_id: string; part_key: string | null }>;
  const finalised = new Set(finalRows.filter((f) => (f.part_key ?? "main") === "main").map((f) => f.unit_id));
  const partFinalised = new Set(finalRows.map((f) => f.unit_id));

  const sheetRows = ((sheets ?? []) as unknown) as Array<{
    unit_id: string;
    status: AttendanceStatus;
    tally_invoice_path: string | null;
  }>;
  const runRows = ((runs ?? []) as unknown) as Array<{
    id: string;
    unit_id: string;
    status: string;
    payroll_status: string | null;
    invoice_status: string | null;
  }>;

  const sheetByUnit = new Map(sheetRows.map((s) => [s.unit_id, s]));
  const runByUnit = new Map(runRows.map((r) => [r.unit_id, r]));

  for (const unitId of ids) {
    const sheet = sheetByUnit.get(unitId);
    const attendance = sheet?.status ?? "none";
    const run = runByUnit.get(unitId);
    const handedOff = ["submitted", "approved"].includes(run?.status ?? "");
    const ready = attendance === "approved";
    const money = (value: string | null | undefined): MoneyStatus =>
      value === "processed" ? "processed" : ready ? "ready" : "open";
    out.set(unitId, {
      unitId,
      attendance,
      handedOff,
      payroll:
        run?.payroll_status !== "processed" && ready && run?.status === "approved"
          ? "approved"
          : money(run?.payroll_status),
      invoice: invoiceStageOf({ approved: ready, finalised: finalised.has(unitId), partFinalised: partFinalised.has(unitId), realInvoice: !!sheet?.tally_invoice_path, markedProcessed: run?.invoice_status === "processed" }),
      runId: run?.id ?? null,
      finalised: finalised.has(unitId),
      realInvoice: !!sheet?.tally_invoice_path,
    });
  }

  return out;
}

/** Periods per batch_period_statuses call: below the 1,000-row response cap with room for split parts. */
export const PERIOD_STATUS_RPC_CHUNK = 900;
const RPC_PAGE = 1000;

type PeriodRequest = { unit_id: string; period_start: string; period_end: string };

export function chunkPeriodRequests<T>(requested: T[], size = PERIOD_STATUS_RPC_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < requested.length; i += size) chunks.push(requested.slice(i, i + size));
  return chunks;
}

/** One RPC call per chunk; a full page (split-invoice rows) pulls the next one. */
async function fetchStatusPages(chunk: PeriodRequest[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let from = 0; ; from += RPC_PAGE) {
    // Ordered so pages are stable; rows sharing a unit_id are identical.
    const { data, error } = await supabase
      .rpc("batch_period_statuses" as never, { p_periods: chunk } as never)
      .order("unit_id" as never)
      .range(from, from + RPC_PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown[];
    out.push(...page);
    if (page.length < RPC_PAGE) break;
  }
  return out;
}

export async function fetchPeriodStatusesForUnitPeriods(
  periods: Map<string, { start: string; end: string }>,
): Promise<PeriodStatusMap> {
  const out: PeriodStatusMap = new Map();
  if (periods.size === 0) return out;

  const requested = Array.from(periods, ([unit_id, period]) => ({
    unit_id,
    period_start: period.start,
    period_end: period.end,
  }));
  // The API caps any single response at 1,000 rows (and a split invoice adds
  // a row per part), so each call carries up to 900 periods and is paged in
  // the rare case it still fills a page — ~2 calls for 1,800 sites instead of 4.
  const results = await Promise.all(
    chunkPeriodRequests(requested).map((chunk) => fetchStatusPages(chunk)),
  );
  const rows = results.flat() as unknown as Array<{
    unit_id: string;
    attendance_status: AttendanceStatus | null;
    tally_invoice_path: string | null;
    run_id: string | null;
    run_status: string | null;
    payroll_status: string | null;
    invoice_status: string | null;
    finalised: boolean;
    part_finalised?: boolean | null;
  }>;
  for (const row of rows) {
    // finalised = the main invoice is generated; a secondary split part alone is not complete.
    // (Older RPC versions returned one row per part — any main row still wins.)
    const finalised = !!row.finalised || !!out.get(row.unit_id)?.finalised;
    const partFinalised = finalised || !!row.part_finalised;
    const attendance = row.attendance_status ?? "none";
    const ready = attendance === "approved";
    const money = (value: string | null): MoneyStatus =>
      value === "processed" ? "processed" : ready ? "ready" : "open";
    out.set(row.unit_id, {
      unitId: row.unit_id,
      attendance,
      handedOff: ["submitted", "approved"].includes(row.run_status ?? ""),
      payroll:
        row.payroll_status !== "processed" && ready && row.run_status === "approved"
          ? "approved"
          : money(row.payroll_status),
      invoice: invoiceStageOf({ approved: ready, finalised, partFinalised, realInvoice: !!row.tally_invoice_path, markedProcessed: row.invoice_status === "processed" }),
      runId: row.run_id,
      finalised,
      realInvoice: !!row.tally_invoice_path,
    });
  }
  return out;
}

/** Ensure a payroll_runs row exists for the unit+period, then return its id. */
async function ensureRun(unitId: string, periodStart: string, periodEnd: string): Promise<string> {
  const { data: existing } = await supabase
    .from("payroll_runs" as never)
    .select("id")
    .eq("unit_id", unitId)
    .eq("period_start", periodStart)
    .eq("period_end", periodEnd)
    .maybeSingle();
  const id = (existing as { id?: string } | null)?.id;
  if (id) return id;

  const { data, error } = await supabase
    .from("payroll_runs" as never)
    .insert({ unit_id: unitId, period_start: periodStart, period_end: periodEnd, status: "draft" } as never)
    .select("id")
    .single();
  if (error) throw error;
  return (data as unknown as { id: string }).id;
}

export async function setMoneyStatus(params: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
  kind: "payroll" | "invoice";
  next: "processed" | "open";
}): Promise<void> {
  const runId = await ensureRun(params.unitId, params.periodStart, params.periodEnd);
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth?.user?.id ?? null;
  const ts = params.next === "processed" ? new Date().toISOString() : null;
  const patch: Record<string, unknown> =
    params.kind === "payroll"
      ? { payroll_status: params.next, payroll_processed_at: ts, payroll_processed_by: ts ? uid : null }
      : { invoice_status: params.next, invoice_processed_at: ts, invoice_processed_by: ts ? uid : null };

  const { error } = await supabase.from("payroll_runs" as never).update(patch as never).eq("id", runId);
  if (error) throw error;
}

/** Batching window for realtime refreshes — status flips are rare, refetches are not cheap. */
export const REALTIME_REFRESH_MS = 30_000;

const REALTIME_PREFIXES = [
  "dashboard-counts",
  "dashboard-pnl",
  "attendance",
  "finance-charter",
  "payroll",
  "invoice",
  "live-contract-deductions",
];

/**
 * Never refreshed by a status change: every site's contract rate cards / codes
 * (a status flip does not change a contract, and the key names every site, so
 * one approval refetched them all) and the register's live batch computes
 * (one site's change recomputed a whole 120-site batch; the register
 * recomputes just the changed site via the useAttendanceMoneyRealtime callback).
 */
const REALTIME_EXCLUDED_PREFIXES = ["finance-charter-contract", "finance-charter-live"];

/** A changed unit + payroll month (YYYY-MM of period_end), or "all" when the payload lacks them. */
export type RealtimeTarget = { unitId: string; month: string | null } | "all";

export function realtimeTargetOf(payload: { new?: unknown; old?: unknown }): RealtimeTarget {
  const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const n = rec(payload.new);
  const o = rec(payload.old);
  const unitId = (n.unit_id ?? o.unit_id) as string | undefined;
  if (!unitId) return "all";
  const end = (n.period_end ?? o.period_end) as string | undefined;
  return { unitId: String(unitId), month: end ? String(end).slice(0, 7) : null };
}

const DATE_LIKE = /\d{4}-\d{2}/;

/**
 * Should this query refresh for these changes? Only register / money keys, and
 * only those naming a changed unit — and, when the key carries dates, the
 * changed payroll month. "all" (unknown target) refreshes every such key.
 */
export function realtimeKeyMatches(queryKey: readonly unknown[], targets: RealtimeTarget[]): boolean {
  const head = queryKey[0];
  if (typeof head !== "string") return false;
  if (head !== PERIOD_STATUS_QK && !REALTIME_PREFIXES.some((p) => head.startsWith(p))) return false;
  if (REALTIME_EXCLUDED_PREFIXES.some((p) => head.startsWith(p))) return false;
  if (targets.some((t) => t === "all")) return true;
  const text = JSON.stringify(queryKey);
  const hasDates = DATE_LIKE.test(text);
  return targets.some((t) => t !== "all" && text.includes(t.unitId) && (!hasDates || !t.month || text.includes(t.month)));
}

/** Same value as FINAL_INVOICE_QK (final-invoice.ts), kept here so this module stays light. */
export const FINAL_INVOICE_KEY_ROOT = "final-invoices";

/**
 * A final invoice generated or reopened changes only the stage and the invoice number, never the
 * amounts (money is always live), so only those two reads refresh. A reopen (delete) carries no
 * site, so its target is "all"; that is still one batched refresh of the open page's own reads.
 */
export function invoiceChangeKeyMatches(queryKey: readonly unknown[], targets: RealtimeTarget[]): boolean {
  const head = queryKey[0];
  if (head === PERIOD_STATUS_QK) return realtimeKeyMatches(queryKey, targets);
  if (head !== FINAL_INVOICE_KEY_ROOT) return false;
  // This key's dates are a from/to range, not the invoice's own month: match on the site alone.
  if (targets.some((t) => t === "all")) return true;
  const text = JSON.stringify(queryKey);
  return targets.some((t) => t !== "all" && text.includes(t.unitId));
}

/**
 * Live wiring: a sheet transition or payroll-run change refreshes the
 * attendance / payroll / invoice surfaces showing that unit and month. Changes
 * are collected for REALTIME_REFRESH_MS and flushed together, so a burst of
 * approvals costs one refresh instead of a refetch storm.
 */
export function useAttendanceMoneyRealtime(onTargets?: (targets: RealtimeTarget[]) => void) {
  const qc = useQueryClient();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTargetsRef = useRef(onTargets);
  onTargetsRef.current = onTargets;
  useEffect(() => {
    let pending: RealtimeTarget[] = [];
    let pendingInvoices: RealtimeTarget[] = [];
    const flush = () => {
      timerRef.current = null;
      const targets = pending;
      const invoices = pendingInvoices;
      pending = [];
      pendingInvoices = [];
      if (invoices.length) void qc.invalidateQueries({ predicate: (query) => invoiceChangeKeyMatches(query.queryKey, invoices) });
      if (!targets.length) return;
      void qc.invalidateQueries({ predicate: (query) => realtimeKeyMatches(query.queryKey, targets) });
      onTargetsRef.current?.(targets);
    };
    // Max-wait batching: the first change starts the window; later ones join it.
    const startWindow = () => { if (!timerRef.current) timerRef.current = setTimeout(flush, REALTIME_REFRESH_MS); };
    const onChange = (payload: { new?: unknown; old?: unknown }) => {
      pending.push(realtimeTargetOf(payload));
      startWindow();
    };
    const onInvoiceChange = (payload: { new?: unknown; old?: unknown }) => {
      pendingInvoices.push(realtimeTargetOf(payload));
      startWindow();
    };

    // Only status changes (sheet submitted/approved, payroll run updated) refresh
    // money pages. Per-day attendance rows change thousands of times a day (guard
    // punches, bulk imports); listening to them re-downloaded every open payroll
    // and invoice page continuously and overloaded the database.
    const channel = supabase
      .channel("attendance-money-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance_sheets" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "payroll_runs" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "final_invoice_units" }, onInvoiceChange)
      .subscribe();

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [qc]);
}
