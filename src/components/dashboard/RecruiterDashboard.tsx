import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BriefcaseBusiness, Building2, CalendarClock, CheckCircle2, FileCheck2, FileSignature, FileText, IdCard, MapPin, UserPlus, Users } from "lucide-react";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { MarkAttendanceCard } from "@/components/MarkAttendanceCard";
import { MyPendingItems } from "@/components/MyPendingItems";
import { PageHeader } from "@/components/PageHeader";
import { PeopleInsightsCard } from "@/components/PeopleInsightsCard";
import { TasksSummaryTile, useTaskSummary } from "@/components/TasksSummaryTile";
import { useDocumentReviewItems } from "@/components/recruitment/DocumentReviewQueue";
import { ExitRequestsInbox } from "@/components/TeamExits";
import { HireRequestsInbox } from "@/components/recruitment/HireRequestsInbox";
import { Button } from "@/components/ui/button";
import { CardInfo } from "@/components/WhyHint";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { CardKey } from "@/lib/card-help";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { DETAIL_TYPES, DOCUMENT_TYPES, itemsLeftText, itemTicks, PURPOSE_LABELS } from "@/lib/document-followup";
import { DOCUMENT_FOLLOWUP_QK, fetchDocumentList } from "@/lib/document-followup-data";
import { OfficeExpensesCard } from "@/components/office-expenses/OfficeExpensesCard";
import { fetchIdCards, ID_CARD_QK } from "@/lib/id-card-print";
import { usePeopleInsights } from "@/lib/people-insights";
import { useCurrentPermissions } from "@/lib/rbac";
import { peopleToCheck, recruiterPendingKinds } from "@/lib/recruiter-desk";
import { fetchAllInterviews, fetchCandidates, fetchOpenings, PIPELINE, QK, type HiringSide } from "@/lib/recruitment";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const OFFICE_STAFF = ["__office"] as const;
const ROWS = 6;
const num = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-IN"));

/**
 * One home page for a recruiter who hires one side (Access Control `recruitment::staff_hiring` or
 * `field_hiring`): own duty, what waits on them, hiring, documents person by person, ID cards, tasks and
 * birthdays. Both recruiters get the same page; the database lists only their own side's people.
 */
export function RecruiterDashboard({ side, candidateId }: { side: HiringSide; candidateId: string | null }) {
  const { can, canWidget } = useCurrentPermissions();
  const tasks = useTaskSummary();
  const people = usePeopleInsights({ roleKeys: OFFICE_STAFF });
  return (
    <div data-mobile-dashboard className="w-full min-w-0 space-y-3 px-0 py-1 sm:space-y-4 sm:py-0">
      <PageHeader
        title="Hiring desk"
        description={side === "billable" ? "Guards & field staff — from the request to the first day." : "Office staff — from the job opening to the first day."}
        crumbs={[{ label: "Dashboard" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><Link to="/admin/hr/recruitment/openings">Job openings</Link></Button>
            <Button asChild size="sm"><Link to="/admin/hr/joiners" search={{ add: 1 }}><UserPlus className="mr-1.5 h-4 w-4" />Add joiner</Link></Button>
          </div>
        }
      />
      <div className="grid grid-cols-1 items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <MarkAttendanceCard candidateId={candidateId} proximityThresholdM={300} simple />
        <MyPendingItems kinds={recruiterPendingKinds} />
      </div>
      <HireRequestsInbox canDecide={can("recruitment", "edit")} />
      <ExitRequestsInbox canDecide={can("recruitment", "edit")} />
      <HiringNumbers side={side} />
      <CompanyOverview />
      {canWidget("document_followup") && <DocumentsByPerson />}
      {can("office_expenses") && canWidget("office_expenses") && <OfficeExpensesCard />}
      {canWidget("id_cards") && <IdCardsReady />}
      <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-3">
        {canWidget("tasks") && <div className="flex min-w-0 flex-col [&>*]:flex-1"><TasksSummaryTile summary={tasks.data ?? null} /></div>}
        {canWidget("people_insights") && (
          <>
            <PeopleInsightsCard kind="birthdays" items={people.birthdays} isLoading={people.isLoading} />
            <PeopleInsightsCard kind="anniversaries" items={people.anniversaries} isLoading={people.isLoading} />
          </>
        )}
      </div>
    </div>
  );
}

function Card({ title, help, icon: Icon, count, to, search, link, children }: { title: string; help: CardKey; icon: ComponentType<{ className?: string }>; count?: number | null; to: string; search?: Record<string, unknown>; link: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 overflow-hidden rounded-[var(--r-card)] bg-card">
      <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-4 sm:px-5">
        <h2 className="flex min-w-0 items-center gap-2 text-[15px] font-medium">
          <Icon className="h-4 w-4 shrink-0 text-accent" /><span className="truncate">{title}</span><CardInfo k={help} />
          {count != null && count > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{num(count)}</span>}
        </h2>
        <Link to={to as never} search={(search ?? {}) as never} className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs font-semibold text-accent hover:underline">{link}<ArrowRight className="h-3.5 w-3.5" /></Link>
      </header>
      {children}
    </section>
  );
}

const Note = ({ children, bad }: { children: ReactNode; bad?: boolean }) => <p className={cn("px-4 pb-4 text-sm sm:px-5", bad ? "text-destructive" : "text-muted-foreground")}>{children}</p>;

function Tile({ label, value, sub, icon: Icon, to, search, warn }: { label: string; value: string; sub: string; icon: ComponentType<{ className?: string }>; to: string; search?: Record<string, unknown>; warn?: boolean }) {
  return (
    <Link to={to as never} search={(search ?? {}) as never} data-panel className="flex min-h-[104px] min-w-0 flex-col rounded-[var(--r-card)] bg-card p-4 transition-colors hover:bg-secondary">
      <span className="flex items-center gap-2 text-[13px] font-medium text-foreground"><Icon className="h-4 w-4 shrink-0 text-accent" /><span className="truncate">{label}</span></span>
      <span className="mt-auto pt-2 font-display text-2xl font-semibold tabular-nums leading-none">{value}</span>
      <span className={cn("mt-1.5 truncate text-[11px]", warn ? "font-medium text-destructive" : "text-muted-foreground")}>{sub}</span>
    </Link>
  );
}

function HiringNumbers({ side }: { side: HiringSide }) {
  const session = useHasSupabaseSession();
  const openings = useQuery({ queryKey: QK.openings, queryFn: fetchOpenings, enabled: session });
  const applicants = useQuery({ queryKey: QK.candidates, queryFn: fetchCandidates, enabled: session });
  const interviews = useQuery({ queryKey: QK.interviews, queryFn: fetchAllInterviews, enabled: session });
  const joiners = useQuery({
    queryKey: ["recruiter-desk", "joiners", side], enabled: session, staleTime: 60_000,
    queryFn: async () => {
      const base = supabase.from("candidates").select("id", { count: "exact", head: true }).in("status", ["draft", "pending"]);
      const { count, error } = await (side === "non_billable" ? base.eq("non_billable", true) : base.not("non_billable", "is", true));
      if (error) throw error;
      return count ?? 0;
    },
  });
  const now = Date.now();
  const scheduled = interviews.data?.filter((i) => i.status === "scheduled");
  const ahead = scheduled?.filter((i) => { const t = new Date(i.scheduled_at).getTime(); return t >= now && t <= now + 7 * 86_400_000; }).length;
  const late = scheduled?.filter((i) => new Date(i.scheduled_at).getTime() < now - 2 * 3_600_000).length ?? 0;
  const open = openings.data?.filter((o) => o.status === "open");
  return (
    <section aria-label="Hiring" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <Tile icon={BriefcaseBusiness} label="Job openings" value={num(open?.length)} sub="Open now" to="/admin/hr/recruitment/openings" />
      <Tile icon={Users} label="Applicants" value={num(applicants.data?.filter((c) => PIPELINE.includes(c.stage)).length)} sub="In process" to="/admin/hr/recruitment/candidates" search={{ stage: "pipeline" }} />
      <Tile icon={CalendarClock} label="Interviews" value={num(ahead)} sub={late ? `${late} waiting for a result` : "Next 7 days"} warn={late > 0} to="/admin/hr/recruitment/interviews" />
      <Tile icon={UserPlus} label="New joiners" value={num(joiners.data)} sub="Not approved yet" to="/admin/hr/joiners" />
    </section>
  );
}

function PersonRow({ to, search, id, name, code, note, chips, end }: { to: string; search?: Record<string, unknown>; id: string; name: string; code: string | null; note: string; chips: string[]; end: ReactNode }) {
  const shown = chips.slice(0, 4);
  return (
    <li>
      <Link to={to as never} search={(search ?? {}) as never} className="flex min-w-0 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-secondary sm:px-5">
        <EmployeeAvatar id={id} className="h-9 w-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5 md:flex-row md:items-center md:gap-4">
          <span className="min-w-0 md:w-56 md:shrink-0">
            <span className="block truncate text-sm font-medium">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{[code, note].filter(Boolean).join(" · ")}</span>
            <span className="mt-0.5 block text-xs md:hidden">{end}</span>
          </span>
          <span className="flex min-w-0 flex-wrap gap-1.5">
            {shown.map((c) => <span key={c} className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">{c}</span>)}
            {chips.length > shown.length && <span className="px-1 py-0.5 text-[11px] text-muted-foreground">+{chips.length - shown.length} more</span>}
          </span>
        </span>
        <span className="hidden shrink-0 text-right text-xs md:block">{end}</span>
      </Link>
    </li>
  );
}

/** Documents, one row per employee: first what they sent and I must check, then what they still have to send. */
function DocumentsByPerson() {
  const session = useHasSupabaseSession();
  const { canReviewDocuments } = useCurrentPermissions();
  const on = session && canReviewDocuments;
  const review = useDocumentReviewItems(on);
  const missing = useQuery({
    queryKey: [...DOCUMENT_FOLLOWUP_QK, "desk"], enabled: on, staleTime: 60_000,
    queryFn: () => fetchDocumentList({ type: "all", purpose: "all", overdue: false, words: [], page: 0, status: "active", from: null, to: null }),
  });
  const toCheck = useMemo(() => peopleToCheck(review.data ?? []), [review.data]);
  const [picked, setPicked] = useState<"check" | "missing" | null>(null);
  if (!canReviewDocuments) return null;
  const tab = picked ?? (review.isLoading || toCheck.length ? "check" : "missing");
  const q = tab === "check" ? review : missing;
  const tabs = [["check", "Sent, to check", review.data ? toCheck.length : null], ["missing", "Still to send", missing.data?.total ?? null]] as const;
  return (
    <Card title="Employee documents" help="document_followup" icon={FileText} to="/admin/hr/recruitment/documents" search={{ type: "all", overdue: false }} link="Open all">
      <div role="group" aria-label="Employee documents" className="flex flex-wrap gap-2 px-4 pb-2 sm:px-5">
        {tabs.map(([key, label, n]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setPicked(key)}
            className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px]", tab === key ? "bg-ink text-ink-foreground" : "bg-muted text-foreground")}>
            {label}{n != null && <span className="tabular-nums opacity-70">{num(n)}</span>}
          </button>
        ))}
      </div>
      {q.error ? <Note bad>Documents could not be loaded.</Note> : q.isLoading ? <Note>Loading…</Note> : tab === "check" ? (
        toCheck.length === 0 ? <Note><CheckCircle2 className="mr-1.5 inline h-4 w-4 text-emerald-600 dark:text-emerald-400" />Everything sent is checked.</Note> : (
          <ul className="divide-y divide-border pb-1">
            {toCheck.slice(0, ROWS).map((p) => (
              <PersonRow key={p.id} id={p.id} name={p.name} code={p.code} note="Sent by the employee" to="/admin/hr/recruitment/documents" search={{ type: "all", overdue: false, q: p.code || p.name }}
                chips={p.items.map((i) => DOCUMENT_TYPES[i] ?? DETAIL_TYPES[i] ?? i.replace(/_/g, " "))} end={<strong className="font-semibold text-accent">{p.items.length} to check</strong>} />
            ))}
          </ul>
        )
      ) : (missing.data?.rows.length ?? 0) === 0 ? <Note>Nobody has anything left to send.</Note> : (
        <ul className="divide-y divide-border pb-1">
          {missing.data!.rows.slice(0, ROWS).map((p) => (
            <PersonRow key={`${p.id}-${p.purpose}`} id={p.id} name={p.name} code={p.code} note={PURPOSE_LABELS[p.purpose] ?? ""} to="/admin/hr/recruitment/documents" search={{ type: "all", overdue: false, q: p.code || p.name }}
              chips={itemTicks(p).filter((i) => !i.done).map((i) => i.label)} end={<><span className="font-semibold md:block">{itemsLeftText(p)}</span>{p.overdue && <span className="text-destructive max-md:ml-2">Overdue</span>}</>} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function IdCardsReady() {
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: [...ID_CARD_QK, "desk"], enabled: session, staleTime: 60_000, queryFn: () => fetchIdCards("ready", "", ROWS, 0) });
  const c = q.data?.counts;
  return (
    <Card title="ID cards ready to print" help="id_cards" icon={IdCard} count={c?.ready} to="/admin/hr/recruitment/id-cards" link="Print & share">
      {q.error ? <Note bad>ID cards could not be loaded.</Note> : !q.data ? <Note>Loading…</Note> : (
        <>
          <ul className="grid grid-cols-1 gap-x-4 px-4 sm:px-5 md:grid-cols-2 xl:grid-cols-3">
            {q.data.rows.map((r) => (
              <li key={r.id} className="flex min-w-0 items-center gap-3 py-2">
                <EmployeeAvatar id={r.id} photoUrl={r.photo_url} thumbUrl={r.thumb} className="h-9 w-9" />
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{r.full_name}</span><span className="block truncate text-xs text-muted-foreground">{[r.code, r.designation].filter(Boolean).join(" · ")}</span></span>
              </li>
            ))}
          </ul>
          <Note>{c?.ready ? "" : "No card is waiting to be printed. "}{num(c?.waiting)} waiting for a photo or details · {num(c?.printed)} printed</Note>
        </>
      )}
    </Card>
  );
}

/** The company at a glance; each opens a list to look at, nothing to change. */
function CompanyOverview() {
  const session = useHasSupabaseSession();
  const { user } = useAuth();
  const { can, canSub, canWidget } = useCurrentPermissions();
  // Same key as the other dashboards' unscoped counts, so the database counts once.
  const q = useQuery({ queryKey: ["dashboard-counts-masters-v1", user?.phone, null], enabled: session && !!user, staleTime: 120_000, queryFn: () => fetchDashboardMasterCounts() });
  const tiles = [
    { on: canSub("organizations", "organization_manager") && canWidget("orgs"), icon: Building2, label: "Organizations", value: num(q.data?.orgs), to: "/admin/customers/customer-manager" },
    { on: can("contracts") && canWidget("units"), icon: MapPin, label: "Clients", value: num(q.data?.units), to: "/admin/contracts/client-contracts" },
    { on: can("contracts") && canWidget("contracts"), icon: FileSignature, label: "Contracts", value: num(q.data?.contractsActive), to: "/admin/contracts/client-contracts" },
    { on: can("employees") && canWidget("emp"), icon: FileCheck2, label: "Employees", value: num(q.data?.employees), to: "/admin/employees" },
  ].filter((t) => t.on);
  if (!tiles.length) return null;
  return (
    <section aria-label="Company overview" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {tiles.map(({ on: _on, ...t }) => <Tile key={t.label} {...t} sub="Active · view only" />)}
    </section>
  );
}
