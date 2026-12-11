import { useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/PageHeader";
import { RingDial } from "@/components/Gauge";
import { BarList, CardGrid, DashCard, HeroBento, HeroGaugeCard, KpiTile } from "@/components/ModuleDashKit";
import { fetchLeads, fetchQuotes, fetchStages, inr, leadProbability, QK, stageTone } from "@/lib/crm";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/admin/sales/dashboard")({
  head: () => ({
    meta: [
      { title: "Sales Dashboard — Radiant" },
      { name: "description", content: "Sales funnel health: stage counts, pipeline value, conversions and follow-ups." },
      { property: "og:title", content: "Sales Dashboard — Radiant" },
      { property: "og:description", content: "Sales funnel health: stage counts, pipeline value, conversions and follow-ups." },
    ],
  }),
  component: SalesDashboard,
});

function monthStart(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
}

function SalesDashboard() {
  const stagesQ = useQuery({ queryKey: QK.stages, queryFn: fetchStages });
  const leadsQ = useQuery({ queryKey: QK.leads, queryFn: fetchLeads });
  const quotesQ = useQuery({ queryKey: QK.quotes, queryFn: () => fetchQuotes() });
  const stages = stagesQ.data ?? [];
  const leads = leadsQ.data ?? [];
  const quotes = quotesQ.data ?? [];

  const stats = useMemo(() => {
    const byStage = new Map<string, { count: number; value: number }>();
    for (const s of stages) byStage.set(s.key, { count: 0, value: 0 });
    const stageOf = new Map(stages.map((s) => [s.key, s]));
    let open = 0, openValue = 0, weighted = 0, wonMonth = 0, lostMonth = 0, wonValueMonth = 0;
    const ms = monthStart();
    const today = new Date();
    const closing = { d30: 0, d60: 0, d90: 0 };
    const bySource = new Map<string, number>();
    const byOwner = new Map<string, { count: number; value: number }>();
    const overdue = [] as typeof leads;
    for (const l of leads) {
      const st = stageOf.get(l.stage_key);
      const b = byStage.get(l.stage_key);
      if (b) { b.count++; b.value += Number(l.estimated_monthly_value || 0); }
      const isOpen = st ? !st.is_won && !st.is_lost : true;
      if (isOpen) {
        open++;
        openValue += Number(l.estimated_monthly_value || 0);
        weighted += Number(l.estimated_monthly_value || 0) * leadProbability(l, stages) / 100;
        if (l.expected_close_date) {
          const days = (new Date(l.expected_close_date).getTime() - today.getTime()) / 86400000;
          if (days >= 0 && days <= 30) closing.d30++;
          if (days >= 0 && days <= 60) closing.d60++;
          if (days >= 0 && days <= 90) closing.d90++;
        }
        if (l.next_follow_up_at && new Date(l.next_follow_up_at) < today) overdue.push(l);
      }
      if (st?.is_won && l.stage_changed_at >= ms) { wonMonth++; wonValueMonth += Number(l.estimated_monthly_value || 0); }
      if (st?.is_lost && l.stage_changed_at >= ms) lostMonth++;
      const src = l.source || "Unknown";
      bySource.set(src, (bySource.get(src) ?? 0) + 1);
      const own = l.owner_name || "Unassigned";
      const o = byOwner.get(own) ?? { count: 0, value: 0 };
      o.count++; o.value += Number(l.estimated_monthly_value || 0);
      byOwner.set(own, o);
    }
    // Funnel conversion: share of leads that reached at least each stage (open funnel stages only).
    const funnel = stages.filter((s) => !s.is_lost && s.key !== "on_hold");
    const reached = funnel.map((s) => ({
      stage: s,
      count: leads.filter((l) => {
        const ls = stageOf.get(l.stage_key);
        return ls && !ls.is_lost && ls.key !== "on_hold" && ls.sort_order >= s.sort_order;
      }).length,
    }));
    const winRate = wonMonth + lostMonth > 0 ? Math.round((wonMonth / (wonMonth + lostMonth)) * 100) : 0;
    return { byStage, open, openValue, weighted, wonMonth, lostMonth, wonValueMonth, closing, bySource, byOwner, overdue, reached, winRate };
  }, [stages, leads]);

  const quoteStats = useMemo(() => {
    const c = { draft: 0, sent: 0, signed: 0, rejected: 0 };
    for (const q of quotes) c[q.status]++;
    return c;
  }, [quotes]);

  const to = "/admin/sales/prospects";
  const maxReached = Math.max(1, ...stats.reached.map((r) => r.count));

  const loading = leadsQ.isLoading || stagesQ.isLoading;
  const maxStage = Math.max(1, ...stages.map((st) => stats.byStage.get(st.key)?.count ?? 0));

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Sales Dashboard"
        description="Your sales funnel from first contact to signed contract. Tap any tile to open the matching prospects."
        crumbs={[{ label: "Sales & Marketing" }, { label: "Dashboard" }]}
        actions={<Button asChild><Link to={to} search={{}}>Open pipeline</Link></Button>}
      />

      <HeroBento
        hero={
          <HeroGaugeCard
            title="Win rate · this month"
            subtitle="Won ÷ (won + lost) this month"
            value={stats.winRate}
            max={100}
            loading={loading}
            gaugeLabel={stats.wonMonth + stats.lostMonth > 0 ? `${stats.wonMonth} won of ${stats.wonMonth + stats.lostMonth} decided` : "No decisions yet this month"}
            caption={`${inr(stats.wonValueMonth)} / month won`}
            to={to}
            facts={[
              { label: "Won this month", value: stats.wonMonth, tone: "good" },
              { label: "Lost this month", value: stats.lostMonth, tone: stats.lostMonth > 0 ? "bad" : undefined },
              { label: "Closing in 30 days", value: stats.closing.d30, to },
              { label: "Quotes signed", value: quoteStats.signed, to: "/admin/sales/quotes", search: { status: "signed" } },
            ]}
          />
        }
      >
        <KpiTile tone="ink" label="Open prospects" sub={`${inr(stats.openValue)} pipeline / month`} value={stats.open} to={to} search={{}} />
        <KpiTile
          tone="brand"
          label="Weighted / month"
          sub="Pipeline × stage probability"
          value={inr(stats.weighted)}
          ring={stats.openValue > 0 ? { value: stats.weighted, max: stats.openValue, label: "Of pipeline" } : undefined}
        />
        <KpiTile tone="good" label="Won value · month" sub={`${stats.wonMonth} won this month`} value={inr(stats.wonValueMonth)} />
        <KpiTile
          tone={stats.overdue.length > 0 ? "bad" : "plain"}
          label="Overdue follow-ups"
          sub="Open prospects past their follow-up date"
          value={stats.overdue.length}
          to={to}
          search={{ overdue: true }}
        />
      </HeroBento>

      <DashCard title="Stages" subtitle="Prospects and monthly value at each stage">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {stages.map((st) => {
            const b = stats.byStage.get(st.key) ?? { count: 0, value: 0 };
            return (
              <Link key={st.key} to={to} search={{ stage: st.key }} className="flex min-w-0 flex-col rounded-[var(--r-inner)] bg-secondary/60 p-3 transition-colors hover:bg-secondary">
                <span className={cn("inline-flex max-w-full self-start truncate rounded-full px-2 py-0.5 text-[11px] font-medium", stageTone(st))}>{st.label}</span>
                <div className="mt-2 font-display text-xl font-medium tabular-nums text-foreground">{b.count}</div>
                <div className="truncate text-xs text-muted-foreground">{inr(b.value)} / mo</div>
                <span className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--foreground)_10%,transparent)]">
                  <span className={cn("stripes block h-full rounded-full", st.is_lost ? "bg-destructive" : st.is_won ? "bg-success" : "bg-accent")} style={{ width: `${(b.count / maxStage) * 100}%` }} />
                </span>
              </Link>
            );
          })}
        </div>
      </DashCard>

      <CardGrid>
        <DashCard title="Funnel conversion" subtitle="Leads that reached at least each stage">
          <div className="space-y-3">
            {stats.reached.map((r, i) => {
              const prev = i > 0 ? stats.reached[i - 1].count : r.count;
              const conv = prev > 0 ? Math.round((r.count / prev) * 100) : 0;
              return (
                <Link key={r.stage.key} to={to} search={{ stage: r.stage.key }} className="block rounded-[10px] transition-opacity hover:opacity-80">
                  <div className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="truncate text-foreground">{r.stage.label}</span>
                    <span className="shrink-0 tabular-nums text-foreground">{r.count}{i > 0 ? <span className="text-muted-foreground"> · {conv}% from previous</span> : null}</span>
                  </div>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-secondary">
                    <div className="stripes h-full rounded-full bg-accent" style={{ width: `${(r.count / maxReached) * 100}%` }} />
                  </div>
                </Link>
              );
            })}
          </div>
        </DashCard>

        <DashCard title="Expected closures & quotes">
          <div className="grid grid-cols-3 gap-2">
            <RingStat label="Next 30 days" value={stats.closing.d30} of={stats.open} />
            <RingStat label="Next 60 days" value={stats.closing.d60} of={stats.open} />
            <RingStat label="Next 90 days" value={stats.closing.d90} of={stats.open} />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(["draft", "sent", "signed", "rejected"] as const).map((k) => (
              <Link key={k} to="/admin/sales/quotes" search={{ status: k }} className="rounded-[var(--r-inner)] bg-secondary/60 p-3 transition-colors hover:bg-secondary">
                <div className="break-words text-xs leading-snug text-muted-foreground">Quotes {k}</div>
                <div className={cn("font-display text-lg font-medium tabular-nums", k === "signed" ? "text-success" : k === "rejected" ? "text-destructive" : "text-foreground")}>{quoteStats[k]}</div>
              </Link>
            ))}
          </div>
        </DashCard>
      </CardGrid>

      <CardGrid>
        <DashCard title="By source">
          <Breakdown rows={[...stats.bySource.entries()].map(([k, v]) => ({ label: k, value: v }))} />
        </DashCard>
        <DashCard title="By owner">
          <Breakdown rows={[...stats.byOwner.entries()].map(([k, v]) => ({ label: k, value: v.count, sub: inr(v.value) }))} />
        </DashCard>
        <DashCard
          title={`Overdue follow-ups (${stats.overdue.length})`}
          right={<Button asChild variant="link" size="sm" className="h-auto p-0"><Link to={to} search={{ overdue: true }}>View all</Link></Button>}
        >
          {stats.overdue.length === 0 ? (
            <p className="text-sm text-muted-foreground">No overdue follow-ups.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto">
              {stats.overdue.slice(0, 10).map((l) => (
                <li key={l.id}>
                  <Link to="/admin/sales/prospects/$leadId" params={{ leadId: l.id }} className="flex items-center justify-between gap-3 py-2 text-sm text-foreground hover:text-primary">
                    <span className="min-w-0 truncate"><span className="mr-2 font-mono text-xs text-muted-foreground">{l.lead_code}</span>{l.company_name}</span>
                    <span className="shrink-0 text-xs text-destructive">{new Date(l.next_follow_up_at!).toLocaleDateString("en-IN")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </DashCard>
      </CardGrid>
      {(leadsQ.error || stagesQ.error) && (
        <p className="text-sm text-destructive">{String((leadsQ.error || stagesQ.error) as Error)}</p>
      )}
    </div>
  );
}

function RingStat({ label, value, of }: { label: string; value: number; of: number }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 rounded-[var(--r-inner)] bg-secondary/60 p-3 text-center">
      <RingDial value={value} max={Math.max(1, of)} display={value} size={58} thickness={7} />
      <div className="break-words text-xs leading-snug text-muted-foreground">{label}</div>
    </div>
  );
}

function Breakdown({ rows }: { rows: { label: string; value: number; sub?: string }[] }) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const total = sorted.reduce((t, r) => t + r.value, 0);
  return (
    <BarList
      rows={sorted.map((r) => ({ label: r.label, value: r.value, display: r.sub ? `${r.value} · ${r.sub}` : r.value }))}
      max={Math.max(1, ...sorted.map((r) => r.value))}
      total={total}
      showPct={false}
      empty="No prospects yet."
    />
  );
}
