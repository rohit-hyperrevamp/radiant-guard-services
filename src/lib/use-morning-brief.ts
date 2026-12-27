/**
 * Morning brief data. Every section reads the feed its own page reads (register periods and statuses,
 * saved finance totals, pending list, payment board, master counts, attendance compliance) and loads on
 * its own, so one slow read never holds the page. Lines are made in `morning-brief.ts`.
 */
import { useEffect, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { COMPLIANCE_DUTY_LIMIT } from "@/components/AttendanceComplianceBox";
import { useInvoicePaymentBoard } from "@/components/InvoicePaymentBoard";
import { usePendingOverview } from "@/components/PendingTracker";
import { fetchFilledUnits } from "@/lib/attendance-filled";
import {
  CHARTER_UNITS_LITE_QK,
  clientSites,
  fetchCharterUnitsLite,
  unitsCoveringMonth,
} from "@/lib/charter-units";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { indiaToday } from "@/lib/duty-shortfall";
import { readDashboardFinance, readSavedFinanceRows } from "@/lib/finance-summary-read";
import { financeRowIsCurrent } from "@/lib/finance-totals";
import {
  briefMonths,
  endingContractLines,
  freshDocumentLines,
  lateAttendanceLines,
  lateSheetIds,
  lateWaitingLines,
  marginFalls,
  missingFigures,
  missingRateLines,
  MISSING_RATE_TEXT,
  notInvoiced,
  overdueTaskLines,
  overLimitLines,
  peopleToAct,
  shortSiteLines,
  unpaidByAge,
  type BriefFinanceRow,
  type BriefTask,
  type MonthFacts,
  type OverworkedPerson,
  type PendingPerson,
} from "@/lib/morning-brief";
import {
  fetchPayrollWindowsByUnit,
  prefetchActiveContractWindows,
  payrollWindowKey,
  payrollWindowLabel,
} from "@/lib/payroll-period";
import { useCurrentPermissions } from "@/lib/rbac";
import { fetchAllPages } from "@/lib/supabase-batch";
import { supabaseSessionReady, useHasSupabaseSession } from "@/lib/supabase-ready";
import { useAuth } from "@/lib/auth";
import { useManagerFieldOfficerScope, useOperationalUnitScope } from "@/lib/use-manager-scope";
import { PENDING_WINDOWS, prefetchSavedPeriods, useRegisterPeriods } from "@/lib/use-register-periods";
import type { PayrollWindow } from "@/lib/payroll-period";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as {
  from: (t: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};

const FRESH = 60_000;
/** Short key for a long period list. */
const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
};
type Read = { data: unknown; error: unknown; refetch: () => unknown };
/** One state for several reads: loading until all have answered, an error if any failed. */
const state = (...reads: Read[]) => ({
  error: reads.some((r) => !!r.error),
  loading: !reads.some((r) => !!r.error) && reads.some((r) => r.data === undefined),
  retry: () =>
    reads.forEach((r) => {
      if (r.error) void r.refetch();
    }),
});

export function useMorningBrief(enabled: boolean) {
  const { user } = useAuth();
  const session = useHasSupabaseSession();
  const {
    can,
    canSub,
    canSwitch,
    canWidget,
    isLoading: permsLoading,
    isSuperAdmin,
  } = useCurrentPermissions();
  const on = enabled && session && !!user && !permsLoading;
  const today = indiaToday();
  const months = useMemo(() => briefMonths(today), [today]);

  // Saved totals need Invoice and Payroll view; money lines also need the dashboard's commercial switch.
  const canReadTotals = can("invoice") && can("payroll");
  const money = canReadTotals && canWidget("commercial");
  const show = {
    attendance: can("attendance"),
    money,
    short: canReadTotals && canWidget("duty_shortfall"),
    contracts: can("contracts") && canWidget("renewals"),
    overLimit: can("attendance") && canSwitch("attendance", "compliance"),
  };

  /* Sites, windows and the four register months — the registers' own hooks. */
  const unitsQ = useQuery({
    queryKey: CHARTER_UNITS_LITE_QK,
    queryFn: fetchCharterUnitsLite,
    enabled: on,
    staleTime: 10 * 60_000,
  });
  // The contract windows and the four months' saved sheet dates do not need the site list:
  // read them beside it, not after it.
  const listPending = on && unitsQ.data === undefined;
  useEffect(() => {
    if (!listPending) return;
    prefetchActiveContractWindows();
    for (const m of months) prefetchSavedPeriods(m.year, m.monthIdx);
  }, [listPending, months]);
  const scope = useOperationalUnitScope();
  const sites = useMemo(() => {
    const all = clientSites(unitsQ.data?.units ?? []);
    return scope.isScoped ? all.filter((u) => scope.unitIds.has(u.id)) : all;
  }, [unitsQ.data, scope.isScoped, scope.unitIds]);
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
    enabled: on && sites.length > 0,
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
  const r0 = useRegisterPeriods(idsByMonth[0], months[0].year, months[0].monthIdx, windows, on);
  const r1 = useRegisterPeriods(idsByMonth[1], months[1].year, months[1].monthIdx, windows, on);
  const r2 = useRegisterPeriods(idsByMonth[2], months[2].year, months[2].monthIdx, windows, on);
  const r3 = useRegisterPeriods(idsByMonth[3], months[3].year, months[3].monthIdx, windows, on);
  const registers = [r0, r1, r2, r3];
  const noSites = !!unitsQ.data && sites.length === 0;
  const monthReady = registers.map(
    (r, i) => noSites || (idsByMonth[i].length === 0 ? !!windowsQ.data : !!r.statusesQ.data),
  );
  const registerReady = monthReady.every(Boolean);
  const registerRead: Read = {
    error: unitsQ.error ?? windowsQ.error ?? registers.find((r) => r.error)?.error ?? null,
    data: registerReady || undefined,
    refetch: () => {
      void unitsQ.refetch();
      void windowsQ.refetch();
      registers.forEach((r) => void r.statusesQ.refetch());
    },
  };
  // Each month's own reads start as soon as that month is known; the lines wait for all four.
  const monthFacts = useMemo<(MonthFacts | null)[]>(
    () =>
      months.map((month, i) =>
        monthReady[i]
          ? {
              month,
              periods: registers[i].periods,
              statuses: registers[i].statusesQ.data ?? new Map(),
            }
          : null,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      monthReady.join(),
      months,
      r0.periods,
      r1.periods,
      r2.periods,
      r3.periods,
      r0.statusesQ.data,
      r1.statusesQ.data,
      r2.statusesQ.data,
      r3.statusesQ.data,
    ],
  );
  const facts = useMemo<MonthFacts[]>(
    () => (monthFacts.every((f) => f !== null) ? (monthFacts as MonthFacts[]) : []),
    [monthFacts],
  );
  const names = useMemo(() => new Map(sites.map((u) => [u.id, u.name || u.code])), [sites]);
  const siteName = useMemo(() => (id: string) => names.get(id) ?? "A client site", [names]);

  /* Late */
  const lateIds = useMemo(
    () => monthFacts.map((f) => (f ? lateSheetIds(f, today) : [])),
    [monthFacts, today],
  );
  const filledQs = useQueries({
    queries: months.map((m, i) => ({
      queryKey: ["attendance-filled-units", "brief", m.key, hash((lateIds[i] ?? []).join())],
      enabled: on && show.attendance && monthReady[i],
      staleTime: FRESH,
      queryFn: () =>
        fetchFilledUnits(
          (lateIds[i] ?? []).map((id) => {
            const p = monthFacts[i]!.periods.get(id)!;
            return { unit_id: id, start: p.start, end: p.end };
          }),
        ),
    })),
  });
  const attendance = state(registerRead, ...filledQs);
  const lateAttendance =
    attendance.loading || attendance.error
      ? []
      : lateAttendanceLines(
          facts,
          new Map(months.map((m, i) => [m.key, filledQs[i].data ?? new Set<string>()])),
          (id) => {
            const w = windowsQ.data?.get(id) ?? { windowStartDay: 1, windowEndDay: 31 };
            return { key: payrollWindowKey(w), label: payrollWindowLabel(w) };
          },
          today,
        );

  const pendingQ = usePendingOverview();
  const pending = useMemo(() => pendingQ.data ?? [], [pendingQ.data]);
  const tasksQ = useQuery({
    queryKey: ["morning-brief", "overdue-tasks"],
    enabled: on,
    staleTime: FRESH,
    queryFn: async () => {
      const before = new Date().toISOString();
      const tasks = await fetchAllPages<BriefTask>((a, b) =>
        db
          .from("tasks")
          .select("id, title, status, review_status, due_at, assignment_group_id, assignee_id")
          .lt("due_at", before)
          .not("status", "in", "(completed,cancelled)")
          .order("id")
          .range(a, b),
      );
      const ids = [...new Set(tasks.map((t) => t.assignee_id).filter((x): x is string => !!x))];
      const people = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 500) {
        const { data, error } = await db.rpc("task_people", { _ids: ids.slice(i, i + 500) });
        if (error) throw new Error(error.message);
        for (const p of (data ?? []) as { id: string; full_name: string }[])
          people.set(p.id, p.full_name);
      }
      return { tasks, people };
    },
  });
  const nameOf = (id: string) => tasksQ.data?.people.get(id);

  /* Who must act */
  const pendingKey = pending
    .map((i) => `${i.kind}:${i.id}`)
    .sort()
    .join();
  const peopleQ = useQuery({
    queryKey: ["morning-brief", "people", hash(pendingKey)],
    enabled: on && pendingQ.isSuccess,
    staleTime: FRESH,
    queryFn: async () => {
      const items = pending.filter((i) => ["approval", "interview", "rehire"].includes(i.kind));
      if (!items.length) return [];
      const { data, error } = await db.rpc("pending_item_people", {
        _kinds: items.map((i) => i.kind),
        _ids: items.map((i) => i.id),
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as PendingPerson[];
    },
  });

  /* Saved finance totals: every site this month (as the dashboard card), approved sites before it. */
  const financeQs = useQueries({
    queries: months.map((m, i) => {
      const f = monthFacts[i];
      const wanted = new Map(
        [...(f?.periods ?? [])].filter(
          ([id]) => i === 0 || f?.statuses.get(id)?.attendance === "approved",
        ),
      );
      return {
        queryKey: [
          "morning-brief",
          "finance",
          m.key,
          hash([...wanted].map(([id, p]) => `${id}${p.start}${p.end}`).join()),
        ],
        enabled: on && monthReady[i] && (i === 0 ? money || show.short : money),
        staleTime: 30_000,
        // Sites still being worked out arrive by themselves; blocked ones need a person, so they do not poll.
        refetchInterval: (q: { state: { data?: { calculating: number } } }) =>
          q.state.data?.calculating ? 60_000 : (false as const),
        queryFn: async () => {
          await supabaseSessionReady();
          const r = await readDashboardFinance(
            new Map([...wanted].map(([id, p]) => [id, { start: p.start, end: p.end }])),
            sites,
          );
          return {
            calculating: missingFigures(r.pnlRows as BriefFinanceRow[]).calculating,
            rows: new Map(r.pnlRows.map((x) => [x.unit_id, x as BriefFinanceRow])),
          };
        },
      };
    }),
  });
  const finance = useMemo(
    () =>
      new Map(
        months.map((m, i) => [
          m.key,
          financeQs[i].data?.rows ?? new Map<string, BriefFinanceRow>(),
        ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [months, ...financeQs.map((q) => q.data)],
  );
  const financeState = state(registerRead, ...financeQs);
  const thisMonthState = state(registerRead, financeQs[0]);

  const boardQ = useInvoicePaymentBoard(on && money);

  const rateHitsQ = useQuery({
    queryKey: ["morning-brief", "missing-rate-hits", months[0].key],
    enabled: on && money,
    staleTime: FRESH,
    queryFn: async () => {
      await supabaseSessionReady();
      const last = months[0],
        first = months[months.length - 1];
      return fetchAllPages<{
        unit_id: string;
        period_start: string;
        period_end: string;
      }>((a, b) =>
        db
          .from("finance_period_totals")
          .select("unit_id, period_start, period_end")
          .ilike("last_error", `%${MISSING_RATE_TEXT}%`)
          .gte("period_end", `${first.key}-01`)
          .lte("period_end", `${last.key}-${new Date(last.year, last.monthIdx + 1, 0).getDate()}`)
          .order("unit_id")
          .order("period_start")
          .range(a, b),
      );
    },
  });
  const rateQ = useQuery({
    queryKey: [
      "morning-brief",
      "missing-rate",
      months[0].key,
      hash(registers.map((r) => r.periodKey).join()),
      rateHitsQ.dataUpdatedAt,
    ],
    enabled: on && money && registerReady && !!rateHitsQ.data,
    staleTime: FRESH,
    queryFn: async () => {
      const hits = rateHitsQ.data ?? [];
      const perMonth = await Promise.all(
        facts.map(async (f) => {
          const ids = new Map(
            hits
              .filter((h) => {
                const p = f.periods.get(h.unit_id);
                return p?.start === h.period_start && p.end === h.period_end;
              })
              .map((h) => [h.unit_id, { start: h.period_start, end: h.period_end }]),
          );
          if (!ids.size) return [];
          return (await readSavedFinanceRows(ids))
            .filter((r) => !financeRowIsCurrent(r) && r.last_error?.includes(MISSING_RATE_TEXT))
            .map((r) => ({ unit_id: r.unit_id, month: f.month, reason: r.last_error! }));
        }),
      );
      return perMonth.flat();
    },
  });

  /* Early warnings */
  const team = useManagerFieldOfficerScope();
  const seesAllClients = isSuperAdmin || canSub("organizations", "unit_manager");
  const countScope = team.isScoped && !seesAllClients ? [...team.unitIds].sort() : null;
  const mastersQ = useQuery({
    queryKey: ["dashboard-counts-masters-v1", user?.phone, countScope],
    enabled: on && show.contracts && !team.isLoading,
    staleTime: 5 * 60_000,
    queryFn: () => fetchDashboardMasterCounts(countScope ? new Set(countScope) : undefined),
  });
  const figuresIn = !!registerRead.error || (registerReady && !financeQs[0].isFetching);
  const overQs = useQueries({
    queries: months.slice(0, 2).map((m) => ({
      queryKey: ["morning-brief", "over-limit", m.key, COMPLIANCE_DUTY_LIMIT],
      // The heaviest read of this page: after the figures above it, not beside them.
      enabled: on && show.overLimit && figuresIn,
      staleTime: 5 * 60_000,
      queryFn: () =>
        fetchAllPages<OverworkedPerson>((a, b) =>
          db
            .rpc("attendance_compliance_people", {
              _month: `${m.key}-01`,
              _window: "all",
              _min: COMPLIANCE_DUTY_LIMIT,
            })
            .range(a, b),
        ),
    })),
  });

  const board = boardQ.data;
  const tasks = tasksQ.data?.tasks ?? [];
  return {
    show,
    months,
    late: {
      attendance: {
        ...attendance,
        lines: lateAttendance,
        sheets: lateIds.reduce((n, ids) => n + ids.length, 0),
      },
      waiting: { ...state(pendingQ), lines: lateWaitingLines(pending) },
      documents: freshDocumentLines(pending),
      tasks: { ...state(tasksQ), lines: overdueTaskLines(tasks, nameOf) },
    },
    money: {
      notInvoiced: { ...financeState, ...notInvoiced(facts, finance) },
      unpaid: {
        ...state(boardQ),
        ages: unpaidByAge(board ? [...board.unpaid, ...board.part] : [], today),
        invoices: board ? board.unpaid.length + board.part.length : 0,
        due: board ? board.unpaidDue + board.partDue : 0,
      },
      missingRate: {
        ...state(registerRead, rateHitsQ, rateQ),
        lines: missingRateLines(rateQ.data ?? [], siteName),
      },
    },
    act: {
      ...state(pendingQ, peopleQ, tasksQ),
      people: peopleToAct(pending, peopleQ.data ?? [], tasks, nameOf),
      /** Pending rows the feed gives without a person (documents, travel claims): shown as a note. */
      shared: pending.filter((i) => i.kind === "documents" || i.kind === "travel"),
    },
    soon: {
      short: {
        ...thisMonthState,
        ...shortSiteLines([...(finance.get(months[0].key)?.values() ?? [])], siteName, today),
        ...missingFigures(finance.get(months[0].key)?.values() ?? []),
      },
      margin: {
        ...financeState,
        ...marginFalls(facts, finance, siteName),
        ...missingFigures([...finance.values()].flatMap((m) => [...m.values()])),
      },
      contracts: {
        ...state(mastersQ),
        lines: endingContractLines(mastersQ.data?.contractsExpiring ?? [], today),
        total: mastersQ.data?.contractsExpiring.length ?? 0,
      },
      overLimit: {
        ...state(...overQs),
        lines: overLimitLines(
          months.slice(0, 2).map((month, i) => ({ month, people: overQs[i].data ?? [] })),
          COMPLIANCE_DUTY_LIMIT,
        ),
      },
    },
  };
}
export type MorningBrief = ReturnType<typeof useMorningBrief>;
