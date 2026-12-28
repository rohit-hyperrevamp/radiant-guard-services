import { useDeferredValue, useMemo, useState } from "react";
import { Navigate, createFileRoute } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ClientView } from "@/components/sales/ClientView";
import { SalesViewToggle } from "@/components/sales/SalesViewToggle";
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate } from "@/lib/crm";
import { cn } from "@/lib/utils";

export type ClientUnitRow = {
  unit_id: string; unit_code: string | null; unit_name: string | null; customer_name: string | null; state: string | null;
  contract_count: number; contract_id: string; contract_code: string | null; contract_status: string;
  start_date: string | null; end_date: string | null; headcount: number; roles: number;
  payroll_window_id: string | null; payroll_window_label: string | null;
};

type Tab = "active" | "expired" | "all";

export const Route = createFileRoute("/admin/sales/clients/")({
  head: () => ({ meta: [{ title: "Clients — Radiant Sales" }, { name: "description", content: "Every client contract with its billing and salary rates." }] }),
  component: ClientsPage,
});

async function fetchClientUnits(): Promise<ClientUnitRow[]> {
  const out: ClientUnitRow[] = [];
  // The API returns at most 1,000 rows per call: page through every client site.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabase.rpc as unknown as (fn: string) => { range: (a: number, b: number) => Promise<{ data: ClientUnitRow[] | null; error: { message: string } | null }> })("crm_client_units").range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const STATUS_TONE: Record<string, string> = {
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  expired: "bg-muted text-muted-foreground",
  inactive: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function ClientsPage() {
  // Clients and Contracts are one list for Contracts viewers (owner 15-Dec).
  const { can, isSuperAdmin, isLoading } = useCurrentPermissions();
  if (!isLoading && (isSuperAdmin || can("contracts"))) return <Navigate to="/admin/contracts/client-contracts" replace />;
  return <ClientsList />;
}

function ClientsList() {
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["crm", "client-units"], queryFn: fetchClientUnits, enabled: session, staleTime: 5 * 60_000 });
  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.sales.clients:temporary", false);
  const temporaryIds = useTemporaryClientIds();
  const allRows = q.data;
  const rows = useMemo(() => pickTemporary(allRows ?? [], onlyTemporary, temporaryIds, (r) => r.unit_id), [allRows, onlyTemporary, temporaryIds]);
  const temporaryCount = useMemo(() => (allRows ?? []).filter((r) => temporaryIds.has(r.unit_id)).length, [allRows, temporaryIds]);
  const [tab, setTab] = useSessionState<Tab>("admin.sales.clients:tab", "active");
  const [search, setSearch] = useSessionState("admin.sales.clients:q", "");
  const dq = useDeferredValue(search);
  const [win, setWin] = useSessionState("admin.sales.clients:window", "all");
  const windows = useMemo(() => {
    const m = new Map<string, { label: string; n: number }>();
    for (const r of rows) {
      if (!inTab(r, tab)) continue;
      const k = r.payroll_window_id ?? "none";
      const e = m.get(k) ?? { label: r.payroll_window_label ?? "No payroll window", n: 0 };
      e.n += 1;
      m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label, "en", { numeric: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, tab]);

  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const in60 = new Date(Date.now() + 330 * 60_000 + 60 * 86400000).toISOString().slice(0, 10);
  const inTab = (r: ClientUnitRow, t: Tab) => t === "all" || (t === "active" ? r.contract_status === "active" : r.contract_status !== "active");
  const filtered = useMemo(
    () => rankBySearch(rows.filter((r) => inTab(r, tab) && (win === "all" || (r.payroll_window_id ?? "none") === win)), dq, (r) => [r.unit_code, r.unit_name, r.contract_code, r.customer_name, r.state], (r) => (r.contract_status === "active" ? 0 : 1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, tab, dq, win],
  );
  const pg = usePagination(filtered, 20);
  const active = rows.filter((r) => r.contract_status === "active");
  const renewals = active.filter((r) => r.end_date && r.end_date >= today && r.end_date <= in60);
  // Row / View opens the client in a pop-up (blurred background), like the employee record view.
  const [viewing, setViewing] = useState<ClientUnitRow | null>(null);
  const open = (r: ClientUnitRow) => setViewing(r);

  return (
    <div>
      <PageHeader
        eyebrow="Sales & Marketing"
        title="Clients"
        description="Every client contract — open one to see its billing and salary rates, proofs and rate timeline."
        crumbs={[{ label: "Sales & Marketing" }, { label: "Clients" }]}
        kpis={
          <>
            <PageStat label="Active clients" value={active.length.toLocaleString("en-IN")} onClick={() => setTab("active")} active={tab === "active"} />
            <PageStat label="People deployed" value={active.reduce((t, r) => t + (r.headcount || 0), 0).toLocaleString("en-IN")} sub="agreed strength, active contracts" />
            <PageStat label="Renewals in 60 days" value={renewals.length} tone="warning" />
            <PageStat label="All client sites" value={rows.length.toLocaleString("en-IN")} onClick={() => setTab("all")} active={tab === "all"} />
          </>
        }
      />
      <SalesViewToggle active="clients" />
      <RegisterCard
        title="Clients"
        subtitle="Read-only view of the contracts. Edit asks leadership first."
        tabs={
          <RegisterTabs label="Contract status" value={tab} onChange={(v) => setTab(v as Tab)} items={[
            { value: "active", label: "Active", count: active.length },
            { value: "expired", label: "Expired / inactive", count: rows.length - active.length },
            { value: "all", label: "All", count: rows.length },
          ]} />
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
          <TemporaryClientsToggle on={onlyTemporary} count={temporaryCount} onChange={setOnlyTemporary} />
          <select
            className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm sm:max-w-xs"
            value={win}
            onChange={(e) => setWin(e.target.value)}
            aria-label="Payroll window"
          >
            <option value="all">All payroll windows</option>
            {windows.map(([id, w]) => <option key={id} value={id}>{w.label} ({w.n})</option>)}
          </select>
          </div>
        }
        search={<RegisterSearch value={search} onChange={setSearch} placeholder="Search client, code, contract, state…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "client" : "clients"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Contract</th>
                <th className="px-5 py-3.5 font-medium">Period</th>
                <th className="px-5 py-3.5 font-medium">Strength</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((r) => (
                <tr key={r.unit_id} className="cursor-pointer hover:bg-secondary/70" onClick={() => open(r)}>
                  <td data-label="Client" className="px-5 py-3">
                    <RegisterNameCell name={r.unit_name ?? r.unit_code ?? "Client"} secondary={[r.unit_code, r.customer_name, r.state].filter(Boolean).join(" · ")} />
                  </td>
                  <td data-label="Contract" className="px-5 py-3">
                    <div className="font-mono text-xs">{r.contract_code ?? "—"}</div>
                    {r.contract_count > 1 ? <div className="text-[11px] text-muted-foreground">{r.contract_count} contracts</div> : null}
                  </td>
                  <td data-label="Period" className="px-5 py-3 text-xs tabular-nums">{fmtDate(r.start_date)} → {fmtDate(r.end_date)}{r.payroll_window_label ? <div className="text-[11px] text-muted-foreground">Payroll {r.payroll_window_label}</div> : null}</td>
                  <td data-label="Strength" className="px-5 py-3 tabular-nums">{r.headcount} <span className="text-xs text-muted-foreground">· {r.roles} {r.roles === 1 ? "designation" : "designations"}</span></td>
                  <td data-label="Status" className="px-5 py-3">
                    <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium capitalize", STATUS_TONE[r.contract_status] ?? STATUS_TONE.inactive)}>{r.contract_status}</span>
                  </td>
                  <td data-label="Actions" data-col="actions" className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => open(r)}><Eye className="mr-1 h-3.5 w-3.5" /> View</Button>
                  </td>
                </tr>
              ))}
              {!q.isLoading && filtered.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">No clients here.</td></tr>}
              {q.isLoading && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {q.error && <tr><td colSpan={6} className="px-5 py-10 text-center text-destructive">{(q.error as Error).message}</td></tr>}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} label="clients" />
      </RegisterCard>
      <Dialog open={!!viewing} onOpenChange={(o) => { if (!o) setViewing(null); }}>
        <DialogContent data-record-view="">
          <DialogTitle className="sr-only">{viewing?.unit_name ?? "Client"}</DialogTitle>
          {viewing ? <ClientView unitId={viewing.unit_id} initialName={viewing.unit_name ?? undefined} onBack={() => setViewing(null)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
