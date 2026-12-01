import { useRegisterPeriods } from "@/lib/use-register-periods";
import { matchesAttendanceStatus, summarizeRegisterStatuses } from "@/lib/register-summary";
import { matchesSearch } from "@/lib/search-match";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Building2, ChevronDown, Download, MapPinned, Search } from "lucide-react";
import { MiniSegBar } from "@/components/charts/MiniViz";
import { CharterPagination } from "@/components/CharterPagination";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { downloadCsv } from "@/lib/csv-export";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  fetchWorkforceCoverage,
  useWorkforceCoverage,
  type UnitCoverage,
} from "@/components/WorkforceCoverage";
import { fetchAttendanceTotalsForPeriod } from "@/lib/attendance-fetch";
import { fetchShiftHoursMap, shiftHoursFor, DEFAULT_SHIFT_HOURS } from "@/lib/shift-hours";
import {
  fetchPeriodStatusesForUnitPeriods,
  PERIOD_STATUS_QK,
  useAttendanceMoneyRealtime,
  type PeriodStatus,
} from "@/lib/period-status";
import { AttendanceStatusBadge } from "@/components/PeriodStatusBadge";
import { payrollPeriodForMonth, type PayrollWindow } from "@/lib/payroll-period";
import { SCAN_JOBS_QK, fetchRunningScanJobs, formatRemaining } from "@/lib/attendance-scan-jobs";
import { filterCharterUnitsBySearch } from "@/lib/charter-units";

/** Sites (by id) that already have any attendance marked inside their window. */
async function fetchFilledUnits(periods: Array<{ unit_id: string; start: string; end: string }>) {
  const filled = new Set<string>();
  for (let i = 0; i < periods.length; i += 500) {
    const { data, error } = await supabase.rpc(
      "attendance_filled_units" as never,
      { p_periods: periods.slice(i, i + 500) } as never,
    );
    if (error) throw error;
    for (const row of (data ?? []) as Array<string | { attendance_filled_units: string }>) {
      filled.add(typeof row === "string" ? row : row.attendance_filled_units);
    }
  }
  return filled;
}

/** Poll fast only while a sheet read is running; otherwise once a minute. */
const SCAN_POLL_ACTIVE_MS = 5000;
const SCAN_POLL_IDLE_MS = 60_000;

// ---------------------------------------------------------------------------
// Attendance charter — the default attendance landing view.
// Reads exactly like the deployment charter (committed / actual / variance /
// coverage) but adds period-to-date attendance: projected man-hours from the
// contract vs actual man-hours worked (including overtime).
// ---------------------------------------------------------------------------

export type CharterUnit = {
  id: string;
  code: string;
  name: string;
  customer_name: string;
  contract_codes: string[];
  /** Deployed + scope-assigned people; available before guard names load (lite roster). */
  guard_count?: number;
  security_guards: { id: string; name: string }[];
};

/** Headcount shown as "actual" when coverage has no figure. */
function guardCount(u: CharterUnit): number {
  return u.guard_count ?? u.security_guards.length;
}

export type AttendanceStatusFilter = "all" | "open" | "in_progress" | "submitted" | "approved";

type CodeRow = {
  code: string;
  counts_as_present: boolean;
  is_paid: boolean;
  day_value: number | string | null;
};

type PersonStat = {
  id: string;
  name: string;
  shiftHours: number;
  presentDays: number;
  otDays: number;
  actualHours: number;
  projectedHours: number;
};

function fmtHours(n: number) {
  return `${Math.round(n).toLocaleString("en-IN")}h`;
}

function pct(actual: number, projected: number) {
  if (projected <= 0) return 0;
  return Math.round((actual / projected) * 100);
}

function toneFor(value: number) {
  if (value >= 100) return "emerald";
  if (value >= 85) return "amber";
  return "rose";
}

function CoverageChip({ value, suffix = "%" }: { value: number; suffix?: string }) {
  const tone = toneFor(value);
  return (
    <span
      className={cn(
        "inline-flex min-w-[52px] items-center justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        tone === "emerald" && "border-emerald-500/25 bg-emerald-500/10 text-emerald-600",
        tone === "amber" && "border-amber-500/25 bg-amber-500/10 text-amber-600",
        tone === "rose" && "border-destructive/25 bg-destructive/10 text-destructive",
      )}
    >
      {value}
      {suffix}
    </span>
  );
}

function VarianceChip({ committed, actual }: { committed: number; actual: number }) {
  const diff = actual - committed;
  return (
    <span
      className={cn(
        "inline-flex min-w-[44px] items-center justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        diff === 0 && "border-emerald-500/25 bg-emerald-500/10 text-emerald-600",
        diff < 0 && "border-destructive/25 bg-destructive/10 text-destructive",
        diff > 0 && "border-amber-500/25 bg-amber-500/10 text-amber-600",
      )}
    >
      {diff > 0 ? `+${diff}` : diff}
    </span>
  );
}

/** Circular period-to-date gauge used as the row's visual anchor. */
const PAGE_SIZE = 25;

export function AttendanceCharter({
  units,
  monthIdx,
  year,
  query,
  onQueryChange,
  organizationCount,
  filters,
  windowsByUnit,
  statusFilter = "all",
  onStatusFilterChange,
  extraTiles,
}: {
  units: CharterUnit[];
  monthIdx: number;
  year: number;
  query: string;
  onQueryChange: (v: string) => void;
  organizationCount?: number;
  filters?: ReactNode;
  windowsByUnit: Map<string, PayrollWindow>;
  statusFilter?: AttendanceStatusFilter;
  onStatusFilterChange?: (value: AttendanceStatusFilter) => void;
  /** Extra square tiles shown in the same row (e.g. Compliance). */
  extraTiles?: ReactNode;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Search first, then paginate, and only then load period-to-date attendance.
  // Every heavy read below is scoped to the 25 units actually on screen, so the
  // page never pulls thousands of units' entries in one shot.
  // Shared search rules (src/lib/search-match.ts); deferred so typing stays responsive.
  const deferredQuery = useDeferredValue(query);
  const matchedUnits = useMemo(() => {
    const list = filterCharterUnitsBySearch(units, deferredQuery);
    return list.sort((a, b) => (a.name || a.code).localeCompare(b.name || b.code));
  }, [units, deferredQuery]);

  const allUnitIds = useMemo(() => matchedUnits.map((u) => u.id), [matchedUnits]);
  const registerPeriods = useRegisterPeriods(allUnitIds, year, monthIdx, windowsByUnit);
  const allPeriodsByUnit = registerPeriods.periods;
  const allStatusQ = registerPeriods.statusesQ;
  // Sites whose contract does not cover this window have nothing to fill.
  const outsideContract = registerPeriods.outsideContract;
  // Which sites already have marks in their window — the same signal the row badge
  // uses for "In progress" vs "Not filled". Loaded only when a status filter needs it.
  const needsFilled = statusFilter === "in_progress" || statusFilter === "open";
  const filledPeriodKey = [...allPeriodsByUnit]
    .map(([id, p]) => `${id}:${p.start}:${p.end}`)
    .join("|");
  const filledQ = useQuery({
    queryKey: ["attendance-filled-units", filledPeriodKey],
    enabled: needsFilled && allPeriodsByUnit.size > 0,
    staleTime: 60_000,
    queryFn: () =>
      fetchFilledUnits(
        [...allPeriodsByUnit].map(([unit_id, p]) => ({ unit_id, start: p.start, end: p.end })),
      ),
  });
  const filledSet = filledQ.data;
  const filteredUnits = useMemo(
    () =>
      matchedUnits.filter(
        (unit) =>
          !outsideContract.has(unit.id) &&
          matchesAttendanceStatus(
            allStatusQ.data?.get(unit.id),
            statusFilter,
            filledSet ? filledSet.has(unit.id) : undefined,
          ),
      ),
    [allStatusQ.data, matchedUnits, statusFilter, outsideContract, filledSet],
  );
  const statusCounts = useMemo(
    () =>
      summarizeRegisterStatuses(
        allUnitIds.filter((id) => !outsideContract.has(id)),
        allStatusQ.data ?? new Map(),
      ).attendance,
    [allUnitIds, allStatusQ.data, outsideContract],
  );

  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(filteredUnits.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  useEffect(() => setPage(0), [deferredQuery, statusFilter, units.length, monthIdx, year]);
  const pageUnits = useMemo(
    () => filteredUnits.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [filteredUnits, safePage],
  );
  const unitIds = useMemo(() => pageUnits.map((u) => u.id), [pageUnits]);

  // Any attendance / OT edit anywhere refreshes this charter instantly.
  useAttendanceMoneyRealtime();

  const periodsByUnit = useMemo(() => {
    const out = new Map<string, ReturnType<typeof payrollPeriodForMonth>>();
    for (const unitId of unitIds) {
      const period = allPeriodsByUnit.get(unitId);
      if (period) out.set(unitId, period);
    }
    return out;
  }, [unitIds, allPeriodsByUnit]);
  const periodKey = useMemo(
    () => Array.from(periodsByUnit, ([unitId, p]) => `${unitId}:${p.start}:${p.end}`).join("|"),
    [periodsByUnit],
  );

  // "In progress" vs "Not filled" for the rows on screen: one cheap existence
  // check for the page instead of downloading every site's attendance rows.
  const pageFilledQ = useQuery({
    queryKey: ["attendance-filled-units", "page", periodKey],
    enabled: unitIds.length > 0 && registerPeriods.periodsReady && !filledSet,
    staleTime: 30_000,
    queryFn: () =>
      fetchFilledUnits(
        Array.from(periodsByUnit, ([unit_id, p]) => ({ unit_id, start: p.start, end: p.end })),
      ),
  });
  const pageFilled = filledSet ?? pageFilledQ.data;

  // Per-employee period-to-date figures are only shown inside an expanded row,
  // so attendance rows are fetched for expanded sites only — never for the list.
  const expandedIds = useMemo(() => unitIds.filter((id) => expanded[id]), [unitIds, expanded]);
  const expandedPeriodKey = useMemo(
    () =>
      expandedIds
        .map((id) => {
          const p = periodsByUnit.get(id);
          return p ? `${id}:${p.start}:${p.mtdEnd}` : "";
        })
        .join("|"),
    [expandedIds, periodsByUnit],
  );

  // Sheet reads that are still running in the background (dialog may be closed).
  const scanJobsQ = useQuery({
    queryKey: [SCAN_JOBS_QK, unitIds.join(",")],
    enabled: unitIds.length > 0,
    refetchInterval: (q) =>
      (q.state.data?.size ?? 0) > 0 ? SCAN_POLL_ACTIVE_MS : SCAN_POLL_IDLE_MS,
    queryFn: () => fetchRunningScanJobs(unitIds),
  });

  // Coverage for the visible page only (not every contract in the company).
  const coverageQ = useWorkforceCoverage(unitIds);
  const coverageByUnit = useMemo(() => {
    const m = new Map<string, UnitCoverage>();
    for (const c of coverageQ.data ?? []) m.set(c.unitId, c);
    return m;
  }, [coverageQ.data]);

  const codesQ = useQuery({
    queryKey: ["attendance-codes-charter"],
    queryFn: async () => {
      const { data } = await supabase
        .from("attendance_codes" as never)
        .select("code, counts_as_present, is_paid, day_value");
      return (data ?? []) as unknown as CodeRow[];
    },
  });

  const shiftQ = useQuery({
    queryKey: ["attendance-charter-shifts", unitIds.join(",")],
    enabled: unitIds.length > 0,
    queryFn: () => fetchShiftHoursMap(unitIds),
  });

  const entriesQ = useQuery({
    queryKey: ["attendance-charter-entries", expandedPeriodKey],
    // Wait for each site's saved sheet dates, or this loads twice (expected, then saved period).
    enabled: expandedIds.length > 0 && registerPeriods.periodsReady,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const groups = new Map<string, { start: string; end: string; unitIds: string[] }>();
      for (const unitId of expandedIds) {
        const period = periodsByUnit.get(unitId);
        if (!period) continue;
        const key = `${period.start}|${period.mtdEnd}`;
        const group = groups.get(key) ?? { start: period.start, end: period.mtdEnd, unitIds: [] };
        group.unitIds.push(unitId);
        groups.set(key, group);
      }
      const pages = await Promise.all(
        Array.from(groups.values()).map((group) =>
          fetchAttendanceTotalsForPeriod({
            unitIds: group.unitIds,
            start: group.start,
            end: group.end,
          }),
        ),
      );
      return pages.flat();
    },
  });

  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of units) for (const g of u.security_guards) m.set(g.id, g.name);
    return m;
  }, [units]);

  const codeMap = useMemo(() => {
    const m = new Map<string, CodeRow>();
    for (const c of codesQ.data ?? []) m.set(c.code, c);
    return m;
  }, [codesQ.data]);

  const statsByUnit = useMemo(() => {
    const out = new Map<string, Map<string, PersonStat>>();
    for (const e of entriesQ.data ?? []) {
      const unitId = e.unit_id ?? "";
      if (!unitId) continue;
      if (!out.has(unitId)) out.set(unitId, new Map());
      const bucket = out.get(unitId)!;
      const shift =
        shiftHoursFor(shiftQ.data, unitId, e.designation_id, e.candidate_id) || DEFAULT_SHIFT_HOURS;
      let person = bucket.get(e.candidate_id);
      if (!person) {
        person = {
          id: e.candidate_id,
          name: nameById.get(e.candidate_id) ?? "—",
          shiftHours: shift,
          presentDays: 0,
          otDays: 0,
          actualHours: 0,
          projectedHours: (periodsByUnit.get(unitId)?.elapsedDays ?? 0) * shift,
        };
        bucket.set(e.candidate_id, person);
      }
      const code = codeMap.get(e.code);
      const raw = code?.day_value;
      const dayValue = raw == null || Number.isNaN(Number(raw)) ? 1 : Math.max(0, Number(raw));
      const counted =
        (code ? (code.counts_as_present || code.is_paid ? dayValue : 0) : 0) *
        ((e as { days?: number }).days ?? 1);
      const ot = Number(e.ot_hours) || 0;
      person.presentDays += counted;
      person.otDays += ot;
      person.actualHours += counted * shift + ot * shift;
    }
    return out;
  }, [entriesQ.data, shiftQ.data, codeMap, nameById, periodsByUnit]);

  const rows = useMemo(() => {
    return pageUnits.map((u) => {
      const cov = coverageByUnit.get(u.id);
      const committed = cov?.committed ?? 0;
      const actual = cov?.actual ?? guardCount(u);
      const period = periodsByUnit.get(u.id) ?? payrollPeriodForMonth(year, monthIdx);
      const unitShift = shiftHoursFor(shiftQ.data, u.id, null) || DEFAULT_SHIFT_HOURS;
      const people = Array.from(statsByUnit.get(u.id)?.values() ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      // Projected man-hours come from the contract: committed heads × elapsed days × shift.
      const headsForProjection = committed > 0 ? committed : actual;
      const projectedHours = headsForProjection * period.elapsedDays * unitShift;
      const actualHours = people.reduce((s, p) => s + p.actualHours, 0);
      const otHours = people.reduce((s, p) => s + p.otDays * p.shiftHours, 0);
      const status: PeriodStatus = allStatusQ.data?.get(u.id) ?? {
        unitId: u.id,
        attendance: "none",
        handedOff: false,
        payroll: "open",
        invoice: "open",
        runId: null,
      };
      return {
        unit: u,
        contractCode: cov?.contractCode ?? u.contract_codes[0] ?? "—",
        lines: cov?.lines ?? [],
        committed,
        actual,
        unitShift,
        people,
        projectedHours,
        actualHours,
        otHours,
        period,
        status,
        mtdPct: pct(actualHours, projectedHours),
      };
    });
  }, [
    pageUnits,
    coverageByUnit,
    statsByUnit,
    shiftQ.data,
    allStatusQ.data,
    periodsByUnit,
    year,
    monthIdx,
  ]);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportSel, setExportSel] = useState<Set<string>>(new Set());
  const [exportSearch, setExportSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const openExportPicker = () => {
    setExportSel(new Set(filteredUnits.map((u) => u.id)));
    setExportSearch("");
    setExportOpen(true);
  };
  const exportList = useMemo(() => {
    const t = exportSearch.trim().toLowerCase();
    if (!t) return filteredUnits;
    return filteredUnits.filter((u) => matchesSearch(t, [u.code, u.name, u.customer_name]));
  }, [filteredUnits, exportSearch]);
  const allChecked = exportList.length > 0 && exportList.every((u) => exportSel.has(u.id));

  const exportCsv = async () => {
    const chosen = filteredUnits.filter((u) => exportSel.has(u.id));
    if (!chosen.length) return;
    setExporting(true);
    try {
      const ids = chosen.map((u) => u.id);
      const periods = new Map<string, ReturnType<typeof payrollPeriodForMonth>>();
      for (const id of ids)
        periods.set(id, payrollPeriodForMonth(year, monthIdx, windowsByUnit.get(id)));
      const groups = new Map<string, { start: string; end: string; unitIds: string[] }>();
      for (const [id, p] of periods) {
        const k = `${p.start}|${p.mtdEnd}`;
        const g = groups.get(k) ?? { start: p.start, end: p.mtdEnd, unitIds: [] };
        g.unitIds.push(id);
        groups.set(k, g);
      }
      const [shifts, entryPages, exportCoverage] = await Promise.all([
        fetchShiftHoursMap(ids),
        Promise.all(
          Array.from(groups.values()).map((g) =>
            fetchAttendanceTotalsForPeriod({ unitIds: g.unitIds, start: g.start, end: g.end }),
          ),
        ),
        fetchWorkforceCoverage(ids),
      ]);
      const exportCoverageByUnit = new Map(exportCoverage.map((c) => [c.unitId, c]));
      const agg = new Map<string, { actual: number; ot: number; people: Set<string> }>();
      for (const e of entryPages.flat()) {
        const uid = e.unit_id ?? "";
        if (!uid) continue;
        const a = agg.get(uid) ?? { actual: 0, ot: 0, people: new Set<string>() };
        const shift =
          shiftHoursFor(shifts, uid, e.designation_id, e.candidate_id) || DEFAULT_SHIFT_HOURS;
        const code = codeMap.get(e.code);
        const raw = code?.day_value;
        const dv = raw == null || Number.isNaN(Number(raw)) ? 1 : Math.max(0, Number(raw));
        const counted =
          (code ? (code.counts_as_present || code.is_paid ? dv : 0) : 0) *
          ((e as { days?: number }).days ?? 1);
        const ot = Number(e.ot_hours) || 0;
        a.actual += counted * shift + ot * shift;
        a.ot += ot * shift;
        a.people.add(e.candidate_id);
        agg.set(uid, a);
      }
      downloadCsv(
        "attendance-charter",
        chosen.map((u) => {
          const cov = exportCoverageByUnit.get(u.id);
          const committed = cov?.committed ?? 0;
          const actual = cov?.actual ?? guardCount(u);
          const p = periods.get(u.id)!;
          const unitShift = shiftHoursFor(shifts, u.id, null) || DEFAULT_SHIFT_HOURS;
          const projected = (committed > 0 ? committed : actual) * p.elapsedDays * unitShift;
          const a = agg.get(u.id);
          return {
            Contract: cov?.contractCode ?? u.contract_codes[0] ?? "—",
            Organisation: u.customer_name,
            "Client ID": u.code,
            Unit: u.name || u.code,
            Period: `${p.start} to ${p.end}`,
            "Attendance status": allStatusQ.data?.get(u.id)?.attendance ?? "none",
            "Shift hours": unitShift,
            Committed: committed,
            Actual: actual,
            Variance: actual - committed,
            "Staff marked": a?.people.size ?? 0,
            "Projected man-hours (period to date)": Math.round(projected),
            "Actual man-hours (period to date)": Math.round(a?.actual ?? 0),
            "Extra duty hours (period to date)": Math.round(a?.ot ?? 0),
            "Period-to-date attendance %": pct(a?.actual ?? 0, projected),
          };
        }),
      );
      setExportOpen(false);
    } finally {
      setExporting(false);
    }
  };

  // The list paints as soon as sheet statuses are known; shift, coverage and the
  // per-employee breakdown fill in as their (page-scoped) reads land.
  const loading = registerPeriods.isLoading;
  const shiftReady = shiftQ.data !== undefined;
  const coverageReady = coverageQ.data !== undefined;

  // Attendance sheets for the selected payroll period, across every matching
  // site (not just the current page), so the tile matches the real charter.
  const sheets = useMemo(() => {
    return { total: matchedUnits.length - outsideContract.size, ...statusCounts };
  }, [matchedUnits.length, outsideContract.size, statusCounts]);

  if (registerPeriods.error)
    return (
      <div className="py-6 text-sm text-destructive">
        Attendance statuses could not load. Please try again.
      </div>
    );

  const total = sheets.total;
  const inWork = Math.max(0, total - sheets.approved - sheets.submitted - sheets.open);
  const statusTabs: Array<{ value: AttendanceStatusFilter; label: string; count?: number }> = [
    { value: "all", label: "All", count: total },
    { value: "in_progress", label: "In progress" },
    { value: "submitted", label: "Submitted", count: sheets.submitted },
    { value: "approved", label: "Approved", count: sheets.approved },
    { value: "open", label: "Not filled" },
  ];
  const countsLoading = allStatusQ.isLoading;
  const fmt = (n: number) => n.toLocaleString("en-IN");

  return (
    <div className="space-y-4">
      {/* Overview bento (dashboard design language) */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="flex min-h-[220px] flex-col rounded-[22px] bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-normal text-foreground">Sheet status</h2>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                Sites in this payroll window
              </p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
            <div className="display-num text-[42px] text-foreground">
              {countsLoading ? "—" : fmt(total)}{" "}
              <span className="text-base font-normal tracking-normal text-muted-foreground">
                sites
              </span>
            </div>
            <div className="text-right text-[13px] text-muted-foreground">
              {total > 0 && !countsLoading && (
                <>
                  <span className="display-num text-[22px] text-foreground">
                    {Math.round((sheets.approved / total) * 100)}%
                  </span>{" "}
                  approved
                </>
              )}
            </div>
          </div>
          <MiniSegBar
            className="mt-auto h-3"
            parts={[
              { value: sheets.approved, tone: "green", label: "Approved" },
              { value: sheets.submitted, tone: "navy", label: "Submitted" },
              { value: inWork, tone: "blue", label: "Other" },
              { value: sheets.open, tone: "red", label: "Open" },
            ]}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            {(
              [
                ["approved", "Approved", sheets.approved, "bg-success"],
                ["submitted", "Submitted", sheets.submitted, "bg-accent-secondary"],
                ["open", "Open", sheets.open, "bg-destructive"],
              ] as Array<[AttendanceStatusFilter, string, number, string]>
            ).map(([value, label, n, dot]) => (
              <button
                key={value}
                type="button"
                onClick={() => onStatusFilterChange?.(value)}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] ring-1 ring-border transition hover:bg-secondary",
                  statusFilter === value && "bg-secondary",
                )}
              >
                <span className={cn("h-2.5 w-2.5 rounded-full", dot)} />
                <span className="tabular-nums font-medium text-foreground">
                  {countsLoading ? "…" : fmt(n)}
                </span>
                <span className="text-muted-foreground">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 lg:col-span-5 lg:grid-rows-[minmax(0,1fr)_auto]">
          <div className="glass-ink relative flex min-h-[150px] flex-col justify-between overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-10 -top-12 h-48 w-48 rounded-full bg-gradient-to-br from-white/25 via-white/5 to-transparent blur-[2px]" />
            <div className="relative flex items-start justify-between gap-3">
              <div className="text-[20px] leading-tight">
                <span className="font-normal text-white/75">Sheets still </span>
                <span className="font-medium">open</span>
              </div>
              <span className="display-num text-[38px] text-white">
                {countsLoading ? "—" : fmt(sheets.open)}
              </span>
            </div>
            <div className="relative mt-4 flex items-center justify-between gap-3">
              <span className="text-sm text-white/70">
                {countsLoading ? "Loading…" : `${fmt(sheets.submitted)} waiting for approval`}
              </span>
              <button
                type="button"
                onClick={() => onStatusFilterChange?.("open")}
                className="inline-flex items-center gap-2 rounded-full bg-accent py-1.5 pl-4 pr-1.5 text-sm text-white"
              >
                Show open
                <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20">
                  <ArrowUpRight className="h-4 w-4" />
                </span>
              </button>
            </div>
          </div>
          <div className={cn("grid gap-4", extraTiles ? "grid-cols-2" : "grid-cols-1")}>
            <div className="flex min-h-[150px] flex-col rounded-[22px] bg-card p-5">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border">
                  <Building2 className="h-4 w-4" />
                </span>
                <span className="text-sm leading-tight text-muted-foreground">
                  Organizations
                  <br />
                  on this charter
                </span>
              </div>
              <div className="display-num mt-auto text-[30px] text-foreground">
                {fmt(organizationCount ?? new Set(units.map((u) => u.customer_name)).size)}
              </div>
              <div className="mt-1 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <MapPinned className="h-3.5 w-3.5" /> {fmt(units.length)} sites
              </div>
            </div>
            {extraTiles}
          </div>
        </div>
      </div>

      {/* Site list */}
      <div className="rounded-[22px] bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <h2 className="text-lg font-normal text-foreground">Sites</h2>
            <span className="text-[13px] tabular-nums text-muted-foreground">
              {loading ? "" : `${fmt(filteredUnits.length)} shown`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative w-full min-w-0 sm:w-72">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="Search site, client or guard…"
                className="h-10 rounded-full pl-10"
              />
            </div>
            <Button
              variant="outline"
              className="h-10 shrink-0 rounded-full"
              onClick={openExportPicker}
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">Export</span>
            </Button>
          </div>
        </div>

        {onStatusFilterChange && (
          <div
            className="scrollbar-hide -mx-1 mt-4 flex gap-1.5 overflow-x-auto px-1"
            role="tablist"
            aria-label="Attendance status"
          >
            {statusTabs.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={statusFilter === t.value}
                onClick={() => onStatusFilterChange(t.value)}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors",
                  statusFilter === t.value
                    ? "bg-accent text-white"
                    : "bg-secondary text-foreground hover:bg-secondary/70",
                )}
              >
                {t.label}
                {t.count != null && !countsLoading && (
                  <span
                    className={cn(
                      "tabular-nums",
                      statusFilter === t.value ? "text-white/80" : "text-muted-foreground",
                    )}
                  >
                    {fmt(t.count)}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {filters && <div className="mt-4">{filters}</div>}

        <div className="mt-5">
          <div className="hidden grid-cols-[minmax(0,1fr)_110px_64px_120px_170px_40px] items-center gap-4 border-b border-border px-3 pb-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:grid">
            <span>Site</span>
            <span>Contract</span>
            <span className="text-center">Shift</span>
            <span>Deployed</span>
            <span className="text-center">Status</span>
            <span />
          </div>

          {loading ? (
            <div className="divide-y divide-border" aria-busy="true" aria-label="Loading sites">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-4 sm:grid-cols-[minmax(0,1fr)_110px_64px_120px_170px_40px]"
                >
                  <div className="space-y-2">
                    <div className="h-3.5 w-3/5 animate-pulse rounded-full bg-secondary" />
                    <div className="h-3 w-2/5 animate-pulse rounded-full bg-secondary/70" />
                  </div>
                  <div className="hidden h-3.5 w-20 animate-pulse rounded-full bg-secondary sm:block" />
                  <div className="mx-auto hidden h-6 w-10 animate-pulse rounded-full bg-secondary sm:block" />
                  <div className="hidden h-3.5 w-16 animate-pulse rounded-full bg-secondary sm:block" />
                  <div className="mx-auto h-6 w-28 animate-pulse rounded-full bg-secondary" />
                  <div className="hidden sm:block" />
                </div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="py-14 text-center text-sm text-muted-foreground">
              No sites match these filters.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {rows.map((r) => {
                const isOpen = !!expanded[r.unit.id];
                const scan = scanJobsQ.data?.get(r.unit.id);
                const filled = pageFilled ? pageFilled.has(r.unit.id) : undefined;
                const deployPct =
                  r.committed > 0 ? Math.min(100, Math.round((r.actual / r.committed) * 100)) : 0;
                const peopleLoading = isOpen && entriesQ.isFetching && r.people.length === 0;
                return (
                  <div key={r.unit.id} className={cn("group", isOpen && "bg-secondary/40")}>
                    <div className="flex items-stretch rounded-2xl transition-colors hover:bg-secondary/50">
                      <Link
                        to="/admin/attendance/$unitId"
                        params={{ unitId: r.unit.id }}
                        search={{ month: monthIdx, year, start: r.period.start, end: r.period.end }}
                        preload="intent"
                        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-3.5 sm:grid-cols-[minmax(0,1fr)_110px_64px_120px_170px]"
                      >
                        <div className="min-w-0">
                          <span className="block truncate text-[15px] font-medium text-foreground">
                            {r.unit.name || r.unit.code}
                          </span>
                          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                            {r.unit.code}
                            {r.unit.customer_name ? ` · ${r.unit.customer_name}` : ""}
                            <span className="sm:hidden">
                              {" · "}
                              {r.contractCode} · {shiftReady ? `${r.unitShift}h` : "—"} · {r.actual}
                              /{coverageReady ? r.committed : "…"}
                            </span>
                          </span>
                          {scan && (
                            <div className="mt-1.5 flex items-center gap-2">
                              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                                Reading {Math.round(Number(scan.progress) || 0)}% ·{" "}
                                {formatRemaining(scan.eta_seconds)}
                              </span>
                              <div className="h-1 w-full max-w-[200px] overflow-hidden rounded-full bg-secondary">
                                <div
                                  className="h-full rounded-full bg-accent transition-[width] duration-700"
                                  style={{
                                    width: `${Math.max(2, Math.min(100, Number(scan.progress) || 0))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                        <span className="hidden truncate text-[13px] tabular-nums text-foreground sm:block">
                          {r.contractCode || "—"}
                        </span>
                        <span className="hidden justify-center sm:flex">
                          <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                            {shiftReady ? `${r.unitShift}h` : "—"}
                          </span>
                        </span>
                        <div className="hidden sm:block">
                          <div className="text-[13px] tabular-nums">
                            <span className="font-medium text-foreground">{r.actual}</span>
                            <span className="text-muted-foreground">
                              /{coverageReady ? r.committed : "…"}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                            {coverageReady && r.committed > 0 && (
                              <div
                                className={cn(
                                  "stripes h-full rounded-full",
                                  r.actual >= r.committed
                                    ? "bg-success"
                                    : deployPct >= 85
                                      ? "bg-warning"
                                      : "bg-destructive",
                                )}
                                style={{ width: `${Math.max(4, deployPct)}%` }}
                              />
                            )}
                          </div>
                        </div>
                        <span className="flex justify-end sm:justify-center">
                          <AttendanceStatusBadge status={r.status.attendance} filled={filled} />
                        </span>
                      </Link>
                      <button
                        type="button"
                        aria-label={isOpen ? "Hide breakdown" : "Show breakdown"}
                        aria-expanded={isOpen}
                        onClick={() => setExpanded((p) => ({ ...p, [r.unit.id]: !p[r.unit.id] }))}
                        className="my-auto mr-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition hover:bg-card hover:text-foreground"
                      >
                        <ChevronDown
                          className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")}
                        />
                      </button>
                    </div>

                    {isOpen && (
                      <div className="space-y-4 px-3 pb-4 pt-1">
                        {r.lines.length > 0 && (
                          <div>
                            <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                              Role-wise commitment
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {r.lines.map((l) => (
                                <div
                                  key={l.role}
                                  className="flex items-center justify-between gap-2 rounded-2xl bg-card px-3.5 py-2.5"
                                >
                                  <span className="truncate text-[13px] text-foreground">
                                    {l.role}
                                  </span>
                                  <span className="flex items-center gap-2 text-[13px] tabular-nums">
                                    <span className="font-medium">
                                      {l.actual}
                                      <span className="text-muted-foreground">/{l.committed}</span>
                                    </span>
                                    <VarianceChip committed={l.committed} actual={l.actual} />
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        <div>
                          <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Period-to-date per employee
                          </div>
                          {peopleLoading ? (
                            <div className="space-y-2 rounded-2xl bg-card p-4">
                              {Array.from({ length: 3 }).map((_, i) => (
                                <div
                                  key={i}
                                  className="h-3.5 animate-pulse rounded-full bg-secondary"
                                  style={{ width: `${70 - i * 15}%` }}
                                />
                              ))}
                            </div>
                          ) : r.people.length === 0 ? (
                            <p className="rounded-2xl bg-card px-3 py-5 text-center text-[13px] text-muted-foreground">
                              No attendance marked for this site yet this period.
                            </p>
                          ) : (
                            <div className="overflow-x-auto rounded-2xl bg-card">
                              <table className="w-full text-[13px]">
                                <thead>
                                  <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                                    <th className="sticky left-0 z-10 bg-card px-3.5 py-2.5 text-left font-medium">
                                      Employee
                                    </th>
                                    <th className="px-2 py-2.5 text-right font-medium">Shift</th>
                                    <th className="px-2 py-2.5 text-right font-medium">Days</th>
                                    <th className="px-2 py-2.5 text-right font-medium">ED hrs</th>
                                    <th className="px-2 py-2.5 text-right font-medium">Actual</th>
                                    <th className="px-2 py-2.5 text-right font-medium">
                                      Projected
                                    </th>
                                    <th className="px-3.5 py-2.5 text-right font-medium">Period</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {r.people.map((p) => (
                                    <tr key={p.id} className="border-t border-border">
                                      <td className="sticky left-0 z-10 bg-card px-3.5 py-2 font-medium">
                                        {p.name}
                                      </td>
                                      <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">
                                        {p.shiftHours}h
                                      </td>
                                      <td className="px-2 py-2 text-right tabular-nums">
                                        {p.presentDays}
                                      </td>
                                      <td className="px-2 py-2 text-right tabular-nums">
                                        {Math.round(p.otDays * p.shiftHours)}
                                      </td>
                                      <td className="px-2 py-2 text-right tabular-nums">
                                        {fmtHours(p.actualHours)}
                                      </td>
                                      <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">
                                        {fmtHours(p.projectedHours)}
                                      </td>
                                      <td className="px-3.5 py-2 text-right">
                                        <CoverageChip
                                          value={pct(p.actualHours, p.projectedHours)}
                                        />
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4">
          <CharterPagination
            page={safePage}
            pageCount={pageCount}
            total={filteredUnits.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      </div>

      <Dialog open={exportOpen} onOpenChange={(o) => !exporting && setExportOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Export attendance</DialogTitle>
            <DialogDescription>
              Pick the sites to include. All selected sites go into one file.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={exportSearch}
            onChange={(e) => setExportSearch(e.target.value)}
            placeholder="Search sites…"
            className="h-9"
          />
          <label className="flex items-center gap-2 border-b border-border pb-2 text-sm font-medium">
            <Checkbox
              checked={allChecked}
              onCheckedChange={(v) => {
                const next = new Set(exportSel);
                for (const u of exportList) {
                  if (v) next.add(u.id);
                  else next.delete(u.id);
                }
                setExportSel(next);
              }}
            />
            Select all ({exportList.length})
            <span className="ml-auto text-xs text-muted-foreground">{exportSel.size} selected</span>
          </label>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {exportList.map((u) => (
              <label
                key={u.id}
                className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted"
              >
                <Checkbox
                  checked={exportSel.has(u.id)}
                  onCheckedChange={(v) => {
                    const next = new Set(exportSel);
                    if (v) next.add(u.id);
                    else next.delete(u.id);
                    setExportSel(next);
                  }}
                />
                <span className="truncate">
                  {u.code} · {u.name}
                </span>
                <span className="ml-auto truncate text-xs text-muted-foreground">
                  {u.customer_name}
                </span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExportOpen(false)} disabled={exporting}>
              Cancel
            </Button>
            <Button onClick={exportCsv} disabled={exporting || exportSel.size === 0}>
              {exporting ? "Preparing…" : `Export ${exportSel.size}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
