import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Building2, CalendarCheck, FileSignature, MapPin, Receipt, ShieldCheck, Users, Wallet } from "lucide-react";
import { SlitDial } from "@/components/viz/Viz";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

type Stage = { approved: number; pending: number; draft: number; rejected: number; open: number; processed: number };
export type TeamStages = { sheet?: Stage | null; run?: Stage | null; invoice?: Stage | null } | null;

const total = (s: Stage) => s.approved + s.pending + s.draft + s.rejected + s.open + s.processed;

/**
 * HR / Finance team overview (owner 16-Dec): leadership-style dial band with only what the team
 * works with — organisations, clients, contracts and people, plus the team's own desk
 * (HR: attendance + compliance; Finance: attendance, payroll, invoices). No renewals, no profit.
 * Counts come from the same master-count rule as the leadership dashboard.
 */
export function TeamOverview({ team, stages, monthLabel }: { team: "hr" | "finance"; stages?: TeamStages; monthLabel?: string }) {
  const session = useHasSupabaseSession();
  const { can, isSuperAdmin } = useCurrentPermissions();
  const q = useQuery({
    queryKey: ["team-overview-counts"],
    enabled: session,
    staleTime: 120_000,
    queryFn: () => fetchDashboardMasterCounts(),
  });
  const c = q.data;
  const fmt = (v: number | undefined) => (v == null ? "—" : v.toLocaleString("en-IN"));
  const pct = (done: number, all: number) => (all ? Math.round((done / all) * 100) : 0);
  const period = monthLabel ? ` · ${monthLabel}` : "";

  type Tile = { key: string; label: string; icon: typeof Users; to: string; value: string; sub: string; dial: number; max: number };
  const stageTile = (key: string, label: string, icon: typeof Users, to: string, s: Stage | null | undefined, doneOf: (s: Stage) => number, word: string): Tile => {
    if (!s) return { key, label, icon, to, value: "Open", sub: `Open the register${period}`, dial: 0, max: 1 };
    const all = total(s);
    const done = doneOf(s);
    return { key, label, icon, to, value: `${pct(done, all)}%`, sub: `${fmt(done)} of ${fmt(all)} sites ${word}${period}`, dial: done, max: Math.max(1, all) };
  };

  const common: Tile[] = [
    { key: "orgs", label: "Organizations", icon: Building2, to: "/admin/customers/customer-manager", value: fmt(c?.orgs), sub: "Companies we bill", dial: c?.orgs ?? 0, max: Math.max(1, c?.orgs ?? 1) },
    { key: "clients", label: "Clients", icon: MapPin, to: "/admin/contracts/client-contracts", value: fmt(c?.units), sub: "Active client sites", dial: c?.units ?? 0, max: Math.max(1, c?.units ?? 1) },
    { key: "contracts", label: "Contracts", icon: FileSignature, to: "/admin/contracts/client-contracts", value: fmt(c?.contractsActive), sub: c ? `Active · ${pct(c.contractsActive, c.units)}% of clients covered` : "Active contracts", dial: c?.contractsActive ?? 0, max: Math.max(1, c?.units ?? 1) },
  ];
  const attendance = stageTile("attendance", "Attendance", CalendarCheck, "/admin/attendance", stages?.sheet, (s) => s.approved + s.processed, "approved");
  const tiles: Tile[] =
    team === "hr"
      ? [
          ...common,
          isSuperAdmin || can("employees")
            ? { key: "employees", label: "Employees", icon: Users, to: "/admin/employees", value: fmt(c?.employees), sub: "Active people", dial: c?.employees ?? 0, max: Math.max(1, c?.employees ?? 1) }
            : stageTile("payroll", "Payroll", Wallet, "/admin/payroll", stages?.run, (s) => s.processed, "processed"),
          attendance,
          { key: "compliance", label: "Compliance", icon: ShieldCheck, to: "/admin/compliance", value: "PF · ESIC", sub: "This month's filing checklist", dial: 0, max: 1 },
        ]
      : [
          ...common,
          attendance,
          stageTile("payroll", "Payroll", Wallet, "/admin/payroll", stages?.run, (s) => s.processed, "processed"),
          stageTile("invoices", "Invoices", Receipt, "/admin/invoice", stages?.invoice, (s) => s.processed, "invoiced"),
        ];

  return (
    <section aria-label={team === "hr" ? "HR overview" : "Finance overview"} className="mb-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 px-1">
        <h2 className="text-base font-semibold">{team === "hr" ? "HR overview" : "Finance overview"}</h2>
        <span className="text-xs text-muted-foreground">Clients, contracts and people across the company</span>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tiles.map((t, i) => {
          const dark = i === 0;
          return (
            <Link
              key={t.key}
              to={t.to as never}
              className={cn(
                "group flex min-h-[188px] min-w-0 flex-col rounded-[24px] p-4 transition-transform active:scale-[0.98] sm:p-5",
                dark ? "bg-ink text-ink-foreground" : "bg-card text-foreground shadow-sm ring-1 ring-border/50",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <t.icon className="h-4 w-4 shrink-0 opacity-80" />
                  <span className="truncate">{t.label}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
              </div>
              <div className="mt-auto pt-2">
                <SlitDial value={t.dial} max={t.max} segments={26} label={t.label} className="max-w-[190px]">
                  <div className="truncate px-6 font-display text-[clamp(1.2rem,4.4vw,1.9rem)] font-semibold tabular-nums leading-none">{t.value}</div>
                </SlitDial>
                <div className={cn("mt-2 line-clamp-2 text-center text-[11px] leading-snug", dark ? "opacity-70" : "text-muted-foreground")}>{t.sub}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
