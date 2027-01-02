import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { formatDate } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { TileNumber } from "@/components/TileNumber";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { cleanDbError, inr, moneySummary, PLACE_LABEL, useCanViewCosts, type PlaceType } from "@/lib/inventory-api";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/inventory/money")({
  head: () => ({ meta: [{ title: "Uniform money — Radiant" }] }),
  component: MoneyPage,
});

type Period = "this_month" | "last_month" | "custom";
const PERIOD_LABEL: Record<Period, string> = { this_month: "This month", last_month: "Last month", custom: "Pick dates" };

const isoDay = (d: Date) => {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

function periodDates(p: Period, from: string, to: string): { from: string; to: string } {
  const now = new Date();
  if (p === "this_month") return { from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDay(now) };
  if (p === "last_month") return { from: isoDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: isoDay(new Date(now.getFullYear(), now.getMonth(), 0)) };
  return { from, to };
}

const GIVER_LABEL: Record<string, string> = { warehouse: "HQ counter", branch: "Branch", field_officer: "Field officer" };

type Tab = "branch" | "giver" | "employee" | "costs";
const TAB_LABEL: Record<Tab, string> = { branch: "By branch", giver: "By giver", employee: "By employee", costs: "Transport & other" };

type CostEntry = { id: string; entry_date: string; kind: "transport" | "other"; amount: number; note: string; branch_id: string | null; ref_type: string };

function MoneyPage() {
  const canCosts = useCanViewCosts();
  if (!canCosts) {
    return (
      <div className="space-y-4">
        <PageHeader title="Money" crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]} />
        <section className="flex min-w-0 items-start gap-3 rounded-[var(--r-card)] bg-card p-5">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h2 className="text-base font-medium">You need the Money permission</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Purchase prices, cost and profit are shown only to people given “Money” for Uniform Manager in Access Control.
            </p>
            <Button asChild variant="outline" className="mt-3 rounded-full"><Link to="/admin/inventory">Back to Uniform Manager</Link></Button>
          </div>
        </section>
      </div>
    );
  }
  return <MoneyInner />;
}

function MoneyInner() {
  const hasSession = useHasSupabaseSession();
  const qc = useQueryClient();
  const [period, setPeriod] = useSessionState<Period>("admin.inventory.money:period", "this_month");
  const [customFrom, setCustomFrom] = useSessionState("admin.inventory.money:from", () => isoDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [customTo, setCustomTo] = useSessionState("admin.inventory.money:to", () => isoDay(new Date()));
  const [tab, setTab] = useSessionState<Tab>("admin.inventory.money:tab", "branch");
  const [q, setQ] = useSessionState("admin.inventory.money:q", "");
  const dq = useDeferredValue(q);
  const { from, to } = periodDates(period, customFrom, customTo);

  const sumQ = useQuery({
    queryKey: ["inv", "money", from, to],
    enabled: hasSession && !!from && !!to,
    queryFn: () => moneySummary(from, to),
  });
  const m = sumQ.data;

  const { data: branches = [] } = useQuery({
    queryKey: ["inv", "branches-names"],
    enabled: hasSession,
    queryFn: async () => {
      const { data } = await supabase.from("branches" as never).select("id,name,code").order("name");
      return (data as unknown as { id: string; name: string; code: string | null }[]) ?? [];
    },
  });
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.code ? `${b.code} – ${b.name}` : b.name])), [branches]);

  const entriesQ = useQuery({
    queryKey: ["inv", "cost-entries", from, to],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_cost_entries" as never)
        .select("id,entry_date,kind,amount,note,branch_id,ref_type")
        .gte("entry_date", from)
        .lte("entry_date", to)
        .order("entry_date", { ascending: false })
        .limit(500);
      if (error) throw new Error(cleanDbError(error.message));
      return (data as unknown as CostEntry[]) ?? [];
    },
  });
  const entries = entriesQ.data ?? [];

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["inv", "money"] });
    void qc.invalidateQueries({ queryKey: ["inv", "cost-entries"] });
  };

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("inv_cost_entries" as never).delete().eq("id", id);
      if (error) throw new Error(cleanDbError(error.message));
    },
    onSuccess: () => { toast.success("Removed"); refresh(); },
    onError: (e: unknown) => toast.error(errorText(e, "Could not remove")),
  });

  const branchRows = useMemo(() => (m?.by_branch ?? []).filter((r) => matchesSearch(dq, [r.name])), [m, dq]);
  const giverRows = useMemo(() => (m?.by_giver ?? []).filter((r) => matchesSearch(dq, [r.name, GIVER_LABEL[r.type]])), [m, dq]);
  const employeeRows = useMemo(() => (m?.by_employee ?? []).filter((r) => matchesSearch(dq, [r.name])), [m, dq]);
  const costRows = useMemo(
    () => rankBySearch(entries, dq, (e) => [e.note, e.kind, e.branch_id ? branchName.get(e.branch_id) : ""]),
    [entries, dq, branchName],
  );
  const branchPg = usePagination(branchRows, 50);
  const giverPg = usePagination(giverRows, 50);
  const employeePg = usePagination(employeeRows, 50);
  const costPg = usePagination(costRows, 50);

  const counts: Record<Tab, number> = { branch: branchRows.length, giver: giverRows.length, employee: employeeRows.length, costs: costRows.length };
  const stockValue = m?.stock_value ?? {};
  const stockPlaces = (["warehouse", "branch", "field_officer", "guard", "defective"] as PlaceType[]).filter((k) => stockValue[k] != null);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Money"
        description={`${PERIOD_LABEL[period]} · ${formatDate(from)} to ${formatDate(to)}`}
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        kpis={
          <>
            <PageStat label="Bought" value={inr(m?.purchase_cost)} sub={`${Number(m?.purchased_qty ?? 0).toLocaleString("en-IN")} pieces delivered`} />
            <PageStat label="Charged to staff" value={inr(m?.issue_value)} sub={`${Number(m?.issued_qty ?? 0).toLocaleString("en-IN")} pieces given`} />
            <PageStat label="Cost of what was given" value={inr(m?.cost_of_issued)} sub={`Transport + other ${inr(Number(m?.transport ?? 0) + Number(m?.other ?? 0))}`} />
            <PageStat label="Profit" value={inr(m?.margin)} tone={Number(m?.margin ?? 0) < 0 ? "destructive" : "success"} sub="Charged − cost − transport − other" />
          </>
        }
      />

      {/* Period picker */}
      <section className="flex min-w-0 flex-wrap items-end gap-2 rounded-[var(--r-card)] bg-card p-4">
        <div className="scrollbar-hide flex min-w-0 gap-1 overflow-x-auto rounded-full bg-secondary p-1" role="tablist" aria-label="Period">
          {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              data-no-pill
              onClick={() => setPeriod(p)}
              className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] transition-colors ${period === p ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {PERIOD_LABEL[p]}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <>
            <label className="grid gap-1 text-xs text-muted-foreground">From
              <Input type="date" className="h-10 w-full sm:w-40" value={customFrom} max={customTo} onChange={(e) => e.target.value && setCustomFrom(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">To
              <Input type="date" className="h-10 w-full sm:w-40" value={customTo} min={customFrom} onChange={(e) => e.target.value && setCustomTo(e.target.value)} />
            </label>
          </>
        )}
        {m && (
          <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 pb-2 text-[13px] text-muted-foreground sm:ml-auto">
            <span>Transport <strong className="font-medium text-foreground tabular-nums">{inr(m.transport)}</strong></span>
            <span>Other <strong className="font-medium text-foreground tabular-nums">{inr(m.other)}</strong></span>
            <span>Sent back to vendor <strong className="font-medium text-foreground tabular-nums">{inr(m.vendor_returns)}</strong></span>
          </div>
        )}
        {sumQ.isFetching && <Loader2 className="mb-2 h-4 w-4 animate-spin text-muted-foreground" />}
        {sumQ.isError && <span className="text-sm text-destructive">{(sumQ.error as Error).message}</span>}
      </section>

      {/* Stock value by place (today, at purchase cost) */}
      {stockPlaces.length > 0 && (
        <section className="min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
          <h2 className="text-base font-medium">Stock value today</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">At purchase cost, by place.</p>
          <div className="mt-3 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 lg:grid-cols-5">
            {stockPlaces.map((k) => (
              <div key={k} className="flex min-h-[76px] min-w-0 flex-col justify-between rounded-2xl border border-border p-3">
                <span className="truncate text-[12px] text-muted-foreground">{PLACE_LABEL[k]}</span>
                <TileNumber className="font-display text-xl font-semibold tabular-nums">{inr(stockValue[k])}</TileNumber>
              </div>
            ))}
          </div>
        </section>
      )}

      <AddCostForm branches={branches} onSaved={refresh} />

      <RegisterCard
        title={TAB_LABEL[tab]}
        subtitle={tab === "costs" ? "Transport and other costs entered for this period." : tab === "employee" ? "Top 200 employees by value given." : "Charged to staff, cost and profit."}
        tabs={<RegisterTabs label="View" items={(Object.keys(TAB_LABEL) as Tab[]).map((t) => ({ value: t, label: TAB_LABEL[t], count: counts[t] }))} value={tab} onChange={(v) => setTab(v as Tab)} />}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search…" />}
        count={`${counts[tab].toLocaleString("en-IN")} rows`}
      >
        {tab === "branch" && (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Branch</th>
                  <th className="px-5 py-3.5 text-right font-medium">Charged</th>
                  <th className="px-5 py-3.5 text-right font-medium">Cost</th>
                  <th className="px-5 py-3.5 text-right font-medium">Transport</th>
                  <th className="px-5 py-3.5 text-right font-medium">Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {branchPg.pageRows.map((r) => (
                  <tr key={r.id ?? "none"}>
                    <td className="px-5 py-3" data-label="Branch"><RegisterNameCell name={r.name} /></td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Charged">{inr(r.issue_value)}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Cost">{inr(r.cost)}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Transport">{inr(r.transport)}</td>
                    <td className={`px-5 py-3 text-right font-medium tabular-nums ${r.margin < 0 ? "text-destructive" : ""}`} data-label="Profit">{inr(r.margin)}</td>
                  </tr>
                ))}
                {!branchRows.length && <EmptyRow cols={5} loading={sumQ.isLoading} />}
              </tbody>
            </table>
            <DataPagination {...branchPg} label="branches" />
          </>
        )}
        {tab === "giver" && (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Given by</th>
                  <th className="px-5 py-3.5 text-right font-medium">Pieces</th>
                  <th className="px-5 py-3.5 text-right font-medium">Charged</th>
                  <th className="px-5 py-3.5 text-right font-medium">Cost</th>
                  <th className="px-5 py-3.5 text-right font-medium">Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {giverPg.pageRows.map((r) => (
                  <tr key={`${r.type}:${r.id}`}>
                    <td className="px-5 py-3" data-label="Given by"><RegisterNameCell name={r.name ?? "—"} secondary={GIVER_LABEL[r.type] ?? r.type} /></td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Pieces">{Number(r.qty).toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Charged">{inr(r.issue_value)}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Cost">{inr(r.cost)}</td>
                    <td className={`px-5 py-3 text-right font-medium tabular-nums ${r.margin < 0 ? "text-destructive" : ""}`} data-label="Profit">{inr(r.margin)}</td>
                  </tr>
                ))}
                {!giverRows.length && <EmptyRow cols={5} loading={sumQ.isLoading} />}
              </tbody>
            </table>
            <DataPagination {...giverPg} label="givers" />
          </>
        )}
        {tab === "employee" && (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Employee</th>
                  <th className="px-5 py-3.5 text-right font-medium">Pieces</th>
                  <th className="px-5 py-3.5 text-right font-medium">Charged</th>
                  <th className="px-5 py-3.5 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {employeePg.pageRows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3" data-label="Employee"><RegisterNameCell name={r.name ?? "—"} /></td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Pieces">{Number(r.qty).toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Charged">{inr(r.issue_value)}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Cost">{inr(r.cost)}</td>
                  </tr>
                ))}
                {!employeeRows.length && <EmptyRow cols={4} loading={sumQ.isLoading} />}
              </tbody>
            </table>
            <DataPagination {...employeePg} label="employees" />
          </>
        )}
        {tab === "costs" && (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Note</th>
                  <th className="px-5 py-3.5 font-medium">Date</th>
                  <th className="px-5 py-3.5 font-medium">Branch</th>
                  <th className="px-5 py-3.5 text-right font-medium">Amount</th>
                  <th className="px-5 py-3.5" data-col="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {costPg.pageRows.map((e) => (
                  <tr key={e.id}>
                    <td className="px-5 py-3" data-label="Note">
                      <RegisterNameCell name={e.note || (e.kind === "transport" ? "Transport" : "Other cost")} secondary={`${e.kind === "transport" ? "Transport" : "Other"}${e.ref_type ? ` · from ${e.ref_type === "po" ? "purchase order" : e.ref_type}` : ""}`} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs" data-label="Date">{e.entry_date}</td>
                    <td className="px-5 py-3 text-xs" data-label="Branch">{e.branch_id ? branchName.get(e.branch_id) ?? "—" : "—"}</td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums" data-label="Amount">{inr(e.amount)}</td>
                    <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Remove cost"
                        title="Remove"
                        disabled={del.isPending}
                        onClick={async () => { if (await confirmAction({ title: "Remove this cost?", description: `${inr(e.amount)} ${e.kind} cost will be removed.`, confirmText: "Remove", destructive: true })) del.mutate(e.id); }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
                {!costRows.length && <EmptyRow cols={5} loading={entriesQ.isLoading} />}
              </tbody>
            </table>
            <DataPagination {...costPg} label="costs" />
          </>
        )}
      </RegisterCard>
    </div>
  );
}

function EmptyRow({ cols, loading }: { cols: number; loading: boolean }) {
  return (
    <tr><td colSpan={cols} className="px-5 py-8 text-center text-muted-foreground" data-label="">{loading ? "Loading…" : "Nothing in this period."}</td></tr>
  );
}

function AddCostForm({ branches, onSaved }: { branches: { id: string; name: string; code: string | null }[]; onSaved: () => void }) {
  const [date, setDate] = useState(() => isoDay(new Date()));
  const [kind, setKind] = useState<"transport" | "other">("transport");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [branchId, setBranchId] = useState("none");
  const mut = useMutation({
    mutationFn: async () => {
      const amt = Number(amount);
      if (!Number.isFinite(amt) || amt <= 0) throw new Error("Type the amount");
      const { error } = await supabase.from("inv_cost_entries" as never).insert({
        entry_date: date, kind, amount: amt, note: note.trim(), branch_id: branchId === "none" ? null : branchId,
      } as never);
      if (error) throw new Error(cleanDbError(error.message));
    },
    onSuccess: () => {
      toast.success("Cost added");
      setAmount("");
      setNote("");
      onSaved();
    },
    onError: (e: unknown) => toast.error(errorText(e, "Could not add")),
  });
  return (
    <section className="min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      <h2 className="text-base font-medium">Add transport / other cost</h2>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:items-end md:grid-cols-3 xl:grid-cols-[150px_150px_140px_minmax(0,1fr)_200px_auto]">
        <div className="grid gap-1">
          <Label htmlFor="cost-date" className="text-xs text-muted-foreground">Date</Label>
          <Input id="cost-date" type="date" className="h-10" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label className="text-xs text-muted-foreground">Kind</Label>
          <Select value={kind} onValueChange={(v) => setKind(v as "transport" | "other")}>
            <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="transport">Transport</SelectItem>
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="cost-amount" className="text-xs text-muted-foreground">Amount (₹)</Label>
          <Input id="cost-amount" type="number" min="0" inputMode="decimal" className="h-10" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="cost-note" className="text-xs text-muted-foreground">Note</Label>
          <Input id="cost-note" className="h-10" placeholder="e.g. Tempo to Pune branch" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label className="text-xs text-muted-foreground">Branch (optional)</Label>
          <Select value={branchId} onValueChange={setBranchId}>
            <SelectTrigger className="h-10 [&>span]:truncate"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No branch</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.code ? `${b.code} – ${b.name}` : b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button className="h-10 rounded-full" disabled={mut.isPending || !(Number(amount) > 0) || !date} onClick={() => mut.mutate()}>
          {mut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Add
        </Button>
      </div>
    </section>
  );
}
