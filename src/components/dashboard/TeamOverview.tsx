import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Building2, CalendarClock, FileSignature, MapPin, Receipt, ShieldCheck, Users, Wallet } from "lucide-react";
import { useCurrentPermissions } from "@/lib/rbac";
import { SlitDial } from "@/components/viz/Viz";
import { fetchDashboardMasterCounts } from "@/lib/dashboard-master-counts";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

/**
 * HR / Finance team overview (owner 16-Dec): the leadership-style dial band for the two back-office
 * teams — organisations, clients, contracts, renewals, employees, plus the team's own desk
 * (Compliance for HR, Invoices for Finance). Counts come from the same master-count rule as the
 * leadership dashboard, so every dashboard agrees.
 */
export function TeamOverview({ team }: { team: "hr" | "finance" }) {
  const session = useHasSupabaseSession();
  const { can, isSuperAdmin } = useCurrentPermissions();
  const seesEmployees = isSuperAdmin || can("employees");
  const q = useQuery({
    queryKey: ["team-overview-counts"],
    enabled: session,
    staleTime: 120_000,
    queryFn: () => fetchDashboardMasterCounts(),
  });
  const c = q.data;
  const n = (v: number | undefined) => (c ? (v ?? 0).toLocaleString("en-IN") : "—");
  const renewals = c?.contractsExpiring.length ?? 0;

  const tiles: Array<{ key: string; label: string; sub: string; value: string; icon: typeof Users; to: string; search?: Record<string, unknown>; dial: number; max: number; dark?: boolean }> = [
    { key: "orgs", label: "Organizations", sub: "Companies we bill", value: n(c?.orgs), icon: Building2, to: "/admin/customers/customer-manager", dial: c?.orgs ?? 0, max: Math.max(1, c?.orgs ?? 1), dark: true },
    { key: "clients", label: "Clients", sub: "Active sites", value: n(c?.units), icon: MapPin, to: "/admin/contracts/client-contracts", dial: c?.units ?? 0, max: Math.max(1, c?.units ?? 1) },
    { key: "contracts", label: "Contracts", sub: "Active · share of clients", value: n(c?.contractsActive), icon: FileSignature, to: "/admin/contracts/client-contracts", dial: c?.contractsActive ?? 0, max: Math.max(1, c?.units ?? 1) },
    { key: "renewals", label: "Renewals", sub: "Due in 60 days", value: n(renewals), icon: CalendarClock, to: "/admin/contracts/client-contracts", search: { renewals: 60 }, dial: renewals, max: Math.max(1, c?.contractsActive ?? 1) },
    seesEmployees
      ? { key: "employees", label: "Employees", sub: "Active people", value: n(c?.employees), icon: Users, to: "/admin/employees", dial: c?.employees ?? 0, max: Math.max(1, c?.employees ?? 1) }
      : { key: "payroll", label: "Payroll", sub: "Runs for the period", value: "Open", icon: Wallet, to: "/admin/payroll", dial: 1, max: 1 },
    team === "hr"
      ? { key: "compliance", label: "Compliance", sub: "This month's checklist", value: "Open", icon: ShieldCheck, to: "/admin/compliance", dial: 1, max: 1 }
      : { key: "invoices", label: "Invoices", sub: "Billing for the period", value: "Open", icon: Receipt, to: "/admin/invoice", dial: 1, max: 1 },
  ];

  return (
    <section aria-label={team === "hr" ? "HR overview" : "Finance overview"} className="mb-4">
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-base font-semibold">{team === "hr" ? "HR overview" : "Finance overview"}</h2>
        <span className="text-xs text-muted-foreground">Clients, contracts and people across the company</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map((t) => (
          <Link
            key={t.key}
            to={t.to as never}
            search={t.search as never}
            className={cn(
              "group flex min-h-[148px] min-w-0 flex-col justify-between rounded-[24px] p-4 transition-transform active:scale-[0.98]",
              t.dark ? "bg-ink text-ink-foreground" : "bg-card text-foreground shadow-sm ring-1 ring-border/50",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <t.icon className="h-4 w-4 shrink-0 opacity-80" />
                <span className="truncate">{t.label}</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
            </div>
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-display text-3xl font-semibold tabular-nums leading-none">{t.value}</div>
                <div className={cn("mt-1 truncate text-[11px]", t.dark ? "opacity-70" : "text-muted-foreground")}>{t.sub}</div>
              </div>
              <SlitDial value={t.dial} max={t.max} segments={22} className="h-12 w-12 shrink-0" />
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
