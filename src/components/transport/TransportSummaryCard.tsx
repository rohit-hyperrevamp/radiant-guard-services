import { Link } from "@tanstack/react-router";
import { CardInfo } from "@/components/WhyHint";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Car } from "lucide-react";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate } from "@/lib/vehicle-helpers";
import { TRANSPORT, expiryState, fetchTransportSummary, indiaToday, rupees } from "@/lib/transport";
import { cn } from "@/lib/utils";

/**
 * Small leadership card for the main dashboard (widget dashboard::w_transport,
 * gated by the Transport module): vehicles added / removed lately, insurance &
 * PUC ending soon, and money waiting for drivers. Renders nothing without data.
 */
export function TransportSummaryCard() {
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["transport", "summary"], enabled: session, queryFn: fetchTransportSummary, staleTime: 120_000 });
  const s = q.data;
  if (!s) return null;
  const today = indiaToday();
  const ended = s.expiring.filter((e) => expiryState(e.end_date, today).state === "expired").length;
  const stats: Array<{ label: string; value: string; sub: string; tone?: "bad" | "warn"; to: string; search?: Record<string, string> }> = [
    { label: "Vehicles in use", value: s.active.toLocaleString("en-IN"), sub: `${s.added.length} added · ${s.removed.length} removed (30 days)`, to: "/admin/vehicles/inventory" },
    { label: "Insurance / PUC due", value: s.expiring.length.toLocaleString("en-IN"), sub: ended ? `${ended} already ended` : "Next 30 days", tone: ended ? "bad" : s.expiring.length ? "warn" : undefined, to: "/admin/vehicles" },
    { label: "Expenses to review", value: rupees(s.to_review.amount), sub: `${s.to_review.count} from drivers`, tone: s.to_review.count ? "warn" : undefined, to: "/admin/vehicles/expense-manager", search: { status: "submitted" } },
    { label: "Owed to drivers", value: rupees(s.owed.amount), sub: `${s.owed.count} approved, not paid back`, tone: s.owed.count ? "warn" : undefined, to: "/admin/vehicles/expense-manager" },
  ];
  const changes = [...s.added.map((v) => ({ ...v, kind: "Added" as const })), ...s.removed.map((v) => ({ ...v, kind: "Removed" as const }))]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 3);
  return (
    <section aria-label={TRANSPORT.module} className="@container min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
          <Car className="h-4 w-4 text-muted-foreground" aria-hidden /> <span>{TRANSPORT.module}<CardInfo k="transport" /></span>
        </h2>
        <Link to="/admin/vehicles" className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
          Open <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </header>
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2 @3xl:grid-cols-4">
        {stats.map((st) => (
          <Link key={st.label} to={st.to} search={st.search as never} data-panel="true"
            className="flex min-h-[76px] min-w-0 flex-col justify-between rounded-2xl bg-muted/60 p-3 transition-colors hover:bg-muted">
            <span className="text-[12px] text-muted-foreground">{st.label}</span>
            <b className={cn("text-xl font-semibold tabular-nums", st.tone === "bad" ? "text-destructive" : st.tone === "warn" ? "text-warning" : "text-foreground")}>{st.value}</b>
            <span className="truncate text-[11px] text-muted-foreground">{st.sub}</span>
          </Link>
        ))}
      </div>
      {(s.expiring.length > 0 || changes.length > 0) && (
        <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] @xl:grid-cols-2">
          <ul className="divide-y divide-border">
            {s.expiring.slice(0, 3).map((e) => {
              const st = expiryState(e.end_date, today);
              return (
                <li key={`${e.kind}-${e.vehicle_id}`} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">{e.vehicle_number} · {e.kind === "insurance" ? "Insurance" : "PUC"}</span>
                  <span className={cn("shrink-0 text-[12px]", st.state === "expired" ? "text-destructive" : "text-warning")}>
                    {st.state === "expired" ? "Ended" : "Ends"} {fmtDate(e.end_date)}
                  </span>
                </li>
              );
            })}
          </ul>
          <ul className="divide-y divide-border">
            {changes.map((v) => (
              <li key={`${v.kind}-${v.id}`} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 truncate">{v.vehicle_number}{v.name ? ` · ${v.name}` : ""}</span>
                <span className={cn("shrink-0 text-[12px]", v.kind === "Removed" ? "text-destructive" : "text-success")}>{v.kind} {fmtDate(v.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
