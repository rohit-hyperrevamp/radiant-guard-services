import { useRegisterPeriods } from "@/lib/use-register-periods";
import { matchesAttendanceStatus, summarizeRegisterStatuses } from "@/lib/register-summary";
import { matchesSearch } from "@/lib/search-match";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Building2, ChevronDown, ClipboardList, Download, MapPinned, Search } from "lucide-react";
import { CharterTile, CharterTileGrid } from "@/components/CharterTiles";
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
  const filledPeriodKey = [...allPeriodsByUnit].map(([id, p]) => `${id}:${p.start}:${p.end}`).join("|");
  const filledQ = useQuery({
    queryKey: ["attendance-filled-units", filledPeriodKey],
    enabled: needsFilled && allPeriodsByUnit.size > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const periods = [...allPeriodsByUnit].map(([unit_id, p]) => ({ unit_id, start: p.start, end: p.end }));
      const filled = new Set<string>();
      for (let i = 0; i < periods.length; i += 500) {
        const { data, error } = await supabase.rpc("attendance_filled_units" as never, { p_periods: periods.slice(i, i + 500) } as never);
        if (error) throw error;
        for (const row of (data ?? []) as Array<string | { attendance_filled_units: string }>) {
          filled.add(typeof row === "string" ? row : row.attendance_filled_units);
        }
      }
      return filled;
    },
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

  // Sheet reads that are still running in the background (dialog may be closed).
  const scanJobsQ = useQuery({
    queryKey: [SCAN_JOBS_QK, unitIds.join(",")],
    enabled: unitIds.length > 0,
    refetchInterval: (q) =>
      (q.state.data?.size ?? 0) > 0 ? SCAN_POLL_ACTIVE_MS : SCAN_POLL_IDLE_MS,
    queryFn: () => fetchRunningScanJobs(unitIds),
  });

  // Coverage for the visible page only (not every contract in the company).
  const { data: coverage = [] } = useWorkforceCoverage(unitIds);
  const coverageByUnit = useMemo(() => {
    const m = new Map<string, UnitCoverage>();
    for (const c of coverage) m.set(c.unitId, c);
    return m;
  }, [coverage]);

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
    queryKey: ["attendance-charter-entries", periodKey],
    // Wait for each site's saved sheet dates, or this loads twice (expected, then saved period).
    enabled: unitIds.length > 0 && registerPeriods.periodsReady,
    staleTime: 0,
    queryFn: async () => {
      const groups = new Map<string, { start: string; end: string; unitIds: string[] }>();
      for (const [unitId, period] of periodsByUnit) {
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

  const loading = registerPeriods.isLoading || entriesQ.isLoading || shiftQ.isLoading;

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

  return (
    <div className="space-y-3 sm:space-y-4">
      <CharterTileGrid>
        <CharterTile
          label="Organizations"
          sub="clients on this charter"
          countTo={organizationCount ?? new Set(units.map((u) => u.customer_name)).size}
          icon={Building2}
          accent="violet"
        />
        <CharterTile
          label="Clients"
          sub="sites being marked"
          countTo={units.length}
          icon={MapPinned}
          accent="cyan"
        />
        <CharterTile
          label="Attendance"
          sub="sites in this payroll window"
          countTo={sheets.total}
          icon={ClipboardList}
          accent="lime"
          segments={[
            { label: "Open", value: sheets.open, tone: "open" },
            { label: "Submitted", value: sheets.submitted, tone: "ready" },
            { label: "Approved", value: sheets.approved, tone: "done" },
          ]}
        />
        {extraTiles}
      </CharterTileGrid>

      {filters}

      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:flex-wrap">
        <div className="relative min-w-0 sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search…"
            className="h-9 rounded-xl pl-9"
          />
        </div>
        {onStatusFilterChange && (
          <Select
            value={statusFilter}
            onValueChange={(value) => onStatusFilterChange(value as AttendanceStatusFilter)}
          >
            <SelectTrigger
              className="h-9 w-[142px] rounded-lg sm:w-52 sm:rounded-xl"
              aria-label="Attendance status"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All attendance</SelectItem>
              <SelectItem value="in_progress">In progress</SelectItem>
              <SelectItem value="submitted">Submitted</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="open">Open (not filled)</SelectItem>
            </SelectContent>
          </Select>
        )}
        {onStatusFilterChange && (
          <div className="col-span-2 flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onStatusFilterChange("approved")}
              className="rounded-full border border-border px-2.5 py-1 hover:bg-muted"
            >
              <span className="font-semibold text-emerald-600">
                {allStatusQ.isLoading ? "…" : statusCounts.approved}
              </span>{" "}
              approved
            </button>
            <button
              type="button"
              onClick={() => onStatusFilterChange("submitted")}
              className="rounded-full border border-border px-2.5 py-1 hover:bg-muted"
            >
              <span className="font-semibold text-sky-600">
                {allStatusQ.isLoading ? "…" : statusCounts.submitted}
              </span>{" "}
              submitted
            </button>
            <button
              type="button"
              onClick={() => onStatusFilterChange("open")}
              className="rounded-full border border-border px-2.5 py-1 hover:bg-muted"
            >
              <span className="font-semibold text-destructive">
                {allStatusQ.isLoading ? "…" : statusCounts.open}
              </span>{" "}
              open
            </button>
          </div>
        )}
        <div className="hidden flex-1 sm:block" />
        <Button
          variant="outline"
          className="col-span-2 h-9 w-fit rounded-lg sm:rounded-xl"
          onClick={openExportPicker}
        >
          <Download className="mr-1.5 h-4 w-4" /> Export
        </Button>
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
                for (const u of exportList) v ? next.add(u.id) : next.delete(u.id);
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
                    v ? next.add(u.id) : next.delete(u.id);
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

      {loading ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          Loading period-to-date attendance…
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No units match this search.
        </div>
      ) : (
        <div className="space-y-2">
          <div className="hidden items-center gap-5 px-4 pb-1 pr-[3.75rem] text-[10px] font-semibold uppercase tracking-wide text-muted-foreground sm:flex">
            <span className="min-w-0 flex-1">Site</span>
            <span className="w-24 shrink-0 text-center">Contract ID</span>
            <span className="w-16 shrink-0 text-center">Shift</span>
            <span className="w-16 shrink-0 text-right">Deployed</span>
            <span className="w-[150px] shrink-0 text-center">Status</span>
          </div>
          {rows.map((r) => {
            const isOpen = !!expanded[r.unit.id];
            const scan = scanJobsQ.data?.get(r.unit.id);
            return (
              <div
                key={r.unit.id}
                className={cn(
                  "group overflow-hidden rounded-2xl border border-border/70 bg-card transition-all",
                  "hover:border-primary/40 hover:shadow-[0_8px_24px_-16px_rgba(0,0,0,0.45)]",
                  isOpen && "border-primary/40",
                )}
              >
                <div className="flex items-stretch">
                  {/* Whole row opens the muster roll. */}
                  <Link
                    to="/admin/attendance/$unitId"
                    params={{ unitId: r.unit.id }}
                    search={{ month: monthIdx, year, start: r.period.start, end: r.period.end }}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2.5 sm:gap-3 sm:px-4 sm:py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold group-hover:text-primary">
                        {r.unit.name || r.unit.code}
                      </span>
                      {scan && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                            Reading {Math.round(Number(scan.progress) || 0)}% ·{" "}
                            {formatRemaining(scan.eta_seconds)}
                          </span>
                          <div className="h-1 w-full max-w-[220px] overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary transition-[width] duration-700"
                              style={{
                                width: `${Math.max(2, Math.min(100, Number(scan.progress) || 0))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                      <div className="mt-1 flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground sm:hidden">
                        <span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                          {r.unitShift}h shift
                        </span>
                        <span>
                          {r.actual}/{r.committed} deployed
                        </span>
                      </div>
                    </div>

                    <div className="hidden shrink-0 items-center gap-5 pr-1 text-sm tabular-nums sm:flex">
                      <div className="w-24 shrink-0 truncate text-center font-semibold">
                        {r.contractCode || "—"}
                      </div>
                      <span className="flex w-16 shrink-0 justify-center">
                        <span className="rounded-full border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                          {r.unitShift}h
                        </span>
                      </span>
                      <div className="w-16 shrink-0 text-right font-semibold">
                        {r.actual}
                        <span className="text-muted-foreground">/{r.committed}</span>
                      </div>
                      <div className="flex w-[150px] shrink-0 justify-center">
                        <AttendanceStatusBadge
                          status={r.status.attendance}
                          filled={loading ? undefined : r.people.length > 0}
                        />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center pr-1 sm:hidden">
                      <AttendanceStatusBadge
                        status={r.status.attendance}
                        filled={loading ? undefined : r.people.length > 0}
                      />
                    </div>
                  </Link>

                  <button
                    type="button"
                    aria-label={isOpen ? "Hide breakdown" : "Show breakdown"}
                    onClick={() => setExpanded((p) => ({ ...p, [r.unit.id]: !p[r.unit.id] }))}
                    className="flex w-11 shrink-0 items-center justify-center border-l border-border/60 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <ChevronDown
                      className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")}
                    />
                  </button>
                </div>

                {isOpen && (
                  <div className="space-y-3 border-t border-border/60 bg-muted/25 px-2.5 py-2.5 sm:space-y-4 sm:px-4 sm:py-3">
                    {r.lines.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          Role-wise commitment
                        </div>
                        <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                          {r.lines.map((l) => (
                            <div
                              key={l.role}
                              className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/70 px-3 py-2"
                            >
                              <span className="truncate text-xs font-medium">{l.role}</span>
                              <span className="flex items-center gap-2 text-xs tabular-nums">
                                <span className="font-semibold">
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
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        Period-to-date per employee
                      </div>
                      {r.people.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-border/60 bg-background/60 px-3 py-4 text-center text-xs text-muted-foreground">
                          No attendance marked for this unit yet this period.
                        </p>
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-border/60 bg-background/70">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-border/60 text-[10px] uppercase tracking-wide text-muted-foreground">
                                <th className="sticky left-0 z-10 bg-background px-3 py-2 text-left font-medium">
                                  Employee
                                </th>
                                <th className="px-2 py-2 text-right font-medium">Shift</th>
                                <th className="px-2 py-2 text-right font-medium">Days</th>
                                <th className="px-2 py-2 text-right font-medium">ED hrs</th>
                                <th className="px-2 py-2 text-right font-medium">Actual</th>
                                <th className="px-2 py-2 text-right font-medium">Projected</th>
                                <th className="px-3 py-2 text-right font-medium">Period</th>
                              </tr>
                            </thead>
                            <tbody>
                              {r.people.map((p) => (
                                <tr
                                  key={p.id}
                                  className="border-t border-border/50 hover:bg-muted/40"
                                >
                                  <td className="sticky left-0 z-10 bg-background px-3 py-1.5 font-medium">
                                    {p.name}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                                    {p.shiftHours}h
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">
                                    {p.presentDays}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">
                                    {Math.round(p.otDays * p.shiftHours)}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">
                                    {fmtHours(p.actualHours)}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                                    {fmtHours(p.projectedHours)}
                                  </td>
                                  <td className="px-3 py-1.5 text-right">
                                    <CoverageChip value={pct(p.actualHours, p.projectedHours)} />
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

      <CharterPagination
        page={safePage}
        pageCount={pageCount}
        total={filteredUnits.length}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />
    </div>
  );
}
