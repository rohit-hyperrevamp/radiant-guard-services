import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useSessionState } from "@/lib/use-session-state";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { z } from "zod";

import { PayrollTabs } from "@/components/PayrollTabs";
import { HeroTile } from "@/components/HeroTile";
import { Button } from "@/components/ui/button";
import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { ListSkeleton } from "@/components/Skeletons";
import { FinanceCharter } from "@/components/FinanceCharter";
import { PayrollWindowPeriodPicker } from "@/components/PayrollWindowPeriodPicker";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import { CHARTER_UNITS_QK, fetchCharterUnits, useCharterActiveEmployees, unitsCoveringMonth } from "@/lib/charter-units";
import { usePayrollWindowSelection } from "@/lib/use-payroll-window-selection";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import type { MoneyStatus } from "@/lib/period-status";

const searchSchema = z.object({
  window: z.string().optional(), month: z.coerce.number().optional(), year: z.coerce.number().optional(),
  status: z.string().optional(), dashboard: z.boolean().optional(),
});

export const Route = createFileRoute("/admin/payroll/")({
  head: () => ({ meta: [
    { title: "Payroll Register | Radiant Guard Services" },
    { name: "description", content: "Review active Radiant clients and their period payroll." },
    { property: "og:title", content: "Payroll Register | Radiant Guard Services" },
    { property: "og:description", content: "Review active Radiant clients and their period payroll." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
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
  const [statusFilter, setStatusFilter] = useSessionState<"all" | MoneyStatus>("payroll:statusFilter", "all");
  useEffect(() => {
    if (!search.dashboard) return;
    setQ(""); setOrgFilter([]); setUnitFilter([]);
    const status = search.status ?? "all";
    setStatusFilter(["all", "open", "ready", "approved", "processed"].includes(status) ? status as "all" | MoneyStatus : "all");
    // Apply the dashboard link once, then drop its marker from the URL so coming Back keeps the user's filters.
    void navigate({
      to: ".",
      search: ((prev: Record<string, unknown>) => ({ ...prev, dashboard: undefined })) as never,
      replace: true,
    });
  }, [search.dashboard, search.month, search.year, search.window, search.status]);


  const { data, isLoading, error } = useQuery({
    queryKey: CHARTER_UNITS_QK,
    queryFn: fetchCharterUnits,
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  const foScope = useOperationalUnitScope();
  const rawUnits = data?.units ?? [];
  const units = useMemo(
    () => (foScope.isScoped ? rawUnits.filter((u) => foScope.unitIds.has(u.id)) : rawUnits),
    [rawUnits, foScope.isScoped, foScope.unitIds],
  );
  const periodSelection = usePayrollWindowSelection(units.map((unit) => unit.id), search, "payroll");
  const { monthIdx, year, selectedKey, windowsByUnit, unitIdsForWindow } = periodSelection;
  // A site is listed only for months its contract covers (expired, unrenewed contracts drop out afterwards).
  const windowUnits = useMemo(
    () => unitsCoveringMonth(units.filter((unit) => unitIdsForWindow.has(unit.id)), year, monthIdx, windowsByUnit),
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

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return windowUnits.filter((u) => {
      if (orgFilter.length > 0 && !orgFilter.includes(u.customer_id || u.customer_name)) return false;
      if (unitFilter.length > 0 && !unitFilter.includes(u.id)) return false;
      if (term) {
        const hay = [u.customer_name, u.customer_code, u.name, u.code, u.location, ...u.contract_codes]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [q, orgFilter, unitFilter, windowUnits]);

  // "Active employees" tile: distinct deployed people across the listed sites
  // (a per-site sum double-counts multi-site staff).
  const activeEmployees = useCharterActiveEmployees(filtered, data);

  const anyFilter = orgFilter.length > 0 || unitFilter.length > 0 || statusFilter !== "all" || q.trim().length > 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      <HeroTile
        eyebrow="Payroll"
        title="Payroll"
        subtitle="Contract payroll periods"
        description="Payroll from approved attendance."
      />
      <div className="flex justify-end">
        <Link to="/admin/payroll/history" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Payroll history (Apr 2023 – Aug 2026) →
        </Link>
      </div>


      <div className="space-y-2 rounded-xl border border-border/70 bg-card p-2 shadow-sm sm:rounded-2xl sm:p-3">
        <PayrollTabs />
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <PayrollWindowPeriodPicker options={periodSelection.options} selectedKey={selectedKey} onWindowChange={periodSelection.selectWindow} />
          <MonthYearPicker
                        value={`${year}-${String(monthIdx + 1).padStart(2, "0")}`}
            onChange={(ym) => {
              const [y, m] = ym.split("-").map(Number);
              periodSelection.setPeriod(y, m - 1);
            }}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm sm:rounded-3xl">
        <div className="border-b border-border/60 px-3 py-2.5 sm:space-y-3 sm:px-5 sm:py-5">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-base font-bold tracking-tight text-foreground sm:text-lg">
              Payroll charter
            </h2>
            <p className="hidden text-sm leading-relaxed text-muted-foreground sm:block">
              Period-to-date payroll by unit. Open any unit for the full payroll register.
            </p>
          </div>

        </div>


        <div className="px-3 py-3 sm:px-5 sm:py-5">
          {isLoading ? (
            <ListSkeleton rows={5} />
          ) : error ? (
            <div className="px-5 py-12 text-center text-sm text-destructive">
              {error instanceof Error ? error.message : "Could not load payroll clients right now."}
            </div>
          ) : (
            <FinanceCharter
              mode="payroll"
              units={filtered}
              monthIdx={monthIdx}
              year={year}
              query={q}
              onQueryChange={setQ}
              organizationCount={summary.organizations}
              activeEmployees={activeEmployees}
              windowsByUnit={windowsByUnit}
              statusFilter={statusFilter}
              onStatusFilterChange={(value) => setStatusFilter(value as "all" | MoneyStatus)}
              filters={
                <div className="space-y-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                      label="Unit"
                      selected={unitFilter}
                      onChange={setUnitFilter}
                      options={unitOptions.map((u) => ({
                        value: u.id,
                        label: `${u.name || u.code}${u.customer_name ? ` · ${u.customer_name}` : ""}`,
                      }))}
                      allLabel={`All units (${unitOptions.length})`}
                    />
                  </div>
                  {anyFilter && (
                    <div className="flex items-center justify-between rounded-xl bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                      <span>
                        Filtered to <span className="font-bold text-foreground">{filtered.length}</span> of{" "}
                         {windowUnits.length} units
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 text-xs"
                        onClick={() => {
                          setQ("");
                          setOrgFilter([]);
                          setUnitFilter([]);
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
    </div>
  );
}

