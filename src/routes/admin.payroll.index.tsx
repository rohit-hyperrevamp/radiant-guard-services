import { useJumpToRegister } from "@/components/mobile/use-jump";
import { RadiantOfficesToggle } from "@/components/RadiantOfficesToggle";
import { OurStaffTabs } from "@/components/attendance/OurStaffTabs";
import { OfficeSalaries } from "@/components/payroll/OfficeSalaries";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useSessionState } from "@/lib/use-session-state";
import { useSettled } from "@/lib/use-register-rows";
import { ChevronRight } from "lucide-react";
import { z } from "zod";

import { PayrollTabs } from "@/components/PayrollTabs";
import { ExitPayDue } from "@/components/payroll/ExitPayDue";
import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { FinanceCharter } from "@/components/FinanceCharter";
import { PayrollWindowPeriodPicker } from "@/components/PayrollWindowPeriodPicker";
import { OldRegister } from "@/components/old-months/OldRegister";
import { isOldList, OLD_FROM_YEAR } from "@/lib/old-months";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import {
  clientSites,
  ownSites,
  useCharterRoster,
  useCharterActiveEmployees,
  unitsCoveringMonth,
  filterCharterUnitsBySearch,
} from "@/lib/charter-units";
import { usePayrollWindowSelection } from "@/lib/use-payroll-window-selection";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import type { MoneyStatus } from "@/lib/period-status";
import { errorText } from "@/lib/form-copy";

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

const searchSchema = z.object({
  window: z.string().optional(),
  month: z.coerce.number().optional().catch(undefined),
  year: z.coerce.number().optional().catch(undefined),
  status: z.string().optional(),
  dashboard: z.boolean().optional(),
  /** Radiant's own offices instead of clients. */
  own: z.boolean().optional().catch(undefined),
});

export const Route = createFileRoute("/admin/payroll/")({
  head: () => ({
    meta: [
      { title: "Payroll Register | Radiant Guard Services" },
      { name: "description", content: "Review active Radiant clients and their period payroll." },
      { property: "og:title", content: "Payroll Register | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Review active Radiant clients and their period payroll.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search) => searchSchema.parse(search),
  component: PayrollUnitsPage,
});

function PayrollUnitsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  // Dashboard links intentionally replace stale local list filters once on arrival.

  const [q, setQ] = useSessionState("payroll:q", "");
  const [orgFilter, setOrgFilter] = useSessionState<string[]>("payroll:orgFilter", []);
  const [unitFilter, setUnitFilter] = useSessionState<string[]>("payroll:unitFilter", []);
  const [statusFilter, setStatusFilter] = useSessionState<"all" | MoneyStatus>(
    "payroll:statusFilter",
    "all",
  );
  useEffect(() => {
    if (!search.dashboard) return;
    setQ("");
    setOrgFilter([]);
    setUnitFilter([]);
    const status = search.status ?? "all";
    setStatusFilter(
      ["all", "open", "ready", "approved", "processed"].includes(status)
        ? (status as "all" | MoneyStatus)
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
  const rawUnits = useMemo(() => data?.units ?? [], [data?.units]);
  // Four offices only: a search or filter left over from the clients list must never hide them.
  useEffect(() => {
    if (!search.own) return;
    setQ("");
    setOrgFilter([]);
    setUnitFilter([]);
    setStatusFilter("all");
  }, [search.own]);
  // "Our staff" lives in the address, so Back and the menu always behave (owner 30-Dec).
  const showOffices = search.own === true;
  const setShowOffices = (on: boolean) => {
    setOrgFilter([]);
    setUnitFilter([]);
    void navigate({ to: ".", search: ((prev: Record<string, unknown>) => ({ ...prev, own: on || undefined })) as never });
  };
  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.payroll:temporary", false);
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
    "payroll",
  );
  const { monthIdx, year, selectedKey, windowsByUnit, unitIdsForWindow } = periodSelection;
  // A site is listed only for months its contract covers (expired, unrenewed contracts drop out afterwards).
  const windowUnits = useMemo(
    () => showOffices ? units :
      unitsCoveringMonth(
        units.filter((unit) => unitIdsForWindow.has(unit.id)),
        year,
        monthIdx,
        windowsByUnit,
      ),
    [units, unitIdsForWindow, year, monthIdx, windowsByUnit, showOffices],
  );
  const unitOptions = useMemo(
    () =>
      windowUnits.filter(
        (u) => orgFilter.length === 0 || orgFilter.includes(u.customer_id || u.customer_name),
      ),
    [windowUnits, orgFilter],
  );
  const organizations = useMemo(() => {
    const all = data?.organizations ?? [];
    const allowed = new Set(windowUnits.map((u) => u.customer_id));
    return all.filter((o) => allowed.has(o.id));
  }, [data?.organizations, windowUnits]);

  const summary = {
    organizations: organizations.length,
    units: windowUnits.length,
  };

  // Same search as the Attendance register: any word order, best match first.
  const deferredQ = useDeferredValue(q);
  const filteredUnits = useMemo(
    () => windowUnits.filter((u) => {
      if (orgFilter.length > 0 && !orgFilter.includes(u.customer_id || u.customer_name))
        return false;
      if (unitFilter.length > 0 && !unitFilter.includes(u.id)) return false;
      return true;
    }),
    [orgFilter, unitFilter, windowUnits],
  );

  // "Active employees" tile: distinct deployed people across the listed sites
  // (a per-site sum double-counts multi-site staff).
  // Follows the search too, but asks the server only once typing stops.
  const settledQ = useSettled(deferredQ, 500);
  const listed = useMemo(() => filterCharterUnitsBySearch(filteredUnits, settledQ), [filteredUnits, settledQ]);
  const activeEmployees = useCharterActiveEmployees(listed, data);

  const anyFilter =
    orgFilter.length > 0 || unitFilter.length > 0 || statusFilter !== "all" || q.trim().length > 0;

  return (
    <div className="w-full min-w-0 space-y-4 px-0 py-1 sm:py-0">
      {/* Page header (Attendance language: title on the canvas, pill period controls right) */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-0 sm:px-1">
        <div className="min-w-0 shrink-0">
          <h1 className="whitespace-nowrap font-display text-[26px] font-medium leading-[1.1] tracking-[-0.02em] text-foreground sm:text-[30px]">
            Payroll
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <span>Payroll charter</span>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-foreground">
              {MONTHS[monthIdx]} {year}
            </span>
          </div>
        </div>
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

      {showOffices ? <OurStaffTabs active="payroll" /> : <PayrollTabs />}
      {showOffices ? null : <ExitPayDue />}

      {!showOffices && isOldList(year, monthIdx) ? (
        <OldRegister what="payroll" year={year} monthIdx={monthIdx} startDay={selectedKey === "all" ? undefined : periodSelection.selectedWindow?.windowStartDay} />
      ) : isLoading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading payroll">
          <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-[124px] animate-pulse rounded-[var(--r-card)] bg-card sm:h-[172px]"
              />
            ))}
          </div>
          <div className="h-[420px] animate-pulse rounded-[var(--r-card)] bg-card" />
        </div>
      ) : error ? (
        <div className="rounded-[var(--r-card)] bg-card px-5 py-12 text-center text-sm text-destructive">
          {errorText(error, "Could not load payroll clients right now.")}
        </div>
      ) : (
        <FinanceCharter
          mode="payroll"
          units={filteredUnits}
          monthIdx={monthIdx}
          year={year}
          query={q}
          onQueryChange={setQ}
          organizationCount={summary.organizations}
          activeEmployees={activeEmployees}
          windowsByUnit={windowsByUnit}
          statusFilter={statusFilter}
          onStatusFilterChange={(value) => setStatusFilter(value as "all" | MoneyStatus)}
          filtersActive={anyFilter}
          onClearFilters={() => {
            setQ("");
            setOrgFilter([]);
            setUnitFilter([]);
            setStatusFilter("all");
          }}
          filters={
            <>
              <LabeledMultiSelectFilter
                label="Organization"
                selected={orgFilter}
                onChange={(v) => {
                  setOrgFilter(v);
                  setUnitFilter((prev) =>
                    prev.filter((id) => {
                      const u = windowUnits.find((x) => x.id === id);
                      return !u || v.length === 0 || v.includes(u.customer_id || u.customer_name);
                    }),
                  );
                }}
                options={organizations.map((o) => ({
                  value: o.id,
                  label: o.code ? `${o.code} · ${o.name}` : o.name,
                }))}
                allLabel={`All organizations (${organizations.length})`}
              />
              <LabeledMultiSelectFilter
                label="Site"
                selected={unitFilter}
                onChange={setUnitFilter}
                options={unitOptions.map((u) => ({
                  value: u.id,
                  label: `${u.name || u.code}${u.customer_name ? ` · ${u.customer_name}` : ""}`,
                }))}
                allLabel={`All sites (${unitOptions.length.toLocaleString("en-IN")})`}
              />
            </>
          }
        />
      )}
      {showOffices ? <OfficeSalaries /> : null}
    </div>
  );
}
