import { useMemo } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CalendarClock, UserPlus } from "lucide-react";
import { BarList, CardGrid, DashCard, HeroBento, HeroGaugeCard, KpiTile } from "@/components/ModuleDashKit";
import { ACCENT_TILE_BG, type Accent } from "@/components/tile-theme";

const STAGE_ACCENTS: Accent[] = ["sky", "cyan", "violet", "indigo", "amber", "emerald"];
import { PageHeader } from "@/components/PageHeader";
import { PendingTracker } from "@/components/PendingTracker";
import { Button } from "@/components/ui/button";
import {
  employeeNames, fetchAllInterviews, fetchCandidates, fetchMasters, fetchOpenings, fmtDateTime,
  LOST, monthStartIso, PIPELINE, QK, STAGES,
} from "@/lib/recruitment";
import { DocumentFollowupPanel } from "@/components/recruitment/DocumentFollowupPanel";

export const Route = createFileRoute("/admin/hr/recruitment/dashboard")({
  head: () => ({
    meta: [
      { title: "Hiring overview — Radiant" },
      { name: "description", content: "Open candidates, pipeline, closures, losses and closure rate for staff hiring." },
      { property: "og:title", content: "Hiring overview — Radiant" },
      { property: "og:description", content: "Open candidates, pipeline, closures, losses and closure rate for staff hiring." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RecruitmentDashboard,
});

function RecruitmentDashboard() {
  const navigate = useNavigate();
  const cq = useQuery({ queryKey: QK.candidates, queryFn: fetchCandidates });
  const oq = useQuery({ queryKey: QK.openings, queryFn: fetchOpenings });
  const iq = useQuery({ queryKey: QK.interviews, queryFn: fetchAllInterviews });
  const mq = useQuery({ queryKey: QK.masters, queryFn: fetchMasters, staleTime: 600_000 });
  const cands = cq.data ?? [];
  const openings = oq.data ?? [];
  const interviews = iq.data ?? [];

  const s = useMemo(() => {
    const ms = monthStartIso();
    const byStage = new Map<string, number>();
    let open = 0, pipeline = 0, closures = 0, lost = 0;
    const bySource = new Map<string, number>();
    const byOpening = new Map<string, number>();
    const byDept = new Map<string, number>();
    const openingOf = new Map(openings.map((o) => [o.id, o]));
    const deptName = new Map((mq.data?.departments ?? []).map((d) => [d.id, d.name]));
    for (const c of cands) {
      byStage.set(c.stage, (byStage.get(c.stage) ?? 0) + 1);
      const active = PIPELINE.includes(c.stage);
      if (active) {
        pipeline++;
        if (c.stage === "new" || c.stage === "screening") open++;
        bySource.set(c.source || "Unknown", (bySource.get(c.source || "Unknown") ?? 0) + 1);
        const op = c.opening_id ? openingOf.get(c.opening_id) : undefined;
        byOpening.set(op?.title || "No opening", (byOpening.get(op?.title || "No opening") ?? 0) + 1);
        const dn = (op?.department_id && deptName.get(op.department_id)) || "Unassigned";
        byDept.set(dn, (byDept.get(dn) ?? 0) + 1);
      }
      if (c.stage === "onboarded" && (c.onboarded_at ?? c.stage_changed_at) >= ms) closures++;
      if (LOST.includes(c.stage) && c.stage_changed_at >= ms) lost++;
    }
    const pct = closures + lost > 0 ? Math.round((closures / (closures + lost)) * 100) : 0;
    const now = Date.now();
    const upcoming = interviews.filter((i) => i.status === "scheduled" && new Date(i.scheduled_at).getTime() >= now && new Date(i.scheduled_at).getTime() <= now + 7 * 86400000);
    const overdue = interviews.filter((i) => i.status === "scheduled" && new Date(i.scheduled_at).getTime() < now - 2 * 3600000);
    return { byStage, open, pipeline, closures, lost, pct, upcoming, overdue, bySource, byOpening, byDept };
  }, [cands, openings, interviews, mq.data]);

  const namesQ = useQuery({
    queryKey: ["rec", "dash-names", s.upcoming.map((i) => i.interviewer_id).concat(s.overdue.map((i) => i.interviewer_id)).join(",")],
    queryFn: () => employeeNames([...s.upcoming, ...s.overdue].map((i) => i.interviewer_id)),
  });
  const candName = new Map(cands.map((c) => [c.id, c.full_name]));
  const go = (stage?: string) => navigate({ to: "/admin/hr/recruitment/candidates", search: { stage: stage ?? "" } as never });

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Hiring overview"
        description="Openings to first day in one place — what waits on whom, interviews, documents and joiners."
        icon={UserPlus}
        actions={<div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline"><Link to="/admin/hr/joiners">New joiners & rehire</Link></Button>
          <Button asChild size="sm"><Link to="/admin/hr/recruitment/candidates">Applicants<ArrowRight className="ml-2 h-4 w-4"/></Link></Button>
        </div>}
      />
      <section aria-label="Recruitment summary">
        <HeroBento
          hero={
            <HeroGaugeCard
              title="Closure rate · this month"
              subtitle="Joined ÷ (joined + lost) this month"
              value={s.pct}
              max={100}
              loading={!!(cq.isLoading || cq.error)}
              gaugeLabel={s.closures + s.lost > 0 ? `${s.closures} joined of ${s.closures + s.lost} decided` : "No decisions yet this month"}
              to="/admin/hr/recruitment/candidates"
              facts={[
                { label: "Joined this month", value: s.closures.toLocaleString("en-IN"), tone: "good", onClick: () => go("onboarded") },
                { label: "Lost this month", value: s.lost.toLocaleString("en-IN"), tone: s.lost > 0 ? "bad" : undefined, onClick: () => go("lost") },
                { label: "In interview rounds", value: ((s.byStage.get("round_1") ?? 0) + (s.byStage.get("round_2") ?? 0) + (s.byStage.get("round_3") ?? 0)).toLocaleString("en-IN") },
                { label: "Approved, yet to join", value: ((s.byStage.get("hr_approved") ?? 0) + (s.byStage.get("pending_onboarding") ?? 0)).toLocaleString("en-IN") },
              ]}
            />
          }
        >
          <KpiTile
            tone="ink"
            label="Open candidates"
            sub="New & screening"
            value={cq.isLoading || cq.error ? "—" : s.open.toLocaleString("en-IN")}
            ring={s.pipeline > 0 && !cq.isLoading && !cq.error ? { value: s.open, max: s.pipeline, label: "Of pipeline" } : undefined}
            onClick={() => go("open")}
          />
          <KpiTile
            tone="brand"
            label="In pipeline"
            sub="All active stages"
            value={cq.isLoading || cq.error ? "—" : s.pipeline.toLocaleString("en-IN")}
            onClick={() => go("pipeline")}
          />
          <KpiTile
            icon={CalendarClock}
            label="Interviews · 7 days"
            sub="Scheduled ahead"
            value={iq.isLoading || iq.error ? "—" : s.upcoming.length.toLocaleString("en-IN")}
            to="/admin/hr/recruitment/interviews"
          />
          <KpiTile
            icon={AlertTriangle}
            tone={s.overdue.length > 0 ? "bad" : "plain"}
            label="Feedback overdue"
            sub="Interview passed, no result"
            value={iq.isLoading || iq.error ? "—" : s.overdue.length.toLocaleString("en-IN")}
            to="/admin/hr/recruitment/interviews"
          />
        </HeroBento>
      </section>
      {/* First priority: everything waiting on someone (offers, joiners, rehires, interviews) with a Remind button. */}
      <PendingTracker title="Waiting on people" emptyText="Nothing is waiting on anyone — offers, joiners, rehires and interviews are all moving." className="rounded-[var(--r-card)]" />
      <DashCard title="Hiring stages" right={<span className="text-xs text-muted-foreground">Click a stage to open its candidates</span>}>
        {cq.error ? <p className="text-sm text-destructive">Candidate summary unavailable.</p> : (() => {
          const maxStage = Math.max(1, ...STAGES.map((st) => s.byStage.get(st.key) ?? 0));
          return (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {STAGES.map((st, idx) => {
                const n = s.byStage.get(st.key) ?? 0;
                const acc = STAGE_ACCENTS[idx % STAGE_ACCENTS.length];
                const lost = LOST.includes(st.key);
                return (
                  <button key={st.key} type="button" data-panel="true" onClick={() => go(st.key)} className={`flex min-w-0 flex-col items-start gap-1 rounded-[var(--r-inner)] p-3 text-left transition-transform hover:-translate-y-0.5 ${n > 0 ? ACCENT_TILE_BG[acc] : "bg-secondary/60"}`}>
                    <span className="w-full truncate text-xs text-muted-foreground">{st.label}</span>
                    <span className={`font-display text-2xl font-medium tabular-nums ${n > 0 ? "text-foreground" : "text-muted-foreground"}`}>{cq.isLoading ? "—" : n}</span>
                    <span className="h-1.5 w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--foreground)_10%,transparent)]">
                      <span className={`stripes block h-full rounded-full ${lost ? "bg-destructive" : st.key === "onboarded" ? "bg-success" : "bg-accent"}`} style={{ width: `${cq.isLoading ? 0 : (n / maxStage) * 100}%` }} />
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })()}
      </DashCard>
      <CardGrid>
        <DashCard title="Interviews · next 7 days" icon={CalendarClock} right={<Button asChild variant="link" size="sm" className="h-auto p-0"><Link to="/admin/hr/recruitment/interviews">View all<ArrowRight className="ml-1 h-3 w-3"/></Link></Button>}>
          {iq.isLoading?<p className="text-sm text-muted-foreground">Loading interviews…</p>:iq.error?<p className="text-sm text-destructive">Interviews unavailable.</p>:s.upcoming.length === 0 ? <p className="rounded-[var(--r-inner)] bg-secondary/60 py-6 text-center text-sm text-muted-foreground">No interviews scheduled.</p> : (
            <ul className="divide-y divide-border">
              {s.upcoming.slice(0, 6).map((i) => (
                <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm">
                  <Link to="/admin/hr/recruitment/candidates/$recId" params={{ recId: i.candidate_id }} className="min-w-0 truncate font-medium hover:text-primary">
                    {candName.get(i.candidate_id) ?? "Candidate"} · Round {i.round_no}
                  </Link>
                  <span className="text-xs text-muted-foreground">{fmtDateTime(i.scheduled_at)} · {namesQ.data?.get(i.interviewer_id) ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
          {s.overdue.length > 0 && <p className="mt-3 rounded-[10px] bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">Feedback overdue for {s.overdue.length} interview{s.overdue.length>1?"s":""}</p>}
        </DashCard>
        <section className="min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
          <DocumentFollowupPanel compact />
        </section>
      </CardGrid>
      <CardGrid>
        <Breakdown title="By opening" data={s.byOpening} />
        <Breakdown title="By department" data={s.byDept} />
        <Breakdown title="By source" data={s.bySource} />
      </CardGrid>
    </div>
  );
}

function Breakdown({ title, data }: { title: string; data: Map<string, number> }) {
  const rows = Array.from(data.entries()).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((t, [, v]) => t + v, 0);
  return (
    <DashCard title={title} subtitle={total ? `${total} active candidates` : undefined}>
      <BarList
        rows={rows.map(([k, v]) => ({ label: k, value: v }))}
        max={rows[0]?.[1] ?? 1}
        total={total}
        limit={5}
        empty="No active candidates."
      />
    </DashCard>
  );
}
