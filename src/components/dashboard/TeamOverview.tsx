import { Link } from "@tanstack/react-router";
import type { CardKey } from "@/lib/card-help";
import { CardInfo } from "@/components/WhyHint";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Building2, CalendarCheck, ChevronRight, FileSignature, MapPin, Users } from "lucide-react";
import { SlitDial } from "@/components/viz/Viz";
import { useAuth } from "@/lib/auth";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { useClientPayDates } from "@/components/HrExecutiveDashboard";
import { cn } from "@/lib/utils";
import { useKeptHeight } from "@/lib/kept-height";

type Stage = { approved: number; pending: number; draft: number; rejected: number; open: number; processed: number };
export type TeamStages = { sheet?: Stage | null; run?: Stage | null; invoice?: Stage | null } | null;

/** The next EPF/ESIC challan: due on the 15th for the month before (India date). */
export function pfEsicDue(today = new Date()) {
  const ist = new Date(today.getTime() + 330 * 60_000);
  const ahead = ist.getUTCDate() <= 15 ? 0 : 1;
  const due = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + ahead, 15));
  const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  const days = Math.round((due.getTime() - start) / 86_400_000);
  const label = due.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const wages = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + ahead - 1, 1)).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
  return { label, days, wages };
}

const fmt = (v: number | undefined | null) => (v == null ? "—" : v.toLocaleString("en-IN"));
const TILE_HELP: Record<string, CardKey> = { orgs: "orgs", clients: "units", contracts: "contracts", employees: "emp", pay: "hr_month" };
const pct = (done: number, all: number) => (all ? Math.round((done / all) * 100) : 0);

/**
 * HR / Finance team overview (owner 16-Dec): four count tiles (organisations, clients, contracts,
 * employees or next pay date) and one status board — how many sites are not started, waiting and
 * done for attendance, payroll and (Finance) invoices. Counts come from the same rules as the
 * leadership dashboard; no renewals, no profit.
 */
export function TeamOverview({ team, stages, waiting, monthLabel, period }: { team: "hr" | "finance"; stages?: TeamStages; /** The stages are still loading: keep the card's place. */ waiting?: boolean; monthLabel?: string; period?: StagePeriod }) {
  const session = useHasSupabaseSession();
  const { user } = useAuth();
  const { can, isSuperAdmin } = useCurrentPermissions();
  // Same key as the dashboard's own unscoped counts, so the database counts once.
  const q = useQuery({ queryKey: ["dashboard-counts-masters-v1", user?.phone, null], enabled: session && !!user, staleTime: 120_000, queryFn: () => fetchDashboardMasterCounts() });
  const c = q.data;
  const pay = useClientPayDates();
  const next = pay.upcoming[0];

  type Tile = { key: string; label: string; icon: typeof Users; to: string; value: string; sub: string; dial: number; max: number };
  const tiles: Tile[] = [
    { key: "orgs", label: "Organizations", icon: Building2, to: "/admin/customers/customer-manager", value: fmt(c?.orgs), sub: "Active organisations", dial: 1, max: 1 },
    { key: "clients", label: "Clients", icon: MapPin, to: "/admin/contracts/client-contracts", value: fmt(c?.units), sub: "Active client sites", dial: 1, max: 1 },
    { key: "contracts", label: "Contracts", icon: FileSignature, to: "/admin/contracts/client-contracts", value: fmt(c?.contractsActive), sub: c ? `${pct(c.contractsActive, c.units)}% of clients covered` : "Active", dial: c?.contractsActive ?? 0, max: Math.max(1, c?.units ?? 1) },
    team === "hr" && (isSuperAdmin || can("employees"))
      ? { key: "employees", label: "Employees", icon: Users, to: "/admin/employees", value: fmt(c?.employees), sub: "Active people", dial: 1, max: 1 }
      : { key: "pay", label: "Next pay date", icon: CalendarCheck, to: "/admin/payroll", value: next?.label ?? "—", sub: next ? `${fmt(next.n)} clients · ${next.days === 0 ? "today" : `in ${next.days}d`}` : "Pay dates", dial: next ? Math.max(0, 31 - next.days) : 0, max: 31 },
  ];

  return (
    <section aria-label={team === "hr" ? "HR overview" : "Finance overview"} className="flex flex-col gap-3">
      {/* Phones: the work comes first, the plain counts after it. */}
      <div className="grid grid-cols-2 gap-3 max-md:order-1 lg:grid-cols-4">
        {tiles.map((t, i) => (
          <Link
            key={t.key}
            to={t.to as never}
            className={cn(
              "group flex min-h-[132px] min-w-0 flex-col rounded-[var(--r-card)] p-3 sm:p-4 transition-transform active:scale-[0.98]",
              i === 0 ? "bg-ink text-ink-foreground" : "bg-card text-foreground shadow-sm ring-1 ring-border/50",
            )}
          >
            <div className="flex items-center justify-between gap-2 text-[13px] font-medium sm:text-sm">
              <span className="flex min-w-0 items-center gap-1 sm:gap-2"><t.icon className="h-4 w-4 shrink-0 opacity-80" /><span className="truncate">{t.label}</span><CardInfo k={TILE_HELP[t.key]} className="ml-0" /></span>
              <ArrowUpRight className="hidden h-4 w-4 shrink-0 opacity-50 sm:block transition-opacity group-hover:opacity-100" />
            </div>
            <div className="mt-auto grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 pt-3">
              <div className="truncate font-display text-[clamp(1.5rem,2.2vw,2.1rem)] font-semibold tabular-nums leading-none">{t.value}</div>
              <SlitDial value={t.dial} max={t.max} segments={18} label={t.label} className="mx-0 w-[clamp(3.5rem,5vw,4.75rem)] max-w-none shrink-0 sm:row-span-2" />
              <div className={cn("col-span-2 mt-1.5 truncate text-[11px] sm:col-span-1", i === 0 ? "opacity-70" : "text-muted-foreground")}>{t.sub}</div>
            </div>
          </Link>
        ))}
      </div>
      <StatusBoard team={team} stages={stages} waiting={waiting} monthLabel={monthLabel} period={period} />
    </section>
  );
}

const TONE = {
  idle: "bg-muted-foreground/30",
  work: "bg-sky-400",
  wait: "bg-amber-400",
  back: "bg-red-400",
  done: "bg-emerald-500",
} as const;

/** `status` = the register's own filter for exactly these sites; none when no single filter matches the number. */
type Part = { label: string; n: number; tone: keyof typeof TONE; status?: string };
/** The dashboard's payroll window and month, carried into the register a stage opens. */
export type StagePeriod = { window: string; month: number; year: number };

/** One card: per stage, sites by status (not started → waiting → done), with a stacked bar. */
function StatusBoard({ team, stages, waiting, monthLabel, period }: { team: "hr" | "finance"; stages?: TeamStages; waiting?: boolean; monthLabel?: string; period?: StagePeriod }) {
  const kept = useKeptHeight(`work-status-${team}`, 266);
  // `sheet.open` includes the sheets sent back, so "Not submitted" leaves them out.
  const cols: Array<{ key: string; title: string; to: string; parts: Part[]; done: number } | null> = [
    stages?.sheet
      ? {
          key: "att", title: "Attendance", to: "/admin/attendance", done: stages.sheet.approved + stages.sheet.processed,
          parts: [
            { label: "Not submitted", n: Math.max(0, stages.sheet.open + stages.sheet.draft - stages.sheet.rejected), tone: "idle" },
            { label: "Sent back", n: stages.sheet.rejected, tone: "back", status: "rejected" },
            { label: "Submitted · to approve", n: stages.sheet.pending, tone: "wait", status: "submitted" },
            { label: "Approved", n: stages.sheet.approved + stages.sheet.processed, tone: "done", status: "approved" },
          ],
        }
      : null,
    stages?.run
      ? {
          key: "pay", title: "Payroll", to: "/admin/payroll", done: stages.run.processed,
          parts: [
            { label: "Waiting for attendance", n: stages.run.open + stages.run.draft, tone: "idle", status: "open" },
            { label: "Ready to process", n: stages.run.pending, tone: "wait", status: "ready" },
            { label: "Approved", n: stages.run.approved, tone: "work", status: "approved" },
            { label: "Processed", n: stages.run.processed, tone: "done", status: "processed" },
          ],
        }
      : null,
    team === "finance" && stages?.invoice
      ? {
          key: "inv", title: "Invoices", to: "/admin/invoice", done: stages.invoice.processed,
          parts: [
            { label: "Waiting for attendance", n: stages.invoice.open + stages.invoice.draft, tone: "idle", status: "open" },
            { label: "Ready / in progress", n: stages.invoice.pending + stages.invoice.approved, tone: "wait" },
            { label: "Invoiced", n: stages.invoice.processed, tone: "done", status: "processed" },
          ],
        }
      : null,
  ];
  const shown = cols.filter(Boolean) as NonNullable<(typeof cols)[number]>[];
  if (!shown.length) return waiting ? <div aria-busy="true" style={{ height: kept.height }} className="rounded-[var(--r-card)] bg-card shadow-sm ring-1 ring-border/50" /> : null;
  return (
    <div ref={kept.ref} className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Work status{monthLabel ? ` · ${monthLabel}` : ""}<CardInfo k="work_status" /></h2>
        <span className="text-xs text-muted-foreground">Client sites by stage</span>
      </div>
      <div className={cn("grid grid-cols-1 gap-4 sm:gap-6", shown.length === 3 ? "md:grid-cols-3" : shown.length === 2 ? "md:grid-cols-2" : "")}>
        {shown.map((col) => {
          const total = col.parts.reduce((s, p) => s + p.n, 0);
          return (
            <div key={col.key} className="min-w-0 p-1">
              <Link to={col.to as never} className="group block rounded-xl hover:bg-secondary/40">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold">{col.title}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  <span className="font-display text-lg font-semibold text-foreground">{pct(col.done, total)}%</span> done · {fmt(total)} sites
                </span>
              </div>
              <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-muted">
                {col.parts.map((p) => p.n > 0 && <span key={p.label} className={TONE[p.tone]} style={{ width: `${(p.n / Math.max(1, total)) * 100}%` }} />)}
              </div>
              </Link>
              {/* Each stage opens the register already filtered to those sites. */}
              <ul className="mt-2">
                {col.parts.map((p) => (
                  <li key={p.label}>
                    <Link
                      to={col.to as never}
                      search={(p.status ? { dashboard: true, ...period, status: p.status } : { dashboard: true, ...period }) as never}
                      className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 text-sm hover:bg-secondary/60 sm:min-h-8"
                    >
                    <span className="flex min-w-0 items-center gap-2"><span className={cn("h-2 w-2 shrink-0 rounded-full", TONE[p.tone])} /><span className="truncate text-muted-foreground">{p.label}</span></span>
                    <span className="flex shrink-0 items-center gap-1 font-medium tabular-nums">{fmt(p.n)}<ChevronRight className="h-4 w-4 text-muted-foreground" /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
