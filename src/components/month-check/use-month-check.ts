import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { clientSites, ownSites, CHARTER_UNITS_QK, fetchCharterUnits, unitsCoveringMonth } from "@/lib/charter-units";
import { getFinanceSharedContext } from "@/lib/finance-shared-context";
import { useFinalInvoicesForUnits } from "@/lib/final-invoice";
import { addGroupInvoiceDifferences, checkSite, summarizeChecks, type CheckResult, type CheckSite } from "@/lib/month-check";
import {
  fetchMarkedSites, fetchMonthSheetSites, fetchProcessedDuties, fetchSiteIdentities, issuedBySite, loadSiteMoney, MONTH_CHECK_BATCH, type Periods,
} from "@/lib/month-check-load";
import { fetchPeriodStatusesForUnitPeriods, PERIOD_STATUS_QK } from "@/lib/period-status";
import { payrollPeriodForMonth } from "@/lib/payroll-period";
import { createPool } from "@/lib/supabase-batch";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { usePayrollWindowSelection } from "@/lib/use-payroll-window-selection";
import { useRegisterPeriods } from "@/lib/use-register-periods";

const QK = "month-check";
const FIVE_MINUTES = 5 * 60_000;
/** Two rounds at a time: a check of the whole company must not slow the app for others. */
const pool = createPool(2);
const keyOf = (p: Periods) => [...p].map(([id, x]) => `${id}:${x.start}:${x.end}`).join("|");
const EMPTY: Periods = new Map();

/** Everything the Month-end check page shows for one month. Reads only. */
export function useMonthCheck(enabled: boolean) {
  const qc = useQueryClient();
  const hasSession = useHasSupabaseSession();
  const on = enabled && hasSession;
  const unitsQ = useQuery({ queryKey: CHARTER_UNITS_QK, queryFn: fetchCharterUnits, staleTime: 60_000, enabled: on });
  const clients = useMemo(() => clientSites(unitsQ.data?.units ?? []), [unitsQ.data]);
  const ownIds = useMemo(() => new Set(ownSites(unitsQ.data?.units ?? []).map((u) => u.id)), [unitsQ.data]);
  const clientIds = useMemo(() => clients.map((u) => u.id), [clients]);
  const { year, monthIdx, setPeriod, windowsByUnit } = usePayrollWindowSelection(clientIds, undefined, "invoice.month-check");
  const roster = useMemo(() => unitsCoveringMonth(clients, year, monthIdx, windowsByUnit), [clients, year, monthIdx, windowsByUnit]);
  const rosterIds = useMemo(() => roster.map((u) => u.id), [roster]);
  const register = useRegisterPeriods(rosterIds, year, monthIdx, windowsByUnit, on);

  // Sites with a sheet this month that the registers no longer list (client closed since, or no contract for the month).
  const month = payrollPeriodForMonth(year, monthIdx);
  const sheetsQ = useQuery({
    queryKey: [QK, "sheets", month.start, month.end],
    enabled: on, staleTime: 30_000,
    queryFn: () => fetchMonthSheetSites(month.start, month.end),
  });
  const extraPeriods = useMemo((): Periods => {
    if (!register.periodsReady || !sheetsQ.data) return EMPTY;
    return new Map([...sheetsQ.data].filter(([id]) => !register.periods.has(id) && !ownIds.has(id)));
  }, [register.periodsReady, register.periods, sheetsQ.data, ownIds]);
  const extraIds = useMemo(() => [...extraPeriods.keys()].sort(), [extraPeriods]);
  const extraQ = useQuery({
    queryKey: [PERIOD_STATUS_QK, QK, keyOf(extraPeriods)],
    enabled: on && extraIds.length > 0, staleTime: 30_000,
    queryFn: async () => {
      const [sites, statuses] = await Promise.all([fetchSiteIdentities(extraIds), fetchPeriodStatusesForUnitPeriods(extraPeriods)]);
      return { sites, statuses };
    },
  });
  const extraReady = register.periodsReady && sheetsQ.isSuccess && (extraIds.length === 0 || extraQ.isSuccess);

  const periods = useMemo((): Periods => {
    const out: Periods = new Map();
    if (!extraReady || !register.statusesQ.data) return out;
    for (const [id, p] of register.periods) out.set(id, { start: p.start, end: p.end });
    for (const [id, p] of extraPeriods) if (extraQ.data?.sites.get(id) && !extraQ.data.sites.get(id)!.ownCompany) out.set(id, p);
    return out;
  }, [extraReady, register.periods, register.statusesQ.data, extraPeriods, extraQ.data]);
  const statusOf = useMemo(() => (id: string) => register.statusesQ.data?.get(id) ?? extraQ.data?.statuses.get(id), [register.statusesQ.data, extraQ.data]);

  // Attendance can be marked before a sheet is sent for approval.
  const unsent = useMemo((): Periods => new Map([...periods].filter(([id]) => (statusOf(id)?.attendance ?? "none") === "none")), [periods, statusOf]);
  const markedQ = useQuery({
    queryKey: [QK, "marked", keyOf(unsent)],
    enabled: on && unsent.size > 0, staleTime: 60_000,
    queryFn: () => fetchMarkedSites(unsent),
  });
  const markedReady = periods.size > 0 && (unsent.size === 0 || markedQ.isSuccess);

  const checkIds = useMemo(
    () => (markedReady ? [...periods.keys()].filter((id) => !unsent.has(id) || markedQ.data?.has(id)).sort() : []),
    [markedReady, periods, unsent, markedQ.data],
  );
  const batches = useMemo(() => {
    const out: Periods[] = [];
    for (let i = 0; i < checkIds.length; i += MONTH_CHECK_BATCH) out.push(new Map(checkIds.slice(i, i + MONTH_CHECK_BATCH).map((id) => [id, periods.get(id)!])));
    return out;
  }, [checkIds, periods]);
  const checkPeriods = useMemo((): Periods => new Map(checkIds.map((id) => [id, periods.get(id)!])), [checkIds, periods]);
  const moneyQs = useQueries({
    queries: batches.map((batch) => ({
      queryKey: [QK, "money", keyOf(batch)],
      enabled: on, staleTime: FIVE_MINUTES,
      queryFn: () => pool.run(async () => loadSiteMoney(batch, undefined, await getFinanceSharedContext(qc, checkPeriods).catch(() => null))),
    })),
  });

  const runs = useMemo(() => {
    const out = new Map<string, string>();
    for (const id of periods.keys()) {
      const s = statusOf(id);
      if (s?.payroll === "processed" && s.runId) out.set(id, s.runId);
    }
    return out;
  }, [periods, statusOf]);
  const runIds = useMemo(() => [...runs.values()].sort(), [runs]);
  const processedQ = useQuery({
    queryKey: [QK, "processed", runIds.join(",")],
    enabled: on && runIds.length > 0, staleTime: 60_000,
    queryFn: () => fetchProcessedDuties(runIds),
  });
  const allIds = useMemo(() => [...periods.keys()].sort(), [periods]);
  const finalsQ = useFinalInvoicesForUnits(on ? allIds : [], { periodEndFrom: month.start, periodEndTo: month.end });

  const moneyData = moneyQs.map((q) => q.data);
  const failedBatches = moneyQs.filter((q) => q.isError && !q.data).length;
  const ready = markedReady && !!finalsQ.data && (runIds.length === 0 || processedQ.isSuccess);
  const results = useMemo((): CheckResult[] => {
    if (!ready) return [];
    const issued = issuedBySite(finalsQ.data!, periods);
    const units = new Map(clients.map((u) => [u.id, u]));
    const batchOf = new Map<string, number>();
    batches.forEach((b, i) => { for (const id of b.keys()) batchOf.set(id, i); });
    const out: CheckResult[] = [];
    for (const [id, p] of periods) {
      const unit = units.get(id);
      const other = extraQ.data?.sites.get(id);
      const batch = batchOf.get(id);
      const data = batch == null ? undefined : moneyData[batch];
      const run = runs.get(id);
      const site: CheckSite = {
        id,
        code: unit?.code ?? other?.code ?? "",
        name: unit?.name || other?.name || unit?.code || "",
        customer: unit?.customer_name ?? other?.customer ?? "",
        customerId: unit?.customer_id ?? other?.customerId ?? "",
        closed: other ? !other.active : false,
        start: p.start, end: p.end,
        status: statusOf(id),
        marked: batch != null,
        money: batch == null || !data ? undefined : data.get(id) ?? null,
        processedDuties: run ? processedQ.data?.get(run) ?? 0 : null,
        issued: issued.get(id) ?? [],
      };
      const r = checkSite(site);
      if (!site.money?.internal) out.push(r);
    }
    return addGroupInvoiceDifferences(out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, periods, clients, batches, extraQ.data, runs, processedQ.data, finalsQ.data, statusOf, ...moneyData]);
  const summary = useMemo(() => summarizeChecks(results), [results]);

  const error = unitsQ.error ?? register.error ?? sheetsQ.error ?? extraQ.error ?? markedQ.error ?? processedQ.error ?? finalsQ.error ?? null;
  return {
    year, monthIdx, setPeriod, results, summary, error,
    /** Statuses and lists are still loading. */
    loading: !error && !ready && !(unitsQ.isSuccess && register.periodsReady && extraReady && register.statusesQ.isSuccess && periods.size === 0),
    /** Clients whose duties and amounts are being worked out. */
    total: checkIds.length,
    done: batches.reduce((n, b, i) => n + (moneyData[i] ? b.size : 0), 0),
    failed: batches.reduce((n, b, i) => n + (moneyQs[i]?.isError && !moneyData[i] ? b.size : 0), 0),
    retryFailed: () => { if (failedBatches) moneyQs.forEach((q) => { if (q.isError) void q.refetch(); }); },
    refresh: () => void Promise.all([
      qc.invalidateQueries({ queryKey: [QK] }), qc.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] }),
      qc.invalidateQueries({ queryKey: ["attendance-saved-periods"] }), finalsQ.refetch(),
    ]),
    refreshing: moneyQs.some((q) => q.isFetching),
  };
}
export type MonthCheck = ReturnType<typeof useMonthCheck>;
