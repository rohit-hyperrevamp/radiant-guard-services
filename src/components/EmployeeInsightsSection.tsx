import * as React from "react";
import { CardInfo } from "@/components/WhyHint";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { UserMinus, ShieldAlert, UserCheck, Users, UserPlus, RefreshCw, ArrowRight } from "lucide-react";

import { usePeopleInsights } from "@/lib/people-insights";
import { fetchEmployeeInsightsCounts } from "@/lib/dashboard-master-counts";
import { PeopleInsightsCard } from "@/components/PeopleInsightsCard";
import { useRehirePipeline, rehireHolderLabel } from "@/components/RehirePipelineCard";
import { stepByOrder } from "@/lib/workflows";
import { RecruitmentLeadershipPanel } from "@/components/recruitment/RecruitmentDashboardCards";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function useEmployeeCounts() {
  return useQuery({
    queryKey: ["employee-insights-counts"],
    staleTime: 60_000,
    // One RPC (single candidates scan) instead of four head-count requests.
    queryFn: fetchEmployeeInsightsCounts,
  });
}

function Stat({
  icon: Icon, label, value, hint, loading, tone = "neutral", active, onClick, to, search,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  hint?: string;
  loading?: boolean;
  tone?: "neutral" | "accent" | "amber";
  active?: boolean;
  onClick?: () => void;
  to?: string;
  search?: Record<string, unknown>;
}) {
  const toneCls =
    tone === "accent"
      ? "text-accent"
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-300"
        : "text-muted-foreground";
  const body = (
    <>
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Icon className={`h-4 w-4 shrink-0 ${toneCls}`} />
        <span className="truncate">{label}</span>
      </div>
      <div className="display-num mt-2 text-[28px] leading-none text-foreground">
        {loading ? "—" : value.toLocaleString("en-IN")}
      </div>
      {hint && <div className="mt-2 truncate text-[12px] text-muted-foreground">{hint}</div>}
    </>
  );
  const cls = `block w-full min-w-0 rounded-2xl px-4 py-3 text-left transition-colors ${
    active ? "bg-brand-soft" : "hover:bg-secondary"
  }`;
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  }
  return (
    <Link to={to ?? "/admin/employees"} search={search as never} className={cls}>
      {body}
    </Link>
  );
}

function RehireList() {
  const q = useRehirePipeline();
  const steps = q.data?.steps ?? [];
  const pending = q.data?.pending ?? [];

  if (q.isLoading) {
    return <div className="p-6 text-center text-xs text-muted-foreground">Loading…</div>;
  }
  if (pending.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 p-8 text-center">
        <div className="grid h-10 w-10 place-items-center rounded-2xl bg-accent/10 text-accent">
          <UserCheck className="h-4 w-4" />
        </div>
        <div className="text-sm font-semibold text-foreground">No rehire in progress</div>
        <div className="text-xs text-muted-foreground">
          {q.data?.completedCount ? `${q.data.completedCount} completed so far.` : "Requests appear here once raised."}
        </div>
      </div>
    );
  }
  return (
    <ul className="max-h-[280px] divide-y divide-border/60 overflow-y-auto">
      {pending.map((r) => {
        const step = stepByOrder(steps, r.current_step_order);
        return (
          <li key={r.id}>
            <Link
              to="/admin/hr/joiners"
              search={{ rehire: r.id } as never}
              className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-accent/5"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-foreground">{r.full_name || "—"}</div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {r.request_number ? `${r.request_number} · ` : ""}
                  Step {r.current_step_order} of {steps.length || 1}
                  {step ? ` · ${step.name}` : ""}
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-500/30 dark:text-amber-300">
                {rehireHolderLabel(r, steps, q.data?.roleName ?? new Map())}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Full-width "Employees" block for leadership / super-admin dashboards:
 * clickable headcount / candidate / rehire / 60+ stats with birthdays and
 * work anniversaries always visible, and an inline rehire pipeline.
 */
export function EmployeeInsightsSection({ showRecruitment = false, showHiring = false }: { showRecruitment?: boolean; showHiring?: boolean }) {
  const counts = useEmployeeCounts();
  const insights = usePeopleInsights();
  const rehire = useRehirePipeline();
  // Joiner / rehire numbers belong to the hiring team; everyone else sees the workforce only.
  const [showRehire, setShowRehire] = React.useState(false);
  const [view, setView] = React.useState("employees");

  return (
    <section className="w-full overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.01em] text-foreground">People<CardInfo k="employee_insights" /></h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{showHiring ? "Workforce, joiners and exits at a glance" : "Workforce, exits and milestones at a glance"}</p>
        </div>
        <Link
          to="/admin/employees"
          className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-foreground ring-1 ring-border transition hover:bg-secondary"
        >
          Open employees <ArrowRight className="h-3 w-3" />
        </Link>
      </header>

      <Tabs value={view} onValueChange={setView} className="space-y-3">
        <TabsList><TabsTrigger value="employees">Employees</TabsTrigger>{showRecruitment && <TabsTrigger value="recruitment">Recruitment</TabsTrigger>}</TabsList>
        <TabsContent value="employees" className="mt-0 space-y-3">
      <div className={`grid grid-cols-2 gap-y-2 sm:grid-cols-3 lg:divide-x lg:divide-border ${showHiring ? "lg:grid-cols-5" : "lg:grid-cols-3"}`}>
        <Stat icon={Users} label="Employees" value={counts.data?.employees ?? 0} hint="Active & enabled" loading={counts.isLoading} tone="accent" to="/admin/employees" search={{ tab: "employee" }} />
        {showHiring && <Stat icon={UserPlus} label="New joiners" value={counts.data?.candidates ?? 0} hint={`${counts.data?.pendingApproval ?? 0} awaiting approval`} loading={counts.isLoading} to="/admin/hr/joiners" />}
        {showHiring && <Stat
          icon={RefreshCw}
          label="Rehire open"
          value={rehire.data?.pendingCount ?? 0}
          hint={showRehire ? "Hide pipeline" : `${rehire.data?.completedCount ?? 0} completed · ${rehire.data?.rejectedCount ?? 0} rejected`}
          loading={rehire.isLoading}
          tone="amber"
          active={showRehire}
          onClick={() => setShowRehire((v) => !v)}
        />}
        <Stat icon={UserMinus} label="Offboarded" value={counts.data?.offboarded ?? 0} hint="Exited / disabled" loading={counts.isLoading} to="/admin/employees" search={{ tab: "employee" }} />
        <Stat icon={ShieldAlert} label="60+ employees" value={insights.sixtyPlus.length} hint="Retirement watchlist" loading={insights.isLoading} to="/admin/employees" search={{ tab: "employee" }} />
      </div>

      {showHiring && showRehire && (
        <div className="mt-3 overflow-hidden rounded-[var(--r-card)] border border-border/60 bg-card/80">
          <RehireList />
        </div>
      )}

      <div className="mt-2 grid grid-cols-1 items-start gap-4 xl:grid-cols-2 [&>section]:bg-muted">
        <PeopleInsightsCard kind="birthdays" items={insights.birthdays} isLoading={insights.isLoading} />
        <PeopleInsightsCard kind="anniversaries" items={insights.anniversaries} isLoading={insights.isLoading} />
      </div>
        </TabsContent>
        {showRecruitment && <TabsContent value="recruitment" className="mt-0"><RecruitmentLeadershipPanel /></TabsContent>}
      </Tabs>
    </section>
  );
}
