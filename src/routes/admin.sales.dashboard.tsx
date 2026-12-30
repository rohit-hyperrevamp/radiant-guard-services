import { useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Waves } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { BarList, CardGrid, DashCard, HeroBento, HeroGaugeCard, KpiTile, SignatureCard } from "@/components/ModuleDashKit";
import { NEGATIVE, SlitBar, WaveChart } from "@/components/viz/Viz";
import { Button } from "@/components/ui/button";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { crmRpc, fetchActivitiesSince, fetchLeads, fetchQuotes, inr, latestQuoteByLead, leadProbability, QK, QUOTE_LABEL, stageTone, type CrmQuote } from "@/lib/crm";
import { ALERT_TEXT, repPerformance, staleReasons, type RepStats } from "@/lib/crm-insights";
import { AcknowledgeButton, useCrmMe, useMyOpenAlerts, useStages } from "@/components/sales/sales-ui";
import { cn } from "@/lib/utils";
import { ClosedDeals } from "@/components/sales/ClosedDeals";
import { ClosingDealsCard } from "@/components/sales/SalesDashboardCards";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/sales/dashboard")({
  head: () => ({
    meta: [
      { title: "Sales Dashboard — Radiant" },
      { name: "description", content: "Sales funnel, rep performance and leads that need attention." },
      { property: "og:title", content: "Sales Dashboard — Radiant" },
      { property: "og:description", content: "Sales funnel, rep performance and leads that need attention." },
    ],
  }),
  component: SalesDashboard,
});

const to = "/admin/sales/prospects";

function SalesDashboard() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const me = useCrmMe();
  const viewAll = !!me.data?.view_all;
  const stagesAll = useStages();
  const stages = stagesAll.active;
  const leadsQ = useQuery({ queryKey: QK.leads, queryFn: fetchLeads, enabled: session });
  const quotesQ = useQuery({ queryKey: QK.quotes, queryFn: () => fetchQuotes(), enabled: session });
  const since = useMemo(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - 5, 1).toISOString(); }, []);
  const actsQ = useQuery({ queryKey: [...QK.recentActivities, since], queryFn: () => fetchActivitiesSince(since), enabled: session });
  const { mine: myAlerts } = useMyOpenAlerts();
  const leads = leadsQ.data ?? [];
  const quotes = quotesQ.data ?? [];
  const now = Date.now();

  const quotesByLead = useMemo(() => {
    const m = new Map<string, CrmQuote[]>();
    for (const x of quotes) m.set(x.lead_id, [...(m.get(x.lead_id) ?? []), x]);
    return m;
  }, [quotes]);
  const ownerName = useMemo(() => new Map(leads.filter((l) => l.owner_id).map((l) => [l.owner_id!, l.owner_name || "—"])), [leads]);
  const perf = useMemo(() => repPerformance(leads, stagesAll.all, actsQ.data ?? []), [leads, stagesAll.all, actsQ.data]);
  const myStats = me.data?.candidate_id ? perf.get(me.data.candidate_id) : undefined;

  const stats = useMemo(() => {
    const stageOf = stagesAll.byKey;
    const byStage = new Map<string, { count: number; value: number }>();
    for (const s of stages) byStage.set(s.key, { count: 0, value: 0 });
    let open = 0, openValue = 0, weighted = 0, wonMonth = 0, lostMonth = 0, wonValueMonth = 0;
    const ms = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const bySource = new Map<string, number>();
    const attention: { lead: (typeof leads)[number]; reason: ReturnType<typeof staleReasons>[number] }[] = [];
    for (const l of leads) {
      const st = stageOf.get(l.stage_key);
      const b = byStage.get(l.stage_key);
      if (b) { b.count++; b.value += Number(l.estimated_monthly_value || 0); }
      const isOpen = st ? !st.is_won && !st.is_lost : true;
      if (isOpen) {
        open++;
        openValue += Number(l.estimated_monthly_value || 0);
        weighted += Number(l.estimated_monthly_value || 0) * leadProbability(l, stages) / 100;
        const why = staleReasons(l, st, quotesByLead.get(l.id) ?? [], null, now);
        if (why[0]) attention.push({ lead: l, reason: why[0] });
      }
      if (st?.is_won && l.won_at && new Date(l.won_at).getTime() >= ms) { wonMonth++; wonValueMonth += Number(l.estimated_monthly_value || 0); }
      if (st?.is_lost && l.lost_at && new Date(l.lost_at).getTime() >= ms) lostMonth++;
      bySource.set(l.source || "Unknown", (bySource.get(l.source || "Unknown") ?? 0) + 1);
    }
    attention.sort((a, b) => b.reason.days - a.reason.days);
    const funnel = stages.filter((s) => !s.is_lost);
    const reached = funnel.map((s) => ({
      stage: s,
      count: leads.filter((l) => { const ls = stageOf.get(l.stage_key); return ls && !ls.is_lost && ls.sort_order >= s.sort_order; }).length,
    }));
    const winRate = wonMonth + lostMonth > 0 ? Math.round((wonMonth / (wonMonth + lostMonth)) * 100) : 0;
    return { byStage, open, openValue, weighted, wonMonth, lostMonth, wonValueMonth, bySource, attention, reached, winRate };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages, stagesAll.byKey, leads, quotesByLead]);

  // Same rule as the Prospects "Proposal" filter: each prospect's newest proposal version.
  const latestQuotes = useMemo(() => [...latestQuoteByLead(quotes).values()], [quotes]);
  const quoteCount = (s: CrmQuote["status"]) => latestQuotes.filter((q) => q.status === s).length;
  const alert = useMutation({
    mutationFn: (a: (typeof stats.attention)[number]) => crmRpc("crm_alert_rep", { _lead: a.lead.id, _kind: a.reason.kind, _message: ALERT_TEXT[a.reason.kind] }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Alert sent to the rep"); },
    onError: (e) => toast.error(errorText(e, "Could not alert")),
  });
  const loading = leadsQ.isLoading || stagesAll.isLoading;
  const maxStage = Math.max(1, ...stages.map((st) => stats.byStage.get(st.key)?.count ?? 0));
  const leaderboard = [...perf.values()].filter((r) => ownerName.has(r.repId)).sort((a, b) => b.wonValue.month - a.wonValue.month || b.won.month - a.won.month || b.calls.month - a.calls.month);

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Sales Dashboard"
        description={viewAll ? "The whole team's funnel, who is doing what, and what needs a push." : "Your funnel and your numbers."}
        crumbs={[{ label: "Sales & Marketing" }, { label: "Dashboard" }]}
        actions={<Button asChild><Link to={to} search={{}}>Open leads</Link></Button>}
      />

      {myAlerts.length > 0 && (
        <DashCard title={`Alerts from leadership (${myAlerts.length})`}>
          <ul className="divide-y divide-border">
            {myAlerts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <BellRing className="h-4 w-4 text-amber-600" />
                <Link to="/admin/sales/prospects/$leadId" params={{ leadId: a.lead_id }} className="min-w-0 flex-1 hover:text-primary">
                  <span className="font-medium">{a.company_name ?? "Prospect"}</span> — {a.message}
                </Link>
                <AcknowledgeButton alert={a} />
              </li>
            ))}
          </ul>
        </DashCard>
      )}

      <HeroBento
        hero={
          <HeroGaugeCard
            title="Win rate · this month"
            subtitle="Won ÷ (won + lost) this month"
            value={stats.winRate}
            max={100}
            loading={loading}
            gaugeLabel={stats.wonMonth + stats.lostMonth > 0 ? `${stats.wonMonth} won of ${stats.wonMonth + stats.lostMonth} decided` : "Nothing decided yet this month"}
            caption={`${inr(stats.wonValueMonth)} / month won`}
            to={to}
            facts={[
              { label: "Won this month", value: stats.wonMonth, tone: "good" },
              { label: "Lost this month", value: stats.lostMonth, tone: stats.lostMonth > 0 ? "bad" : undefined },
              { label: "Waiting on client", value: quoteCount("sent"), to: "/admin/sales/prospects", search: { tab: "all", proposal: "sent" } },
              { label: "Accepted proposals", value: quoteCount("signed"), to: "/admin/sales/prospects", search: { tab: "all", proposal: "signed" } },
            ]}
          />
        }
      >
        <KpiTile tone="ink" label="Open leads" sub={`${inr(stats.openValue)} / month`} value={stats.open} to={to} search={{ tab: "pipeline" }} />
        <KpiTile tone="brand" label="Likely value / month" sub="Open value × stage chance" value={inr(stats.weighted)}
          ring={stats.openValue > 0 ? { value: stats.weighted, max: stats.openValue, label: "Of open" } : undefined} />
        <KpiTile tone="good" label="Won value · month" sub={`${stats.wonMonth} won this month`} value={inr(stats.wonValueMonth)} />
        <KpiTile tone={stats.attention.length > 0 ? "bad" : "plain"} label="Need attention" sub="Late follow-ups, no reply, not sent" value={stats.attention.length} to={to} search={{ tab: "attention" }} />
      </HeroBento>

      <ClosingDealsCard mine={!viewAll} />

      {myStats && <MyNumbers s={myStats} />}

      {viewAll && (
        <CardGrid>
          <DashCard title="Rep leaderboard · this month" subtitle="Won value, deals won and calls logged">
            {leaderboard.length === 0 ? <p className="text-sm text-muted-foreground">No rep activity yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-[11px] text-muted-foreground">
                    <tr><th className="py-1.5 pr-2 font-medium">Rep</th><th className="px-2 font-medium">Calls</th><th className="px-2 font-medium">New</th><th className="px-2 font-medium">Won</th><th className="pl-2 text-right font-medium">Value</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {leaderboard.map((r, i) => (
                      <tr key={r.repId}>
                        <td data-label="Rep" className="max-w-[9rem] py-2 pr-2 sm:max-w-none"><span className="flex min-w-0 items-baseline"><span className="mr-1.5 shrink-0 text-xs text-muted-foreground">{i + 1}.</span><span className="truncate" title={ownerName.get(r.repId) ?? undefined}>{ownerName.get(r.repId)}</span></span></td>
                        <td data-label="Calls" className="px-2 tabular-nums">{r.calls.month}<span className="text-xs text-muted-foreground"> / {r.calls.lastMonth}</span></td>
                        <td data-label="New" className="px-2 tabular-nums">{r.created.month}</td>
                        <td data-label="Won" className="px-2 tabular-nums">{r.won.month}</td>
                        <td data-label="Value" className="pl-2 text-right tabular-nums">{inr(r.wonValue.month)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-muted-foreground">Calls: this month / last month.</p>
              </div>
            )}
          </DashCard>
          <DashCard title={`Needs attention (${stats.attention.length})`} subtitle="Send the rep an alert; they acknowledge it on the prospect">
            {stats.attention.length === 0 ? <p className="text-sm text-muted-foreground">Everything is moving.</p> : (
              <ul className="max-h-96 divide-y divide-border overflow-y-auto">
                {stats.attention.slice(0, 25).map((a) => (
                  <li key={a.lead.id} className="flex items-center gap-2 py-2 text-sm">
                    <Link to="/admin/sales/prospects/$leadId" params={{ leadId: a.lead.id }} className="min-w-0 flex-1 hover:text-primary">
                      <span className="block truncate font-medium">{a.lead.company_name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{a.lead.owner_name || "No owner"} · {a.reason.label}</span>
                    </Link>
                    {a.lead.owner_id && a.lead.owner_id !== me.data?.candidate_id && (
                      <Button size="sm" variant="outline" className="h-8 shrink-0 rounded-full" disabled={alert.isPending} onClick={() => alert.mutate(a)}>
                        <BellRing className="mr-1 h-3.5 w-3.5" /> Alert
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </DashCard>
        </CardGrid>
      )}

      <SignatureCard
        title="Funnel"
        subtitle="Leads that reached at least each stage · click a stage to open it"
        icon={Waves}
        empty={loading ? "Loading leads…" : stats.reached.length === 0 ? "No stages set up yet." : undefined}
        chart={<WaveChart series={stats.reached.map((r) => ({ label: r.stage.label, value: r.count }))} className="h-[140px] sm:h-[220px]" />}
        side
        legend={stats.reached.map((r, i) => {
          const prev = i > 0 ? stats.reached[i - 1].count : r.count;
          const conv = prev > 0 ? Math.round((r.count / prev) * 100) : 0;
          return { label: r.stage.label, value: r.count, display: i > 0 ? `${r.count} · ${conv}%` : r.count, to, search: { stage: r.stage.key, tab: "all" } };
        })}
      />

      <DashCard title="Stages" subtitle="Leads and monthly value at each stage">
        <div className="flex flex-wrap gap-2 [&>*]:min-w-0 [&>*]:flex-[1_1_140px]">
          {stages.map((st) => {
            const b = stats.byStage.get(st.key) ?? { count: 0, value: 0 };
            return (
              <Link key={st.key} to={to} search={{ stage: st.key, tab: "all" }} className="flex min-w-0 flex-col rounded-[var(--r-inner)] bg-secondary/60 p-3 transition-colors hover:bg-secondary">
                <span className={cn("inline-flex max-w-full self-start truncate rounded-full px-2 py-0.5 text-[11px] font-medium", stageTone(st))}>{st.label}</span>
                <div className="mt-2 font-display text-xl font-medium tabular-nums text-foreground">{b.count}</div>
                <div className="truncate text-xs text-muted-foreground">{inr(b.value)} / mo</div>
                <SlitBar className="mt-2" value={b.count} max={maxStage} segments={14} height={7} color={st.is_lost ? NEGATIVE : st.is_won ? "var(--success)" : undefined} />
              </Link>
            );
          })}
        </div>
      </DashCard>

      <ClosedDeals viewAll={viewAll} />

      <CardGrid>
        <DashCard title="Proposals">
          <div className="grid grid-cols-2 gap-2">
            {(["draft", "sent", "changes", "signed"] as const).map((k) => (
              <Link key={k} to="/admin/sales/prospects" search={{ tab: "all", proposal: k }} className="rounded-[var(--r-inner)] bg-secondary/60 p-3 transition-colors hover:bg-secondary">
                <div className="break-words text-xs leading-snug text-muted-foreground">{QUOTE_LABEL[k]}</div>
                <div className={cn("font-display text-lg font-medium tabular-nums", k === "signed" ? "text-success" : k === "changes" ? "text-warning" : "text-foreground")}>{quoteCount(k)}</div>
              </Link>
            ))}
          </div>
        </DashCard>
        <DashCard title="Where leads come from">
          <BarList
            rows={[...stats.bySource.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, display: value }))}
            max={Math.max(1, ...stats.bySource.values())}
            total={leads.length}
            showPct={false}
            empty="No leads yet."
          />
        </DashCard>
      </CardGrid>
      {(leadsQ.error || actsQ.error) && <p className="text-sm text-destructive">{String((leadsQ.error || actsQ.error) as Error)}</p>}
    </div>
  );
}

function MyNumbers({ s }: { s: RepStats }) {
  const row = (label: string, v: { today: number; month: number; lastMonth: number }) => (
    <div className="rounded-[var(--r-inner)] bg-secondary/60 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-baseline gap-3 tabular-nums">
        <span className="font-display text-xl font-medium text-foreground">{v.month}</span>
        <span className="text-xs text-muted-foreground">today {v.today} · last month {v.lastMonth}</span>
      </div>
    </div>
  );
  return (
    <DashCard title="My numbers · this month" subtitle={s.conversion == null ? "Nothing closed yet" : `Conversion ${s.conversion}% (won ÷ closed)`}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {row("Calls & meetings", s.calls)}
        {row("New leads", s.created)}
        {row("Deals won", s.won)}
        <div className="rounded-[var(--r-inner)] bg-secondary/60 p-3">
          <div className="text-xs text-muted-foreground">Won value / month</div>
          <div className="mt-1 flex items-baseline gap-3 tabular-nums">
            <span className="font-display text-xl font-medium text-foreground">{inr(s.wonValue.month)}</span>
            <span className="text-xs text-muted-foreground">last month {inr(s.wonValue.lastMonth)}</span>
          </div>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Open leads: {s.openLeads}. Last 6 months: {s.history.map((h) => `${h.month.slice(5)} ${h.won}`).join(" · ")} won.</p>
    </DashCard>
  );
}

