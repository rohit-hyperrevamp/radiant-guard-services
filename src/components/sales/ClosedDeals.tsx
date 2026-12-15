// Closed deals (owner 15-Dec): who closed which client, in which month, for how much a month. Rows come from
// crm_deal_wins (written by leadership approval in crm_apply_deal). Leadership (sales_marketing::view_all) sees
// everyone; a sales person sees their own. Month picker + "By person" totals + the deal list.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { DashCard } from "@/components/ModuleDashKit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate, inr } from "@/lib/crm";

const db = supabase as unknown as { from: (t: string) => any };

export type DealWin = {
  id: string; lead_id: string; lead_code: string | null; company_name: string; closed_by: string | null; closed_by_name: string;
  closed_month: string; won_at: string; monthly_value: number; sites: number; people: number; approved_by_name: string;
};

const monthLabel = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

/** Per-person totals for one month (or all), biggest monthly value first. */
export function closersOf(rows: DealWin[]) {
  const by = new Map<string, { name: string; deals: number; value: number; people: number }>();
  for (const r of rows) {
    const k = r.closed_by ?? r.closed_by_name;
    const t = by.get(k) ?? { name: r.closed_by_name || "—", deals: 0, value: 0, people: 0 };
    t.deals += 1; t.value += Number(r.monthly_value) || 0; t.people += r.people || 0;
    by.set(k, t);
  }
  return [...by.values()].sort((a, b) => b.value - a.value || b.deals - a.deals);
}

export function ClosedDeals({ viewAll }: { viewAll: boolean }) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["crm", "deal-wins"], enabled: session,
    queryFn: async (): Promise<DealWin[]> => {
      const { data, error } = await db.from("crm_deal_wins").select("*").order("won_at", { ascending: false }).limit(1000);
      if (error) throw new Error(error.message);
      return (data ?? []) as DealWin[];
    },
  });
  const all = useMemo(() => q.data ?? [], [q.data]);
  const months = useMemo(() => [...new Set(all.map((r) => r.closed_month.slice(0, 7)))], [all]);
  const [month, setMonth] = useState<string>("all");
  const rows = month === "all" ? all : all.filter((r) => r.closed_month.startsWith(month));
  const people = closersOf(rows);
  const total = rows.reduce((t, r) => t + (Number(r.monthly_value) || 0), 0);

  return (
    <DashCard title={viewAll ? "Deals closed — by sales person" : "My closed deals"}
      subtitle="Recorded when leadership approves a deal: who closed it, the client, monthly value and month">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger className="h-9 w-auto min-w-[12rem] rounded-full text-sm" aria-label="Month"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All months</SelectItem>
            {months.map((m) => <SelectItem key={m} value={m}>{monthLabel(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">{rows.length} {rows.length === 1 ? "deal" : "deals"} · <b className="text-foreground">{inr(total)}</b> / month</span>
      </div>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No deals closed {month === "all" ? "yet" : "in this month"}.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          {viewAll ? (
            <ol className="space-y-1.5">
              {people.map((p, i) => (
                <li key={p.name + i} className="flex items-center gap-3 rounded-[var(--r-inner)] bg-secondary/60 px-3 py-2">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{i === 0 ? <Trophy className="h-3.5 w-3.5" /> : i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.name}</span>
                    <span className="block text-xs text-muted-foreground">{p.deals} {p.deals === 1 ? "deal" : "deals"} · {p.people} people</span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{inr(p.value)}</span>
                </li>
              ))}
            </ol>
          ) : null}
          <div className={viewAll ? "" : "lg:col-span-2"}>
            <table className="ios-table w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1.5">Client</th><th>Closed by</th><th>Won on</th><th className="text-right">Monthly value</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td data-label="Client" className="py-2">
                      <Link to="/admin/sales/prospects/$leadId" params={{ leadId: r.lead_id }} className="font-medium hover:text-primary">{r.company_name}</Link>
                      <div className="text-xs text-muted-foreground">{[r.lead_code, r.sites ? `${r.sites} ${r.sites === 1 ? "site" : "sites"}` : "", r.people ? `${r.people} people` : ""].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td data-label="Closed by">{r.closed_by_name || "—"}</td>
                    <td data-label="Won on">{fmtDate(r.won_at)}{r.approved_by_name ? <div className="text-xs text-muted-foreground">approved by {r.approved_by_name}</div> : null}</td>
                    <td data-label="Monthly value" className="text-right font-medium tabular-nums">{inr(Number(r.monthly_value) || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </DashCard>
  );
}
