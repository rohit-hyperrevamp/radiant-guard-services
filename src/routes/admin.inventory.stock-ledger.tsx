import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import {
  holderSummary, inr, movementLabel, PLACE_LABEL, productName, tracking, useCanViewCosts,
  type HolderSummaryRow, type PlaceType,
} from "@/lib/inventory-api";

export const Route = createFileRoute("/admin/inventory/stock-ledger")({
  head: () => ({ meta: [{ title: "Who got what — Radiant" }] }),
  component: WhoGotWhatPage,
});

type Tab = "all" | "branch" | "field_officer" | "guard";
const TAB_LABEL: Record<Tab, string> = {
  all: "All movements",
  branch: "By branch",
  field_officer: "By field officer",
  guard: "By employee",
};
const PAGE = 100;

const isoDay = (d: Date) => {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};
const fmtWhen = (s: string | null) =>
  s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

type HolderFilter = { type: PlaceType; id: string; name: string } | null;

function WhoGotWhatPage() {
  const hasSession = useHasSupabaseSession();
  const canCosts = useCanViewCosts();
  const [from, setFrom] = useSessionState("admin.inventory.stock-ledger:from", () => isoDay(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useSessionState("admin.inventory.stock-ledger:to", () => isoDay(new Date()));
  const [tab, setTab] = useSessionState<Tab>("admin.inventory.stock-ledger:tab", "all");
  const [holder, setHolder] = useSessionState<HolderFilter>("admin.inventory.stock-ledger:holder", null);
  const [page, setPage] = useSessionState("admin.inventory.stock-ledger:page", 0);
  const [q, setQ] = useSessionState("admin.inventory.stock-ledger:q", "");
  const dq = useDeferredValue(q);

  const moves = useQuery({
    queryKey: ["inv", "tracking", from, to, holder?.type ?? null, holder?.id ?? null, page],
    enabled: hasSession && tab === "all",
    placeholderData: keepPreviousData,
    queryFn: () => tracking({ from, to, holder_type: holder?.type ?? null, holder_id: holder?.id ?? null, limit: PAGE, offset: page * PAGE }),
  });
  const rows = moves.data?.rows ?? [];
  const total = moves.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE));
  const showValue = rows.some((r) => r.value != null);

  const summary = useQuery({
    queryKey: ["inv", "holder-summary", tab, from, to],
    enabled: hasSession && tab !== "all",
    queryFn: () => holderSummary(tab as PlaceType, from, to),
  });
  const summaryRows = useMemo(
    () => (summary.data ?? []).filter((r) => matchesSearch(dq, [r.name])),
    [summary.data, dq],
  );
  const pg = usePagination<HolderSummaryRow>(summaryRows, 50);

  const totals = useMemo(() => {
    const s = summary.data ?? [];
    return {
      received: s.reduce((a, r) => a + Number(r.received), 0),
      sent: s.reduce((a, r) => a + Number(r.sent), 0),
      onHand: s.reduce((a, r) => a + Number(r.on_hand), 0),
    };
  }, [summary.data]);

  const changeDates = (f: string, t: string) => { setFrom(f); setTo(t); setPage(0); };
  const pickHolder = (type: PlaceType, r: HolderSummaryRow) => {
    setHolder({ type, id: r.id, name: r.name ?? PLACE_LABEL[type] });
    setPage(0);
    setTab("all");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Who got what"
        description="Every piece that moved, and who holds what now."
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        actions={
          <Button asChild variant="outline" className="rounded-full">
            <Link to="/admin/inventory/stock">Stock</Link>
          </Button>
        }
        kpis={
          tab === "all" ? (
            <>
              <PageStat label="Movements" value={total.toLocaleString("en-IN")} sub={holder ? holder.name : "All places"} />
            </>
          ) : (
            <>
              <PageStat label="Received" value={totals.received.toLocaleString("en-IN")} sub="Pieces in this period" />
              <PageStat label="Sent / given" value={totals.sent.toLocaleString("en-IN")} sub="Pieces in this period" />
              <PageStat label="Holding now" value={totals.onHand.toLocaleString("en-IN")} sub={TAB_LABEL[tab]} />
            </>
          )
        }
      />

      <RegisterCard
        title={TAB_LABEL[tab]}
        subtitle={tab === "all" ? "Newest first." : "Tap a row to see its movements."}
        tabs={
          <RegisterTabs
            label="View"
            items={(Object.keys(TAB_LABEL) as Tab[]).map((t) => ({ value: t, label: TAB_LABEL[t], count: t === "all" ? total : t === tab ? summaryRows.length : null }))}
            value={tab}
            onChange={(v) => { setTab(v as Tab); setPage(0); }}
          />
        }
        filters={
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              From
              <Input type="date" className="h-10 w-full sm:w-40" value={from} max={to} onChange={(e) => e.target.value && changeDates(e.target.value, to)} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              To
              <Input type="date" className="h-10 w-full sm:w-40" value={to} min={from} onChange={(e) => e.target.value && changeDates(from, e.target.value)} />
            </label>
            {tab === "all" && holder && (
              <Button variant="outline" className="h-10 rounded-full" onClick={() => { setHolder(null); setPage(0); }}>
                {PLACE_LABEL[holder.type]}: {holder.name}<X className="h-4 w-4" />
              </Button>
            )}
          </div>
        }
        search={tab === "all" ? undefined : <RegisterSearch value={q} onChange={setQ} placeholder="Search name…" />}
        count={tab === "all" ? `${total.toLocaleString("en-IN")} movements` : `${summaryRows.length.toLocaleString("en-IN")} rows`}
      >
        {tab === "all" ? (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">When</th>
                  <th className="px-5 py-3.5 font-medium">What happened</th>
                  <th className="px-5 py-3.5 font-medium">Place</th>
                  <th className="px-5 py-3.5 font-medium">Item</th>
                  <th className="px-5 py-3.5 text-right font-medium">Qty</th>
                  <th className="px-5 py-3.5 font-medium">Document</th>
                  {showValue && <th className="px-5 py-3.5 text-right font-medium">Value</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground" data-label="When">{fmtWhen(r.at)}</td>
                    <td className="px-5 py-3" data-label="What happened">{movementLabel(r.type)}</td>
                    <td className="px-5 py-3" data-label="Place">
                      <RegisterNameCell name={r.place ?? PLACE_LABEL[r.place_type] ?? "—"} secondary={PLACE_LABEL[r.place_type]} />
                    </td>
                    <td className="px-5 py-3" data-label="Item">
                      {productName(r.item_name, r.colour)}
                      {r.size_value && <span className="text-muted-foreground"> · {r.size_value}</span>}
                    </td>
                    <td className={`px-5 py-3 text-right font-medium tabular-nums ${Number(r.qty) < 0 ? "text-destructive" : "text-success"}`} data-label="Qty">
                      {Number(r.qty) > 0 ? "+" : ""}{Number(r.qty).toLocaleString("en-IN")}
                    </td>
                    <td className="px-5 py-3 text-xs" data-label="Document">{r.document || "—"}</td>
                    {showValue && <td className="px-5 py-3 text-right tabular-nums" data-label="Value">{r.value != null ? inr(r.value) : "—"}</td>}
                  </tr>
                ))}
                {!rows.length && (
                  <tr><td colSpan={showValue ? 7 : 6} className="px-5 py-8 text-center text-muted-foreground" data-label="">
                    {moves.isLoading ? "Loading…" : moves.isError ? (moves.error as Error).message : "Nothing moved in these dates."}
                  </td></tr>
                )}
              </tbody>
            </table>
            {total > PAGE && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 text-[13px] text-muted-foreground">
                <span className="tabular-nums">{(page * PAGE + 1).toLocaleString("en-IN")}–{Math.min(total, (page + 1) * PAGE).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" aria-label="Previous page" disabled={page === 0 || moves.isFetching} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                  <span className="px-2 tabular-nums">{page + 1} / {pageCount}</span>
                  <Button variant="outline" size="icon" aria-label="Next page" disabled={page + 1 >= pageCount || moves.isFetching} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Name</th>
                  <th className="px-5 py-3.5 text-right font-medium">Received</th>
                  <th className="px-5 py-3.5 text-right font-medium">{tab === "guard" ? "Returned" : "Sent / given"}</th>
                  <th className="px-5 py-3.5 text-right font-medium">Holding now</th>
                  {canCosts && <th className="px-5 py-3.5 text-right font-medium">Value received</th>}
                  {canCosts && <th className="px-5 py-3.5 text-right font-medium">Value held</th>}
                  <th className="px-5 py-3.5 font-medium">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pg.pageRows.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => pickHolder(tab as PlaceType, r)}>
                    <td className="px-5 py-3" data-label="Name"><RegisterNameCell name={r.name ?? "—"} /></td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Received">{Number(r.received).toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label={tab === "guard" ? "Returned" : "Sent / given"}>{Number(r.sent).toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums" data-label="Holding now">{Number(r.on_hand).toLocaleString("en-IN")}</td>
                    {canCosts && <td className="px-5 py-3 text-right tabular-nums" data-label="Value received">{r.value_received != null ? inr(r.value_received) : "—"}</td>}
                    {canCosts && <td className="px-5 py-3 text-right tabular-nums" data-label="Value held">{r.value_on_hand != null ? inr(r.value_on_hand) : "—"}</td>}
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground" data-label="Last activity">{fmtWhen(r.last_at)}</td>
                  </tr>
                ))}
                {!summaryRows.length && (
                  <tr><td colSpan={canCosts ? 7 : 5} className="px-5 py-8 text-center text-muted-foreground" data-label="">
                    {summary.isLoading ? "Loading…" : summary.isError ? (summary.error as Error).message : "Nothing to show."}
                  </td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...pg} label="rows" />
          </>
        )}
      </RegisterCard>
    </div>
  );
}
