import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { TileNumber } from "@/components/TileNumber";
import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  Search,
  Users,
  UserCheck,
  TrendingDown,
  Gauge,
  Download,
  AlertTriangle,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { loadDashboardBase, loadDashboardBaseForUnits, type DashboardBase } from "@/lib/dashboard-base";
import { fetchAllPages } from "@/lib/supabase-batch";
import { Pager, usePaged } from "@/components/Pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { downloadCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Committed workforce (client contract resources) vs actual deployed workforce
// (employees mapped to the unit). Only ACTIVE client contracts are considered.
// ---------------------------------------------------------------------------

type RoleLine = { role: string; committed: number; actual: number };

export type UnitCoverage = {
  contractId: string;
  contractCode: string;
  unitId: string;
  unitName: string;
  orgName: string;
  committed: number;
  actual: number;
  lines: RoleLine[];
};

const QK_COVERAGE = ["admin", "workforce-coverage"] as const;

/** Roles that never count as deployed site staff. */
const EXCLUDED_ROLE_KEYS = new Set([
  "field_officer",
  "hr",
  "payroll",
  "leadership",
  "operations_manager",
  "vp_operations",
  "control_center_head",
  "control_center",
  "branch_manager",
  "inventory",
  "transport",
  "admin",
  "super_admin",
]);

/**
 * Coverage rows. With `unitIds`, only those units are read (Attendance
 * register page); without, the whole company (dashboard card). Rows for a
 * given unit are identical either way.
 */
export async function fetchWorkforceCoverage(unitIds?: readonly string[]): Promise<UnitCoverage[]> {
  // Shared, fully paged base lookups — read once for both coverage cards.
  const base = unitIds ? await loadDashboardBaseForUnits(unitIds) : await loadDashboardBase();
  return computeWorkforceCoverage(base);
}

export function computeWorkforceCoverage(base: DashboardBase): UnitCoverage[] {
  const contracts = base.contracts;
  if (contracts.length === 0) return [];

  const desigName = new Map(base.designations.map((d) => [String(d.id), String(d.name ?? "—")]));
  const unitById = new Map(base.units.map((u) => [String(u.id), u]));
  const custName = new Map(base.customers.map((c) => [String(c.id), String(c.name ?? "—")]));

  // Deployable candidates only (site staff, billable, active).
  const candidates = base.candidates.filter(
    (c) => !c.non_billable && !EXCLUDED_ROLE_KEYS.has(String(c.role_key ?? "")),
  );
  const candById = new Map(candidates.map((c) => [String(c.id), c]));

  // unit -> set of candidate ids (mapping table + primary unit on the record)
  const unitMembers = new Map<string, Set<string>>();
  const push = (unitId: string, candId: string) => {
    if (!unitId || !candById.has(candId)) return;
    if (!unitMembers.has(unitId)) unitMembers.set(unitId, new Set());
    unitMembers.get(unitId)!.add(candId);
  };
  for (const m of base.candidateUnits) {
    push(String(m.unit_id ?? ""), String(m.candidate_id ?? ""));
  }
  for (const c of candidates) push(String(c.unit_id ?? ""), String(c.id));

  const resourcesByContract = new Map<string, Record<string, unknown>[]>();
  for (const r of base.resources) {
    const key = String(r.contract_id);
    if (!resourcesByContract.has(key)) resourcesByContract.set(key, []);
    resourcesByContract.get(key)!.push(r);
  }

  return contracts
    .map((c) => {
      const unitId = String(c.unit_id ?? "");
      const unit = unitById.get(unitId);
      const orgId = unit ? String(unit.customer_id ?? "") : "";

      // Committed per role
      const committedByRole = new Map<string, number>();
      for (const r of resourcesByContract.get(String(c.id)) ?? []) {
        const label = r.designation_id
          ? (desigName.get(String(r.designation_id)) ?? "Unspecified")
          : String(r.role_key ?? "Unspecified");
        const qty = Number(r.quantity ?? 0) || 0;
        committedByRole.set(label, (committedByRole.get(label) ?? 0) + qty);
      }

      // Actual per role (designation of each mapped employee)
      const actualByRole = new Map<string, number>();
      for (const candId of unitMembers.get(unitId) ?? []) {
        const cand = candById.get(candId)!;
        const label = cand.designation_id
          ? (desigName.get(String(cand.designation_id)) ?? "Unspecified")
          : "Unspecified";
        actualByRole.set(label, (actualByRole.get(label) ?? 0) + 1);
      }

      const roles = Array.from(new Set([...committedByRole.keys(), ...actualByRole.keys()])).sort(
        (a, b) => a.localeCompare(b),
      );

      const lines: RoleLine[] = roles.map((role) => ({
        role,
        committed: committedByRole.get(role) ?? 0,
        actual: actualByRole.get(role) ?? 0,
      }));

      return {
        contractId: String(c.id),
        contractCode: String(c.contract_code ?? "—"),
        unitId,
        unitName: unit ? String(unit.name ?? "—") : "—",
        orgName: custName.get(orgId) ?? "—",
        committed: lines.reduce((s, l) => s + l.committed, 0),
        actual: lines.reduce((s, l) => s + l.actual, 0),
        lines,
      };
    })
    .sort((a, b) => a.unitName.localeCompare(b.unitName));
}

export function useWorkforceCoverage(unitIds?: readonly string[]) {
  const scopeKey = unitIds ? [...new Set(unitIds)].sort().join(",") : "all";
  return useQuery({
    queryKey: [...QK_COVERAGE, scopeKey],
    queryFn: () => fetchWorkforceCoverage(unitIds ? scopeKey.split(",").filter(Boolean) : undefined),
    enabled: !unitIds || unitIds.length > 0,
    staleTime: 5 * 60_000,
    // Scoped pages must not show another page's rows while loading.
    placeholderData: unitIds ? undefined : (previous: UnitCoverage[] | undefined) => previous,
  });
}

export type UnmappedGuard = {
  id: string;
  name: string;
  code: string | null;
  role: string;
};

/**
 * Active, billable site staff that are not mapped to ANY unit — neither through
 * candidate_units nor the legacy primary unit on the record. These people are
 * on the payroll but deployed nowhere, so they are surfaced as a red flag.
 */
async function fetchUnmappedGuards(): Promise<UnmappedGuard[]> {
  // Both reads are fully paged: with the 1,000-row cap most candidate_units
  // rows went missing and mapped staff were flagged as "unmapped".
  const [candRows, mapRows] = await Promise.all([
    fetchAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("candidates" as never)
        .select(
          "id,full_name,employee_code,candidate_code,role_key,status,non_billable,unit_id,is_enabled",
        )
        .eq("status", "active")
        .is("unit_id", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    fetchAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("candidate_units" as never)
        .select("id,candidate_id")
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);

  const mapped = new Set(mapRows.map((m) => String(m.candidate_id ?? "")));

  return candRows
    .filter(
      (c) =>
        c.is_enabled !== false &&
        !c.non_billable &&
        !EXCLUDED_ROLE_KEYS.has(String(c.role_key ?? "")) &&
        !String(c.unit_id ?? "") &&
        !mapped.has(String(c.id)),
    )
    .map((c) => ({
      id: String(c.id),
      name: String(c.full_name ?? "—"),
      code: (c.employee_code as string | null) ?? (c.candidate_code as string | null) ?? null,
      role: String(c.role_key ?? "—").replace(/_/g, " "),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function useUnmappedGuards() {
  return useQuery({ queryKey: ["admin", "unmapped-guards"], queryFn: fetchUnmappedGuards });
}

/**
 * Deployment shortfall tone rule (shared by dashboard + client contracts):
 *  - fully covered            → neutral / emerald
 *  - shortfall up to 5%       → orange (amber)
 *  - shortfall greater than 5% → red (destructive)
 */
export function shortfallTone(committed: number, actual: number): "ok" | "warning" | "destructive" {
  if (committed <= 0) return "ok";
  if (actual >= committed) return "ok";
  const deltaPct = ((committed - actual) / committed) * 100;
  return deltaPct > 5 ? "destructive" : "warning";
}

function VarianceChip({ committed, actual }: { committed: number; actual: number }) {
  const diff = actual - committed;
  const t = shortfallTone(committed, actual);
  const tone =
    diff > 0
      ? "bg-amber-500/10 text-amber-600 border-amber-500/25"
      : t === "destructive"
        ? "bg-destructive/10 text-destructive border-destructive/25"
        : t === "warning"
          ? "bg-amber-500/10 text-amber-600 border-amber-500/25"
          : "bg-emerald-500/10 text-emerald-600 border-emerald-500/25";
  return (
    <span
      className={cn(
        "inline-flex min-w-[52px] items-center justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        tone,
      )}
    >
      {diff > 0 ? `+${diff}` : diff}
    </span>
  );
}

function Tile({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  icon: typeof Users;
  tone?: "accent" | "success" | "warning" | "destructive";
}) {
  return (
    <div
      className={cn(
        "dashboard-summary-tile flex min-w-0 flex-col rounded-2xl border p-3",
        tone === "success"
          ? "border-emerald-500/40 bg-emerald-500/10"
          : tone === "warning"
            ? "border-amber-500/40 bg-amber-500/10"
            : tone === "destructive"
              ? "border-destructive/40 bg-destructive/10"
              : "border-border bg-background/60",
      )}
    >
      <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon
          className={cn(
            "h-3.5 w-3.5",
            tone === "accent" && "text-primary",
            tone === "success" && "text-emerald-600",
            tone === "warning" && "text-amber-500",
            tone === "destructive" && "text-destructive",
          )}
        />
        <TileNumber variant="label" className="dashboard-tile-title">
          {label}
        </TileNumber>
      </div>
      <TileNumber
        className={cn(
          "mt-auto text-xl font-semibold tabular-nums",
          tone === "success" && "text-emerald-600",
          tone === "warning" && "text-amber-600",
          tone === "destructive" && "text-destructive",
        )}
      >
        {value}
      </TileNumber>
    </div>
  );
}

export function WorkforceCoverageCard() {
  const { data: rows = [], isLoading } = useWorkforceCoverage();
  const { data: unmapped = [] } = useUnmappedGuards();
  const [open, setOpen] = useState(false);
  const [unmappedOpen, setUnmappedOpen] = useState(false);

  const totals = useMemo(() => {
    const committed = rows.reduce((s, r) => s + r.committed, 0);
    const actual = rows.reduce((s, r) => s + r.actual, 0);
    const shortUnits = rows.filter((r) => r.actual < r.committed).length;
    return {
      committed,
      actual,
      gap: actual - committed,
      shortUnits,
      coverage: committed > 0 ? Math.round((actual / committed) * 100) : 0,
      tone: shortfallTone(committed, actual),
    };
  }, [rows]);

  return (
    <div className="mb-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Deployment
          </div>
          <h2 className="text-base font-semibold">Committed vs Actual Workforce</h2>
          <p className="text-xs text-muted-foreground">
            Contracted headcount across active client contracts against employees actually mapped to
            those units.
          </p>
        </div>
        <Button
          variant="outline"
          className="h-9 rounded-lg"
          onClick={() => setOpen(true)}
          disabled={isLoading}
        >
          View full deployment charter
        </Button>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Tile label="Committed" value={totals.committed} icon={Users} tone="accent" />
        <Tile
          label="Actual deployed"
          value={totals.actual}
          icon={UserCheck}
          tone={totals.tone === "ok" ? "success" : totals.tone}
        />
        <Tile
          label="Variance"
          value={totals.gap > 0 ? `+${totals.gap}` : totals.gap}
          icon={TrendingDown}
          tone={totals.gap > 0 ? "warning" : totals.tone === "ok" ? "success" : totals.tone}
        />
        <Tile
          label="Coverage"
          value={`${totals.coverage}%`}
          icon={Gauge}
          tone={totals.tone === "ok" ? "success" : totals.tone}
        />
        <button
          type="button"
          onClick={() => unmapped.length && setUnmappedOpen(true)}
          className="text-left"
          aria-label="View unmapped employees"
        >
          <Tile
            label="Unmapped staff"
            value={unmapped.length}
            icon={AlertTriangle}
            tone={unmapped.length > 0 ? "destructive" : "success"}
          />
        </button>
      </div>

      {totals.shortUnits > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          <span className="font-semibold text-destructive">{totals.shortUnits}</span> unit(s)
          currently under-deployed against contract.
        </p>
      )}

      {unmapped.length > 0 && (
        <button
          type="button"
          onClick={() => setUnmappedOpen(true)}
          className="mt-2 flex w-full items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-left text-xs font-medium text-destructive"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <span className="font-bold tabular-nums">{unmapped.length}</span> active employee(s) are
            not mapped to any unit — they are paid but deployed nowhere.
          </span>
        </button>
      )}

      <UnmappedGuardsDialog open={unmappedOpen} onOpenChange={setUnmappedOpen} rows={unmapped} />

      <DeploymentCharterDialog open={open} onOpenChange={setOpen} rows={rows} />
    </div>
  );
}

function DeploymentCharterDialog({
  open,
  onOpenChange,
  rows,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  rows: UnitCoverage[];
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return rows;
    return rankBySearch(rows, q, (r) => [r.unitName, r.orgName, r.contractCode]);
  }, [deferredQuery, rows]);

  const paged = usePaged(filtered, `${query}|${rows.length}`);

  const totals = useMemo(
    () => ({
      committed: filtered.reduce((s, r) => s + r.committed, 0),
      actual: filtered.reduce((s, r) => s + r.actual, 0),
    }),
    [filtered],
  );

  const exportCsv = () => {
    const data = filtered.flatMap((r) =>
      r.lines.map((l) => ({
        Contract: r.contractCode,
        Status: "Active",
        Organisation: r.orgName,
        Unit: r.unitName,
        Designation: l.role,
        Committed: l.committed,
        Actual: l.actual,
        Variance: l.actual - l.committed,
      })),
    );
    downloadCsv("deployment-charter", data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-4xl overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>Deployment charter</DialogTitle>
          <DialogDescription>Planned versus deployed staff.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 px-3 pt-3 sm:px-5 sm:pt-4">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              className="h-9 rounded-lg pl-9"
            />
          </div>
          <div className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground tabular-nums">{totals.committed}</span>{" "}
            committed ·{" "}
            <span className="font-semibold text-foreground tabular-nums">{totals.actual}</span>{" "}
            deployed
          </div>
          <Button variant="outline" className="h-9 rounded-lg" onClick={exportCsv}>
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 pb-5 pt-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No active contracts match this search.
            </div>
          ) : (
            <div className="space-y-2">
              {paged.pageRows.map((r) => {
                const isOpen = !!expanded[r.contractId];
                return (
                  <div
                    key={r.contractId}
                    className="overflow-hidden rounded-xl border border-border bg-background/50"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((p) => ({ ...p, [r.contractId]: !p[r.contractId] }))
                      }
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50"
                    >
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-180",
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold">{r.unitName}</span>
                          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-600">
                            Active
                          </span>
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {r.orgName} · {r.contractCode}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-sm tabular-nums">
                        <div className="text-right">
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            Committed
                          </div>
                          <div className="font-semibold">{r.committed}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            Actual
                          </div>
                          <div
                            className={cn(
                              "font-semibold",
                              shortfallTone(r.committed, r.actual) === "destructive" &&
                                "text-destructive",
                              shortfallTone(r.committed, r.actual) === "warning" &&
                                "text-amber-600",
                            )}
                          >
                            {r.actual}
                          </div>
                        </div>
                        <VarianceChip committed={r.committed} actual={r.actual} />
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-border bg-muted/30 px-3 py-2">
                        {r.lines.length === 0 ? (
                          <p className="py-2 text-xs text-muted-foreground">
                            No staffing lines on this contract.
                          </p>
                        ) : (
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                <th className="py-1 text-left font-medium">Designation</th>
                                <th className="py-1 text-right font-medium">Committed</th>
                                <th className="py-1 text-right font-medium">Actual</th>
                                <th className="py-1 text-right font-medium">Variance</th>
                              </tr>
                            </thead>
                            <tbody>
                              {r.lines.map((l) => (
                                <tr key={l.role} className="border-t border-border/60">
                                  <td className="py-1.5 pr-2">{l.role}</td>
                                  <td className="py-1.5 text-right tabular-nums">{l.committed}</td>
                                  <td
                                    className={cn(
                                      "py-1.5 text-right tabular-nums",
                                      shortfallTone(l.committed, l.actual) === "destructive" &&
                                        "font-semibold text-destructive",
                                      shortfallTone(l.committed, l.actual) === "warning" &&
                                        "font-semibold text-amber-600",
                                    )}
                                  >
                                    {l.actual}
                                  </td>

                                  <td className="py-1.5 text-right">
                                    <VarianceChip committed={l.committed} actual={l.actual} />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <Pager
            page={paged.page}
            pageCount={paged.pageCount}
            from={paged.from}
            to={paged.to}
            total={paged.total}
            onPage={paged.setPage}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UnmappedGuardsDialog({
  open,
  onOpenChange,
  rows,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  rows: UnmappedGuard[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] max-w-lg overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" /> Employees not mapped to any unit
          </DialogTitle>
          <DialogDescription>
            These active, billable employees have no primary unit and no reliever mapping. Map them
            to a unit so attendance, payroll and billing line up.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] overflow-y-auto px-5 py-3">
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Everyone is mapped to a unit.
            </p>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-destructive/30">
              {rows.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{g.name}</div>
                    <div className="truncate text-[11px] capitalize text-muted-foreground">
                      {g.code ? `${g.code} · ` : ""}
                      {g.role}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-destructive">
                    No unit
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
