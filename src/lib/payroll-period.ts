import { supabase } from "@/integrations/supabase/client";
import { fetchInChunks } from "@/lib/supabase-batch";
import { getReference } from "@/lib/reference-data";
import { supabaseSessionReady } from "@/lib/supabase-ready";

export type PayrollWindow = {
  windowStartDay: number;
  windowEndDay: number;
};

export type PayrollPeriod = {
  start: string;
  end: string;
  mtdEnd: string;
  elapsedDays: number;
  totalDays: number;
};

export type PayrollWindowOption = PayrollWindow & {
  key: string;
  label: string;
  unitCount: number;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function iso(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysInMonth(year: number, monthIdx: number) {
  return new Date(year, monthIdx + 1, 0).getDate();
}

function inclusiveDays(start: Date, end: Date) {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
}

/**
 * Resolve the payroll period represented by a selected payroll month.
 *
 * The period follows the contract's payroll window, exactly like the muster
 * roll: a standard window (1 → 30/31) is the plain calendar month, while a
 * spanning window such as "26 to 25" runs from day 26 of the previous month
 * through day 25 of the viewed month. Keeping this identical to the attendance
 * register is what lets payroll/invoice find the approved attendance sheet.
 */
export function payrollPeriodForMonth(
  year: number,
  monthIdx: number,
  payrollWindow?: PayrollWindow | null,
  today = new Date(),
): PayrollPeriod {
  const startDay = Math.max(1, Number(payrollWindow?.windowStartDay) || 1);
  const endDayRaw = Number(payrollWindow?.windowEndDay) || 0;

  let start: Date;
  let end: Date;
  if (startDay <= 1 || endDayRaw <= 0 || endDayRaw >= startDay) {
    start = new Date(year, monthIdx, 1);
    end = new Date(year, monthIdx, daysInMonth(year, monthIdx));
  } else {
    const prevMonthIdx = monthIdx === 0 ? 11 : monthIdx - 1;
    const prevYear = monthIdx === 0 ? year - 1 : year;
    // "29 to 28" after a 28-day February: the previous period already ended on the 28th, so this one starts on 1 March.
    const prevDays = daysInMonth(prevYear, prevMonthIdx);
    start = new Date(prevYear, prevMonthIdx, Math.max(Math.min(startDay, prevDays), Math.min(endDayRaw, prevDays) + 1));
    end = new Date(year, monthIdx, Math.min(endDayRaw, daysInMonth(year, monthIdx)));
  }

  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const capped = todayDate < start ? start : todayDate > end ? end : todayDate;

  return {
    start: iso(start),
    end: iso(end),
    mtdEnd: iso(capped),
    elapsedDays: todayDate < start ? 0 : inclusiveDays(start, capped),
    totalDays: inclusiveDays(start, end),
  };
}

export function payrollWindowKey(window: PayrollWindow) {
  return `${window.windowStartDay}-${window.windowEndDay}`;
}

export function payrollWindowLabel(window: PayrollWindow) {
  return window.windowStartDay <= 1
    ? `1 to month end`
    : `${window.windowStartDay} to ${window.windowEndDay}`;
}

export function payrollAnchorForDate(window: PayrollWindow, date = new Date()) {
  const spanning = window.windowStartDay > 1 && window.windowEndDay > 0 && window.windowEndDay < window.windowStartDay;
  const anchor = spanning && date.getDate() > window.windowEndDay
    ? new Date(date.getFullYear(), date.getMonth() + 1, 1)
    : new Date(date.getFullYear(), date.getMonth(), 1);
  return { year: anchor.getFullYear(), monthIdx: anchor.getMonth() };
}

/** The attendance period today falls in, named by the month it ends in (21-to-20 on 26 Dec → 21 Dec–20 Jan, "January"). */
export function runningPeriod(window: PayrollWindow, today = new Date()) {
  const anchor = payrollAnchorForDate(window, today);
  const { start, end } = payrollPeriodForMonth(anchor.year, anchor.monthIdx, window, today);
  return { ...anchor, start, end };
}

export function shiftPayrollAnchor(year: number, monthIdx: number, delta: number) {
  const shifted = new Date(year, monthIdx + delta, 1);
  return { year: shifted.getFullYear(), monthIdx: shifted.getMonth() };
}

export function formatPayrollPeriod(period: Pick<PayrollPeriod, "start" | "end">) {
  const format = (value: string, includeYear: boolean) => {
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      ...(includeYear ? { year: "numeric" as const } : {}),
    }).format(new Date(year, month - 1, day));
  };
  const sameYear = period.start.slice(0, 4) === period.end.slice(0, 4);
  return `${format(period.start, !sameYear)} – ${format(period.end, true)}`;
}

export function buildPayrollWindowOptions(
  unitIds: string[],
  windowsByUnit: Map<string, PayrollWindow>,
): PayrollWindowOption[] {
  const counts = new Map<string, PayrollWindowOption>();
  for (const unitId of unitIds) {
    const window = windowsByUnit.get(unitId) ?? { windowStartDay: 1, windowEndDay: 31 };
    const key = payrollWindowKey(window);
    const existing = counts.get(key);
    if (existing) existing.unitCount += 1;
    else counts.set(key, { ...window, key, label: payrollWindowLabel(window), unitCount: 1 });
  }
  return Array.from(counts.values()).sort((a, b) => a.windowStartDay - b.windowStartDay || a.windowEndDay - b.windowEndDay);
}



type ContractWindowRow = { unit_id: string | null; payroll_window_id: string | null };
type PayrollWindowRow = { id: string; window_start_day: number; window_end_day: number };

/**
 * Pure join: the newest active client contract (rows arrive newest first)
 * that carries a payroll window decides each requested unit's window.
 */
export function resolvePayrollWindowsByUnit(
  unitIds: Iterable<string>,
  contracts: ReadonlyArray<ContractWindowRow>,
  windows: ReadonlyArray<PayrollWindowRow>,
): Map<string, PayrollWindow> {
  const wanted = new Set(unitIds);
  const windowIdByUnit = new Map<string, string>();
  for (const contract of contracts) {
    if (contract.unit_id && contract.payroll_window_id && wanted.has(contract.unit_id) && !windowIdByUnit.has(contract.unit_id)) {
      windowIdByUnit.set(contract.unit_id, contract.payroll_window_id);
    }
  }
  const byId = new Map(
    windows.map((row) => [String(row.id), { windowStartDay: row.window_start_day, windowEndDay: row.window_end_day }]),
  );
  const out = new Map<string, PayrollWindow>();
  for (const [unitId, windowId] of windowIdByUnit) {
    const payrollWindow = byId.get(windowId);
    if (payrollWindow) out.set(unitId, payrollWindow);
  }
  return out;
}

/** Above this many units one paged read of all active contracts beats id chunks. */
export const PAYROLL_WINDOW_CHUNK_LIMIT = 600;
const PAGE = 1000;

async function fetchActiveContractWindows(): Promise<ContractWindowRow[]> {
  // Only the contracts that matter (active client contracts that carry a
  // window), paged in parallel once the size is known: ~4 requests instead of
  // one `.in()` request per 150 units.
  const base = () =>
    supabase
      .from("client_contracts")
      .select("unit_id, payroll_window_id", { count: "exact" })
      .eq("record_type", "client")
      .eq("status", "active")
      .not("unit_id", "is", null)
      .not("payroll_window_id", "is", null)
      .order("start_date", { ascending: false })
      .order("id", { ascending: true });
  const first = await base().range(0, PAGE - 1);
  if (first.error) throw first.error;
  const rows = [...((first.data ?? []) as ContractWindowRow[])];
  const total = first.count ?? rows.length;
  if (rows.length < PAGE || total <= PAGE) return rows;
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(total / PAGE) - 1 }, (_, i) => base().range((i + 1) * PAGE, (i + 2) * PAGE - 1)),
  );
  for (const page of pages) {
    if (page.error) throw page.error;
    rows.push(...((page.data ?? []) as ContractWindowRow[]));
  }
  return rows;
}

/** A prefetched read is reused only by the first caller within this window. */
const CONTRACT_WINDOWS_PREFETCH_MS = 30_000;
let prefetchedContractWindows: { at: number; promise: Promise<ContractWindowRow[]> } | null = null;

/**
 * Start the many-units contract-window read early (e.g. while the unit roster
 * RPC is still running). The next `fetchPayrollWindowsByUnit` call on the
 * >PAYROLL_WINDOW_CHUNK_LIMIT path consumes it once; later calls read fresh.
 */
export function prefetchActiveContractWindows(): void {
  if (prefetchedContractWindows && Date.now() - prefetchedContractWindows.at < CONTRACT_WINDOWS_PREFETCH_MS) return;
  const promise = supabaseSessionReady().then(() => fetchActiveContractWindows());
  const entry = { at: Date.now(), promise };
  prefetchedContractWindows = entry;
  promise.catch(() => {
    if (prefetchedContractWindows === entry) prefetchedContractWindows = null;
  });
}

function takeActiveContractWindows(): Promise<ContractWindowRow[]> {
  const entry = prefetchedContractWindows;
  prefetchedContractWindows = null;
  if (entry && Date.now() - entry.at < CONTRACT_WINDOWS_PREFETCH_MS) return entry.promise;
  return fetchActiveContractWindows();
}

/** Load the active client contract's payroll window for every unit. */
export async function fetchPayrollWindowsByUnit(unitIds: string[]): Promise<Map<string, PayrollWindow>> {
  const ids = Array.from(new Set(unitIds.filter(Boolean)));
  if (!ids.length) return new Map();

  const contractsP: Promise<ContractWindowRow[]> = ids.length > PAYROLL_WINDOW_CHUNK_LIMIT
    ? takeActiveContractWindows()
    : fetchInChunks<ContractWindowRow>(ids, (chunk, from, to) =>
        supabase
          .from("client_contracts")
          .select("unit_id, payroll_window_id, start_date")
          .in("unit_id", chunk)
          .eq("record_type", "client")
          .eq("status", "active")
          .order("start_date", { ascending: false })
          .range(from, to),
      );
  // payroll_windows is a small master table: shared, cached reference read.
  const [contracts, windows] = await Promise.all([contractsP, getReference<PayrollWindowRow>("payrollWindows")]);
  return resolvePayrollWindowsByUnit(ids, contracts, windows);
}
