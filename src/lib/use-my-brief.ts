/** Data for "My brief". Reads the same feeds as the registers and "My pending"; row security still applies. */
import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMyPendingItems } from "@/components/MyPendingItems";
import { fetchFilledUnits } from "@/lib/attendance-filled";
import {
  CHARTER_UNITS_LITE_QK,
  clientSites,
  fetchCharterUnitsLite,
  unitsCoveringMonth,
} from "@/lib/charter-units";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { indiaToday } from "@/lib/duty-shortfall";
import {
  briefMonths,
  endingContractLines,
  lateAttendanceLines,
  lateSheetIds,
  type MonthFacts,
} from "@/lib/morning-brief";
import {
  briefParts,
  briefSiteIds,
  endingSiteLines,
  lateSiteLines,
  myWorkLines,
  toMakeLines,
} from "@/lib/my-brief";
import { groupMyPending } from "@/lib/my-pending";
import {
  fetchPayrollWindowsByUnit,
  payrollWindowKey,
  payrollWindowLabel,
  type PayrollWindow,
} from "@/lib/payroll-period";
import { useAuth } from "@/lib/auth";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { PENDING_WINDOWS, useRegisterPeriods } from "@/lib/use-register-periods";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any; rpc: (fn: string) => any };

type Read = { data: unknown; error: unknown; refetch: () => unknown };
const state = (...reads: Read[]) => ({
  error: reads.some((r) => !!r.error),
  loading: !reads.some((r) => !!r.error) && reads.some((r) => r.data === undefined),
  retry: () => reads.forEach((r) => void (r.error && r.refetch())),
});

/** The person's own waiting work, from the same feed as the "My pending" card. */
function useMyWork() {
  const { can } = useCurrentPermissions();
  const q = useMyPendingItems();
  const lines = useMemo(() => myWorkLines(groupMyPending(q.data ?? [], can)), [q.data, can]);
  return { ...state(q), lines };
}

export function useMyBrief() {
  const session = useHasSupabaseSession();
  const { can, canAction, canExplicit, canWidget, isLoading } = useCurrentPermissions();
  const { user } = useAuth();
  const { candidateId, isFieldOfficer, isLoading: roleLoading } = useCurrentUserRole();
  // The Super Admin has no employee id here; the brief still works from their access.
  const on = session && !!user && !isLoading && !roleLoading;
  const today = indiaToday();
  const months = useMemo(() => briefMonths(today), [today]);
  const work = useMyWork();

  const view = {
    attendance: can("attendance"),
    payroll: can("payroll"),
    invoice: can("invoice"),
    contracts: can("contracts") && canWidget("renewals"),
  };
  const edit = {
    attendance: can("attendance", "edit"),
    payroll: canAction("payroll", "process", "edit", can("payroll", "edit")),
    invoice: canAction("invoice", "finalise", "edit", can("invoice", "edit")),
    contracts: can("contracts", "edit"),
  };
  // Guards, drivers, stores … have no site work: nothing below is read for them.
  const siteWork = on && (view.attendance || view.payroll || view.invoice || view.contracts);

  const unitsQ = useQuery({
    queryKey: CHARTER_UNITS_LITE_QK,
    queryFn: fetchCharterUnitsLite,
    enabled: siteWork,
    staleTime: 10 * 60_000,
  });
  const ownQ = useQuery({
    queryKey: ["my-brief", "own-sites", user?.phone, candidateId],
    enabled: siteWork,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [scope, managed] = await Promise.all([
        db.rpc("current_user_ops_scope"),
        candidateId
          ? db
              .from("units")
              .select("id")
              .eq("status", "active")
              .or(`payroll_manager_id.eq.${candidateId},compliance_manager_id.eq.${candidateId}`)
              .limit(1000)
          : { data: [], error: null },
      ]);
      const error = scope.error ?? managed.error;
      if (error) throw new Error(error.message);
      return [
        ...((scope.data?.unit_ids ?? []) as string[]),
        ...(managed.data as { id: string }[]).map((u) => u.id),
      ];
    },
  });
  const allSites = useMemo(() => clientSites(unitsQ.data?.units ?? []), [unitsQ.data]);
  const coversAll = !isFieldOfficer && canExplicit("attendance", "all_units");
  const picked = useMemo(
    () =>
      briefSiteIds(ownQ.data ? allSites.map((u) => u.id) : [], new Set(ownQ.data ?? []), coversAll),
    [allSites, ownQ.data, coversAll],
  );
  const sites = useMemo(() => {
    const ids = new Set(picked.ids);
    return allSites.filter((u) => ids.has(u.id));
  }, [allSites, picked]);
  const show = briefParts({ ownSites: picked.own, sites: sites.length, view, edit });
  const registersOn = siteWork && (show.attendance || show.payroll || show.invoice);

  const siteKey = useMemo(
    () =>
      sites
        .map((u) => u.id)
        .sort()
        .join(","),
    [sites],
  );
  const windowsQ = useQuery({
    queryKey: ["charter-payroll-windows-all", siteKey],
    enabled: registersOn,
    queryFn: () => fetchPayrollWindowsByUnit(siteKey.split(",")),
  });
  const windows = (windowsQ.data ?? PENDING_WINDOWS) as Map<string, PayrollWindow>;
  const idsByMonth = useMemo(
    () =>
      months.map((m) =>
        windowsQ.data
          ? unitsCoveringMonth(sites, m.year, m.monthIdx, windowsQ.data).map((u) => u.id)
          : [],
      ),
    [months, sites, windowsQ.data],
  );
  const r0 = useRegisterPeriods(
    idsByMonth[0],
    months[0].year,
    months[0].monthIdx,
    windows,
    registersOn,
  );
  const r1 = useRegisterPeriods(
    idsByMonth[1],
    months[1].year,
    months[1].monthIdx,
    windows,
    registersOn,
  );
  const r2 = useRegisterPeriods(
    idsByMonth[2],
    months[2].year,
    months[2].monthIdx,
    windows,
    registersOn,
  );
  const r3 = useRegisterPeriods(
    idsByMonth[3],
    months[3].year,
    months[3].monthIdx,
    windows,
    registersOn,
  );
  const registers = [r0, r1, r2, r3];
  const ready =
    !!windowsQ.data && registers.every((r, i) => !idsByMonth[i].length || !!r.statusesQ.data);
  const registerRead: Read = {
    data: ready || undefined,
    error: windowsQ.error ?? registers.find((r) => r.error)?.error ?? null,
    refetch: () => {
      void windowsQ.refetch();
      registers.forEach((r) => void r.statusesQ.refetch());
    },
  };
  const facts: MonthFacts[] = ready
    ? months.map((month, i) => ({
        month,
        periods: registers[i].periods,
        statuses: registers[i].statusesQ.data ?? new Map(),
      }))
    : [];
  const names = useMemo(() => new Map(sites.map((u) => [u.id, u.name || u.code])), [sites]);
  const siteName = (id: string) => names.get(id) ?? "A client site";

  const lateIds = facts.map((f) => lateSheetIds(f, today));
  const filledQs = useQueries({
    queries: months.map((m, i) => ({
      queryKey: ["attendance-filled-units", "my-brief", m.key, (lateIds[i] ?? []).join()],
      enabled: ready && show.attendance,
      staleTime: 60_000,
      queryFn: () =>
        fetchFilledUnits(
          (lateIds[i] ?? []).map((id) => ({ unit_id: id, ...facts[i].periods.get(id)! })),
        ),
    })),
  });
  const sheets = state(registerRead, ...filledQs);
  const filled = new Map(months.map((m, i) => [m.key, filledQs[i].data ?? new Set<string>()]));
  const sheetLines =
    sheets.loading || sheets.error
      ? []
      : picked.own
        ? lateSiteLines(facts, filled, siteName, today)
        : lateAttendanceLines(
            facts,
            filled,
            (id) => {
              const w = windowsQ.data?.get(id) ?? { windowStartDay: 1, windowEndDay: 31 };
              return { key: payrollWindowKey(w), label: payrollWindowLabel(w) };
            },
            today,
          );

  const contractsQ = useQuery({
    queryKey: ["dashboard-counts-masters-v1", "my-brief", picked.own ? siteKey : "all"],
    enabled: siteWork && show.contracts,
    staleTime: 5 * 60_000,
    queryFn: () => fetchDashboardMasterCounts(picked.own ? new Set(siteKey.split(",")) : undefined),
  });
  const expiring = contractsQ.data?.contractsExpiring ?? [];

  return {
    show,
    work,
    /** Still finding out which sites are mine. */
    finding: siteWork ? state(unitsQ, ownQ) : { error: false, loading: !on, retry: () => {} },
    ownSites: picked.own,
    siteCount: sites.length,
    sheets: { ...sheets, lines: sheetLines, total: lateIds.reduce((n, ids) => n + ids.length, 0) },
    payroll: { ...state(registerRead), ...toMakeLines("payroll", facts, siteName, picked.own) },
    invoice: { ...state(registerRead), ...toMakeLines("invoice", facts, siteName, picked.own) },
    contracts: {
      ...state(contractsQ),
      lines: picked.own
        ? endingSiteLines(expiring, siteName, today)
        : endingContractLines(expiring, today),
      total: expiring.length,
    },
  };
}
