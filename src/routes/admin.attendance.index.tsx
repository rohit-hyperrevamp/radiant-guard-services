import { SiteAttendanceShortcuts } from "@/components/attendance/SiteAttendanceShortcuts";
import { useJumpToRegister } from "@/components/mobile/use-jump";
import { RadiantOfficesToggle } from "@/components/RadiantOfficesToggle";
import { OurStaffTabs } from "@/components/attendance/OurStaffTabs";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useSessionState } from "@/lib/use-session-state";
import { z } from "zod";
import { ChevronRight, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { AttendanceViewSwitch } from "@/components/attendance/AttendanceViewSwitch";
import { AttendanceCharter } from "@/components/AttendanceCharter";
import { PayrollWindowPeriodPicker } from "@/components/PayrollWindowPeriodPicker";
import { OldRegister } from "@/components/old-months/OldRegister";
import { isOldList, OLD_FROM_YEAR } from "@/lib/old-months";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import {
  clientSites,
  ownSites,
  filterCharterUnitsBySearch,
  unitsCoveringMonth,
  useCharterRoster,
} from "@/lib/charter-units";
import { usePayrollWindowSelection } from "@/lib/use-payroll-window-selection";
import { AttendanceComplianceBox } from "@/components/AttendanceComplianceBox";
import { useCurrentPermissions } from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";

const searchSchema = z.object({
  window: z.string().optional(),
  month: z.coerce.number().optional().catch(undefined),
  year: z.coerce.number().optional().catch(undefined),
  status: z.string().optional(),
  dashboard: z.boolean().optional(),
  /** Radiant's own offices instead of clients. */
  own: z.boolean().optional().catch(undefined),
  // Employee ID: opens "more than 31 duties" on that person (Morning brief).
  over: z.coerce.string().optional(),
});

export const Route = createFileRoute("/admin/attendance/")({
  validateSearch: (search) => searchSchema.parse(search),
  head: () => ({
    meta: [
      { title: "Attendance | Radiant Guard Services" },
      {
        name: "description",
        content: "Find units, select payroll periods, and manage attendance sheets.",
      },
      { property: "og:title", content: "Attendance | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Find units, select payroll periods, and manage attendance sheets.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AttendanceUnitsPage,
});

type EmployeeRef = { id: string; name: string };

type ClientEmployee = {
  id: string;
  name: string;
  designation: string;
  unit_id: string;
  unit_name: string;
  unit_code: string;
};

type UnitRow = {
  id: string;
  code: string;
  name: string;
  location: string;
  branch_id: string | null;
  customer_id: string;
  customer_name: string;
  customer_code: string;
  billing_state: string | null;
  client_state?: string | null;
  contract_codes: string[];
  contract_end: string | null;
  active_employee_count: number;
  guard_count?: number;
  security_guards: EmployeeRef[];
};

type AttendancePageData = {
  units: UnitRow[];
  organizations: { id: string; name: string; code: string }[];
  employeesByCustomer: Record<string, ClientEmployee[]>;
  summary: { organizations: number; units: number; activeEmployees: number };
};

// Only active employees appear on attendance. Field officers are on Radiant's own
// payroll (non-billable) and are intentionally excluded from the muster roll.
const ACTIVE_EMPLOYEE_STATUSES = ["active"] as const;

// Filters follow the Client Detail state (falls back to billing when blank).
const stOf = (u: { client_state?: string | null; billing_state: string | null }) =>
  (u.client_state || u.billing_state || "").trim();

function AttendanceUnitsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  // Dashboard links intentionally replace stale local list filters once on arrival.

  const [q, setQ] = useSessionState("attendance:q", "");
  const [orgFilter, setOrgFilter] = useSessionState<string[]>("attendance:orgFilter", []);
  const [unitFilter, setUnitFilter] = useSessionState<string[]>("attendance:unitFilter", []);
  const [stateFilter, setStateFilter] = useSessionState<string[]>("attendance:stateFilter", []);
  const [statusFilter, setStatusFilter] = useSessionState<
    "all" | "open" | "in_progress" | "submitted" | "approved" | "rejected"
  >("attendance:statusFilter", "all");
  useEffect(() => {
    if (!search.dashboard) return;
    setQ("");
    setOrgFilter([]);
    setUnitFilter([]);
    setStateFilter([]);
    const status = search.status ?? "all";
    setStatusFilter(
      ["all", "open", "in_progress", "submitted", "approved", "rejected"].includes(status)
        ? (status as "all" | "open" | "in_progress" | "submitted" | "approved" | "rejected")
        : "all",
    );
    // Apply the dashboard link once, then drop its marker from the URL so coming Back keeps the user's filters.
    void navigate({
      to: ".",
      search: ((prev: Record<string, unknown>) => ({ ...prev, dashboard: undefined })) as never,
      replace: true,
    });
  }, [search.dashboard, search.month, search.year, search.window, search.status]);

  const { data, isLoading, error } = useCharterRoster();
  useJumpToRegister(Boolean(search.dashboard && search.status), !isLoading);

  const foScope = useOperationalUnitScope();
  const { canSwitch } = useCurrentPermissions();
  const rawUnits = useMemo(() => data?.units ?? [], [data?.units]);
  // Four offices only: a search or filter left over from the clients list must never hide them.
  useEffect(() => {
    if (!search.own) return;
    setQ("");
    setOrgFilter([]);
    setUnitFilter([]);
    setStateFilter([]);
    setStatusFilter("all");
  }, [search.own]);
  // "Our staff" lives in the address, so Back and the menu always behave (owner 30-Dec).
  const showOffices = search.own === true;
  const setShowOffices = (on: boolean) => {
    setOrgFilter([]);
    setUnitFilter([]);
    setStateFilter([]);
    void navigate({ to: ".", search: ((prev: Record<string, unknown>) => ({ ...prev, own: on || undefined })) as never });
  };
  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.attendance:temporary", false);
  const temporaryIds = useTemporaryClientIds();
  const units = useMemo(
    () => {
      const scoped = foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits;
      // Clients only; "Our staff" switches to Radiant's own sites (owner 21-Dec).
      return showOffices ? ownSites(scoped) : pickTemporary(clientSites(scoped), onlyTemporary, temporaryIds, (u) => u.id);
    },
    [rawUnits, foScope.isScoped, foScope.unitIds, showOffices, onlyTemporary, temporaryIds],
  );
  const officeCount = useMemo(() => ownSites(foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits).length, [rawUnits, foScope.isScoped, foScope.unitIds]);
  const temporaryCount = useMemo(() => clientSites(foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits).filter((u) => temporaryIds.has(u.id)).length, [rawUnits, foScope.isScoped, foScope.unitIds, temporaryIds]);
  const periodSelection = usePayrollWindowSelection(
    units.map((unit) => unit.id),
    search,
    "attendance",
  );
  const { monthIdx, year, selectedKey, windowsByUnit, unitIdsForWindow } = periodSelection;
  // A site is listed only for months its contract covers (expired, unrenewed contracts drop out afterwards).
  const windowUnits = useMemo(
    () => showOffices ? units : unitsCoveringMonth(units.filter((unit) => unitIdsForWindow.has(unit.id)), year, monthIdx, windowsByUnit),
    [units, unitIdsForWindow, year, monthIdx, windowsByUnit, showOffices],
  );
  const unitOptions = useMemo(
    () =>
      windowUnits.filter(
        (u) => orgFilter.length === 0 || orgFilter.includes(u.customer_id || u.customer_name),
      ),
    [windowUnits, orgFilter],
  );
  const stateOptions = useMemo(() => {
    const states = new Set<string>();
    for (const u of windowUnits) {
      if (orgFilter.length > 0 && !orgFilter.includes(u.customer_id || u.customer_name)) continue;
      if (stOf(u)) states.add(stOf(u));
    }
    return [...states].sort();
  }, [windowUnits, orgFilter]);
  const organizations = useMemo(() => {
    const all = data?.organizations ?? [];
    const allowed = new Set(windowUnits.map((u) => u.customer_id));
    return all.filter((o) => allowed.has(o.id));
  }, [data?.organizations, windowUnits]);
  const summary = useMemo(
    () =>
      foScope.isScoped
        ? { organizations: organizations.length, units: windowUnits.length }
        : {
            organizations: new Set(windowUnits.map((u) => u.customer_id)).size,
            units: windowUnits.length,
          },
    [foScope.isScoped, organizations, windowUnits],
  );

  // Shared search rules (src/lib/search-match.ts), deferred for large rosters.
  const deferredQ = useDeferredValue(q);
  const filteredUnits = useMemo(
    () => windowUnits.filter((u) => {
      if (orgFilter.length > 0 && !orgFilter.includes(u.customer_id || u.customer_name))
        return false;
      if (unitFilter.length > 0 && !unitFilter.includes(u.id)) return false;
      if (stateFilter.length > 0 && !stateFilter.includes(stOf(u))) return false;
      return true;
    }),
    [orgFilter, unitFilter, stateFilter, windowUnits],
  );
  const listedCount = useMemo(
    () => filterCharterUnitsBySearch(filteredUnits, deferredQ).length,
    [deferredQ, filteredUnits],
  );

  const anyFilter =
    orgFilter.length > 0 ||
    unitFilter.length > 0 ||
    stateFilter.length > 0 ||
    statusFilter !== "all" ||
    q.trim().length > 0;

  const MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  return (
    <div className="w-full min-w-0 space-y-4 px-0 py-1 sm:py-0">
      {/* Page header (dashboard language: title on the canvas, pill controls right) */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-0 sm:px-1">
        <div className="min-w-0 shrink-0">
          <h1 className="whitespace-nowrap font-display text-[26px] font-medium leading-[1.1] tracking-[-0.02em] text-foreground sm:text-[30px]">
            Attendance
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <span>Attendance charter</span>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-foreground">
              {MONTHS[monthIdx]} {year}
            </span>
          </div>
        </div>
        {/* Phones: straight to your own sites (hidden for people without any). */}
        <div className="w-full empty:hidden md:hidden"><SiteAttendanceShortcuts /></div>
        <div data-period-controls className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          {showOffices ? null : (
            <PayrollWindowPeriodPicker
              options={periodSelection.options}
              selectedKey={selectedKey}
              onWindowChange={periodSelection.selectWindow}
            />
          )}
          {showOffices ? null : <TemporaryClientsToggle on={onlyTemporary} count={temporaryCount} onChange={setOnlyTemporary} />}
          <RadiantOfficesToggle on={showOffices} count={officeCount} onChange={setShowOffices} />
          <MonthYearPicker
            fromYear={OLD_FROM_YEAR}
            className="rounded-full"
            value={`${year}-${String(monthIdx + 1).padStart(2, "0")}`}
            onChange={(ym) => {
              const [y, m] = ym.split("-").map(Number);
              periodSelection.setPeriod(y, m - 1);
            }}
          />
        </div>
      </div>
      {showOffices ? <OurStaffTabs active="sheets" /> : <AttendanceViewSwitch active="client" month={`${year}-${String(monthIdx + 1).padStart(2, "0")}`} />}

      <div>
        {!showOffices && isOldList(year, monthIdx) ? (
        <OldRegister what="attendance" year={year} monthIdx={monthIdx} startDay={selectedKey === "all" ? undefined : periodSelection.selectedWindow?.windowStartDay} />
      ) : isLoading ? (
          <div className="space-y-4" aria-busy="true" aria-label="Loading attendance">
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="h-[220px] animate-pulse rounded-[var(--r-card)] bg-card lg:col-span-7" />
              <div className="h-[220px] animate-pulse rounded-[var(--r-card)] bg-card lg:col-span-5" />
            </div>
            <div className="h-[420px] animate-pulse rounded-[var(--r-card)] bg-card" />
          </div>
        ) : error ? (
          <div className="rounded-[var(--r-card)] bg-card px-5 py-12 text-center text-sm text-destructive">
            {errorText(error, "Could not load the sites right now.")}
          </div>
        ) : (
          <AttendanceCharter
            units={filteredUnits}
            monthIdx={monthIdx}
            year={year}
            query={q}
            onQueryChange={setQ}
            organizationCount={summary.organizations}
            windowsByUnit={windowsByUnit}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            extraTiles={
              canSwitch("attendance", "compliance") ? (
                <AttendanceComplianceBox
                  variant="tile"
                  lookUp={search.over}
                  year={year}
                  monthIdx={monthIdx}
                  windowKey={selectedKey}
                  windowLabel={
                    selectedKey === "all"
                      ? "All windows"
                      : (periodSelection.selectedWindow?.label ?? selectedKey)
                  }
                />
              ) : undefined
            }
            filters={
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <LabeledMultiSelectFilter
                    label="Organization"
                    selected={orgFilter}
                    onChange={(v) => {
                      setOrgFilter(v);
                      setUnitFilter((prev) =>
                        prev.filter((id) => {
                          const u = windowUnits.find((x) => x.id === id);
                          return (
                            !u || v.length === 0 || v.includes(u.customer_id || u.customer_name)
                          );
                        }),
                      );
                      setStateFilter((prev) =>
                        prev.filter((s) =>
                          windowUnits.some(
                            (u) =>
                              stOf(u) === s &&
                              (v.length === 0 || v.includes(u.customer_id || u.customer_name)),
                          ),
                        ),
                      );
                    }}
                    options={organizations.map((o) => ({
                      value: o.id,
                      label: o.code ? `${o.code} · ${o.name}` : o.name,
                    }))}
                    allLabel={`All organizations (${organizations.length})`}
                  />
                  <LabeledMultiSelectFilter
                    label="State"
                    selected={stateFilter}
                    onChange={(v) => {
                      setStateFilter(v);
                      setUnitFilter((prev) =>
                        prev.filter((id) => {
                          const u = windowUnits.find((x) => x.id === id);
                          return !u || v.length === 0 || v.includes(stOf(u));
                        }),
                      );
                    }}
                    options={stateOptions.map((s) => ({ value: s, label: s }))}
                    allLabel={`All states (${stateOptions.length})`}
                  />
                  <LabeledMultiSelectFilter
                    label="Site"
                    selected={unitFilter}
                    onChange={setUnitFilter}
                    options={unitOptions
                      .filter((u) => stateFilter.length === 0 || stateFilter.includes(stOf(u)))
                      .map((u) => ({
                        value: u.id,
                        label: `${u.name || u.code}${u.customer_name ? ` · ${u.customer_name}` : ""}`,
                      }))}
                    allLabel={`All sites (${unitOptions.length.toLocaleString("en-IN")})`}
                  />
                </div>
                {anyFilter && (
                  <div className="flex items-center justify-between rounded-full bg-secondary px-4 py-1.5 text-xs text-muted-foreground">
                    <span>
                      Filtered to{" "}
                      <span className="font-bold text-foreground">{listedCount}</span> of{" "}
                      {windowUnits.length} sites
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      onClick={() => {
                        setQ("");
                        setOrgFilter([]);
                        setUnitFilter([]);
                        setStateFilter([]);
                        setStatusFilter("all");
                      }}
                    >
                      <X className="h-3.5 w-3.5" /> Clear
                    </Button>
                  </div>
                )}
              </div>
            }
          />
        )}
      </div>
    </div>
  );
}
