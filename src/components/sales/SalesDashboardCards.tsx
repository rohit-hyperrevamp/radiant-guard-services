// Main-dashboard cards for Sales: leadership's team view (dashboard::w_sales, needs view_all)
// and a rep's own "today" card (dashboard::w_sales_mine). Each renders nothing when empty.
import { useMemo } from "react";
import { CardInfo } from "@/components/WhyHint";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BellRing, Handshake } from "lucide-react";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { crmRpc, fetchLeads, fetchQuotes, fmtDate, inr, QK, type CrmQuote } from "@/lib/crm";
import type { CardKey } from "@/lib/card-help";
import { closingLabel, staleReasons, type ClosingDeal } from "@/lib/crm-insights";
import { cn } from "@/lib/utils";
import { AcknowledgeButton, useCrmMe, useMyOpenAlerts, useStages } from "@/components/sales/sales-ui";

function Shell({ eyebrow, title, badge, help, children }: { eyebrow: string; help: CardKey; title: string; badge?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><Handshake className="h-5 w-5" /></span>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</div>
          <h2 className="text-base font-bold text-foreground">{title}<CardInfo k={help} /></h2>
        </div>
        {badge && <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">{badge}</span>}
      </div>
      {children}
    </section>
  );
}

function useSalesData(enabled: boolean) {
  const session = useHasSupabaseSession();
  const leads = useQuery({ queryKey: QK.leads, queryFn: fetchLeads, enabled: session && enabled, staleTime: 2 * 60_000 });
  const quotes = useQuery({ queryKey: QK.quotes, queryFn: () => fetchQuotes(), enabled: session && enabled, staleTime: 2 * 60_000 });
  return { leads: leads.data ?? [], quotes: quotes.data ?? [], ready: !!leads.data };
}

/** Leadership: open pipeline, won this month, and the leads that need a push. */
export function SalesTeamCard() {
  const me = useCrmMe();
  const viewAll = !!me.data?.view_all;
  const stages = useStages();
  const { leads, quotes, ready } = useSalesData(viewAll);
  const s = useMemo(() => {
    const byLead = new Map<string, CrmQuote[]>();
    for (const q of quotes) byLead.set(q.lead_id, [...(byLead.get(q.lead_id) ?? []), q]);
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    let open = 0, openValue = 0, won = 0, wonValue = 0, stale = 0;
    for (const l of leads) {
      const st = stages.byKey.get(l.stage_key);
      if (st?.is_won && l.won_at && new Date(l.won_at).getTime() >= monthStart) { won++; wonValue += Number(l.estimated_monthly_value || 0); }
      if (st && !st.is_won && !st.is_lost) {
        open++; openValue += Number(l.estimated_monthly_value || 0);
        if (staleReasons(l, st, byLead.get(l.id) ?? [], null).length) stale++;
      }
    }
    return { open, openValue, won, wonValue, stale };
  }, [leads, quotes, stages.byKey]);
  if (!viewAll || !ready || leads.length === 0) return null;
  const tile = (label: string, value: React.ReactNode, sub?: string, search?: Record<string, string>) => (
    <Link to="/admin/sales/prospects" search={search ?? {}} className="rounded-2xl bg-secondary/60 p-3 transition-colors hover:bg-secondary">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-display text-lg font-medium tabular-nums text-foreground">{value}</div>
      {sub && <div className="truncate text-[11px] text-muted-foreground">{sub}</div>}
    </Link>
  );
  return (
    <Shell help="sales" eyebrow="Sales" title="Sales team" badge={`${s.open} open`}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {tile("Open prospects", s.open, `${inr(s.openValue)} / month`, { tab: "pipeline" })}
        {tile("Won this month", s.won, `${inr(s.wonValue)} / month`, { tab: "won" })}
        {tile("Need attention", s.stale, "Open the list to alert reps", { tab: "attention" })}
      </div>
      <Link to="/admin/sales/dashboard" className="mt-3 inline-block text-sm font-medium text-primary">Rep leaderboard →</Link>
    </Shell>
  );
}

const CLOSING_TONE = {
  won: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", wait: "bg-amber-500/15 text-amber-800 dark:text-amber-200",
  act: "bg-primary/10 text-primary", lost: "bg-destructive/10 text-destructive",
} as const;

/** Deals the client accepted: won or not yet, and what each one waits on. `mine` = only the signed-in person's own. */
export function ClosingDealsCard({ mine }: { mine?: boolean }) {
  const me = useCrmMe();
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["crm", "closing-deals"], queryFn: () => crmRpc<ClosingDeal[]>("crm_closing_deals"),
    enabled: session && !!me.data?.can_crm, refetchInterval: 60_000,
  });
  const rows = (q.data ?? []).filter((d) => !mine || d.owner_id === me.data?.candidate_id);
  if (!me.data || rows.length === 0) return null;
  const won = rows.filter((d) => d.state === "won").length;
  return (
    <Shell help="sales_closing" eyebrow="Sales" title={mine ? "My clients: won or not yet" : "Clients: won or not yet"} badge={`${won} won`}>
      <ul className="divide-y divide-border/60">
        {rows.slice(0, 12).map((d) => {
          const s = closingLabel(d);
          return (
            <li key={d.lead_id}>
              <Link to="/admin/sales/prospects/$leadId" params={{ leadId: d.lead_id }} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:text-primary">
                <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", CLOSING_TONE[s.tone])}>{s.badge}</span>
                <span className="min-w-0 flex-1 truncate font-medium" title={d.company_name}>{d.company_name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{inr(Number(d.monthly_value) || 0)} / month</span>
                <span className="w-full truncate text-xs text-muted-foreground" title={d.details_left.length ? d.details_left.join(", ") : s.text}>
                  {d.owner_name && (!mine || d.state === "won") ? `${d.state === "won" ? "Won by " : ""}${d.owner_name} · ` : ""}{s.text}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

/** A rep's day: follow-ups due today or late, and leadership alerts to acknowledge. */
export function MySalesCard() {
  const me = useCrmMe();
  const myId = me.data?.candidate_id ?? null;
  const { leads, ready } = useSalesData(!!me.data?.can_crm);
  const stages = useStages();
  const { mine: alerts } = useMyOpenAlerts();
  const due = useMemo(() => {
    const end = new Date(); end.setHours(23, 59, 59, 999);
    return leads.filter((l) => {
      const st = stages.byKey.get(l.stage_key);
      return l.owner_id === myId && st && !st.is_won && !st.is_lost && l.next_follow_up_at && new Date(l.next_follow_up_at) <= end;
    }).sort((a, b) => a.next_follow_up_at!.localeCompare(b.next_follow_up_at!));
  }, [leads, stages.byKey, myId]);
  if (!myId || !ready || (due.length === 0 && alerts.length === 0)) return null;
  return (
    <Shell help="sales_mine" eyebrow="Sales" title="My follow-ups today" badge={`${due.length} due`}>
      {alerts.length > 0 && (
        <ul className="mb-2 space-y-2">
          {alerts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-sm">
              <BellRing className="h-4 w-4 shrink-0 text-amber-600" />
              <Link to="/admin/sales/prospects/$leadId" params={{ leadId: a.lead_id }} className="min-w-0 flex-1">
                <span className="font-medium">{a.company_name ?? "Prospect"}</span> — {a.message}
              </Link>
              <AcknowledgeButton alert={a} />
            </li>
          ))}
        </ul>
      )}
      <ul className="divide-y divide-border/60">
        {due.slice(0, 8).map((l) => {
          const late = new Date(l.next_follow_up_at!) < new Date(new Date().setHours(0, 0, 0, 0));
          return (
            <li key={l.id}>
              <Link to="/admin/sales/prospects/$leadId" params={{ leadId: l.id }} className="flex items-center justify-between gap-3 py-2 text-sm hover:text-primary">
                <span className="min-w-0 truncate"><span className="font-medium">{l.company_name}</span>{l.contact_name ? ` · ${l.contact_name}` : ""}</span>
                <span className={late ? "shrink-0 text-xs text-destructive" : "shrink-0 text-xs text-muted-foreground"}>{late ? "Late · " : ""}{fmtDate(l.next_follow_up_at, true)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}
