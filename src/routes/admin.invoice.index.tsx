import { useJumpToRegister } from "@/components/mobile/use-jump";
import { RadiantOfficesToggle } from "@/components/RadiantOfficesToggle";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useSessionState } from "@/lib/use-session-state";
import { useSettled } from "@/lib/use-register-rows";
import { ChevronRight, ListChecks } from "lucide-react";
import { z } from "zod";

import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { FinanceCharter } from "@/components/FinanceCharter";
import { InvoiceBundlesView } from "@/components/InvoiceBundlesView";
import { PayrollWindowPeriodPicker } from "@/components/PayrollWindowPeriodPicker";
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
import { INVOICE_STAGE_FILTERS, type InvoiceStageFilter } from "@/lib/period-status";
import { errorText } from "@/lib/form-copy";
import { useCurrentPermissions } from "@/lib/rbac";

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
});

export const Route = createFileRoute("/admin/invoice/")({
  head: () => ({
    meta: [
      { title: "Invoice Register | Radiant Guard Services" },
      { name: "description", content: "Review active Radiant clients and their period invoices." },
      { property: "og:title", content: "Invoice Register | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Review active Radiant clients and their period invoices.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search) => searchSchema.parse(search),
  component: InvoiceUnitsPage,
});

function InvoiceUnitsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  // Dashboard links intentionally replace stale local list filters once on arrival.

  const [q, setQ] = useSessionState("invoice:q", "");
  const [orgFilter, setOrgFilter] = useSessionState<string[]>("invoice:orgFilter", []);
  const [unitFilter, setUnitFilter] = useSessionState<string[]>("invoice:unitFilter", []);
  const [statusFilter, setStatusFilter] = useSessionState<InvoiceStageFilter>(
    "invoice:statusFilter",
    "all",
  );
  useEffect(() => {
    if (!search.dashboard) return;
    setQ("");
    setOrgFilter([]);
    setUnitFilter([]);
    const status = search.status ?? "all";
    setStatusFilter(
      (INVOICE_STAGE_FILTERS as string[]).includes(status) ? (status as InvoiceStageFilter) : "all",
    );
    // Apply the dashboard link once, then drop its marker from the URL so coming Back keeps the user's filters.
    void navigate({
      to: ".",
      search: ((prev: Record<string, unknown>) => ({ ...prev, dashboard: undefined })) as never,
      replace: true,
    });
  }, [search.dashboard, search.month, search.year, search.window, search.status]);

  const { canSwitch } = useCurrentPermissions();
  const [filterResetKey, setFilterResetKey] = useState(0);
  // Sites = one row per site (one invoice each); Bundles = saved sets of sites billed on one invoice.
  const [view, setView] = useSessionState<"sites" | "bundles">("invoice:view", "sites");

  const { data, isLoading, error } = useCharterRoster();
  useJumpToRegister(Boolean(search.dashboard && search.status), !isLoading);

  const foScope = useOperationalUnitScope();
  const rawUnits = useMemo(() => data?.units ?? [], [data?.units]);
  const [showOffices, setShowOffices] = useSessionState<boolean>("admin.invoice:offices", false);
  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.invoice:temporary", false);
  const temporaryIds = useTemporaryClientIds();
  const units = useMemo(
    () => {
      const scoped = foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits;
      // Clients only; "Radiant offices" switches to Radiant's own sites (owner 21-Dec).
      return showOffices ? ownSites(scoped) : pickTemporary(clientSites(scoped), onlyTemporary, temporaryIds, (u) => u.id);
    },
    [rawUnits, foScope.isScoped, foScope.unitIds, showOffices, onlyTemporary, temporaryIds],
  );
  const officeCount = useMemo(() => ownSites(foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits).length, [rawUnits, foScope.isScoped, foScope.unitIds]);
  const temporaryCount = useMemo(() => clientSites(foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits).filter((u) => temporaryIds.has(u.id)).length, [rawUnits, foScope.isScoped, foScope.unitIds, temporaryIds]);
  const periodSelection = usePayrollWindowSelection(
    units.map((unit) => unit.id),
    search,
    "invoice",
  );
  const { monthIdx, year, selectedKey, windowsByUnit, unitIdsForWindow } = periodSelection;
  // A site is listed only for months its contract covers (expired, unrenewed contracts drop out afterwards).
  const windowUnits = useMemo(
    () =>
      unitsCoveringMonth(
        units.filter((unit) => unitIdsForWindow.has(unit.id)),
        year,
        monthIdx,
        windowsByUnit,
      ),
    [units, unitIdsForWindow, year, monthIdx, windowsByUnit],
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
            Invoice
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <span>Invoice charter</span>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-foreground">
              {MONTHS[monthIdx]} {year}
            </span>
          </div>
        </div>
        <div data-period-controls className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          <div role="tablist" aria-label="Invoice view" className="inline-flex rounded-full bg-card p-1 text-[13px]">
            {(["sites", "bundles"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={view === v ? "rounded-full bg-foreground px-3 py-1 font-medium text-background" : "rounded-full px-3 py-1 text-muted-foreground hover:text-foreground"}
              >
                {v === "sites" ? "Sites" : "State-wise"}
              </button>
            ))}
          </div>
          {canSwitch("invoice", "month_check") && (
            <Link
              to="/admin/invoice/month-check"
              className="inline-flex items-center gap-1.5 rounded-full bg-card px-4 py-2 text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ListChecks className="h-4 w-4" aria-hidden /> Month-end check
            </Link>
          )}
          <PayrollWindowPeriodPicker
            options={periodSelection.options}
            selectedKey={selectedKey}
            onWindowChange={periodSelection.selectWindow}
          />
          {showOffices ? null : <TemporaryClientsToggle on={onlyTemporary} count={temporaryCount} onChange={setOnlyTemporary} />}
          <RadiantOfficesToggle on={showOffices} count={officeCount} onChange={setShowOffices} />
          <MonthYearPicker
            className="rounded-full"
            value={`${year}-${String(monthIdx + 1).padStart(2, "0")}`}
            onChange={(ym) => {
              const [y, m] = ym.split("-").map(Number);
              periodSelection.setPeriod(y, m - 1);
            }}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading invoice">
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
          {errorText(error, "Could not load invoice clients right now.")}
        </div>
      ) : view === "bundles" ? (
        <InvoiceBundlesView
          units={windowUnits}
          allUnits={units}
          monthIdx={monthIdx}
          year={year}
          windowsByUnit={windowsByUnit}
          onShowSites={(ids) => {
            setQ("");
            setOrgFilter([]);
            setStatusFilter("all");
            setUnitFilter(ids);
            setFilterResetKey((key) => key + 1);
            setView("sites");
          }}
        />
      ) : (
        <FinanceCharter
          mode="invoice"
          units={filteredUnits}
          monthIdx={monthIdx}
          year={year}
          query={q}
          onQueryChange={setQ}
          organizationCount={summary.organizations}
          activeEmployees={activeEmployees}
          windowsByUnit={windowsByUnit}
          statusFilter={statusFilter}
          onStatusFilterChange={(value) => setStatusFilter(value as InvoiceStageFilter)}
          filterResetKey={filterResetKey}
          filtersActive={anyFilter}
          onClearFilters={() => {
            setQ("");
            setOrgFilter([]);
            setUnitFilter([]);
            setStatusFilter("all");
            setFilterResetKey((key) => key + 1);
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
    </div>
  );
}
