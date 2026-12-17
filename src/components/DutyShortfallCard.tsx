import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { dutyShortfall, indiaToday, DUTY_SHORT_THRESHOLD } from "@/lib/duty-shortfall";

export type DutyShortfallRow = {
  unit_id: string;
  unit_code: string;
  unit_name: string;
  customer_name: string;
  internal: boolean;
  period_start: string;
  period_end: string;
  committed_duties: number | null;
  billed_duties: number | null;
  totals_status: string;
};

const fmt = (v: number) => Math.round(v).toLocaleString("en-IN");

/**
 * Admin dashboard (widget dashboard::w_duty_shortfall): client sites whose billed duties are 10% or
 * more below the agreement's standard (contract people × billing days; days passed so far while a
 * period runs). Each row opens the site's invoice for that period.
 */
export function DutyShortfallCard({
  rows,
  monthLabel,
}: {
  rows: DutyShortfallRow[];
  monthLabel: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const today = indiaToday();
  const { short, checked, missing, unmarked } = useMemo(() => {
    const list = rows
      .filter((r) => !r.internal && r.totals_status === "ready")
      .map((r) => ({
        r,
        s: dutyShortfall(
          r.committed_duties,
          r.billed_duties,
          { start: r.period_start, end: r.period_end },
          today,
        ),
      }))
      .filter((x): x is { r: DutyShortfallRow; s: NonNullable<typeof x.s> } => !!x.s);
    // A running period with nothing marked yet is "not marked", not a 100% shortfall.
    const notMarked = list.filter((x) => x.s.partial && x.s.actual === 0);
    const shortList = list
      .filter((x) => x.s.short && !(x.s.partial && x.s.actual === 0))
      .sort((a, b) => (a.s.pct ?? 0) - (b.s.pct ?? 0));
    return {
      short: shortList,
      checked: list.length,
      missing: shortList.reduce((t, x) => t - x.s.gap, 0),
      unmarked: notMarked.length,
    };
  }, [rows, today]);
  const visible = showAll ? short : short.slice(0, 8);

  return (
    <section className="rounded-3xl border border-border/60 bg-card p-4 sm:p-5" data-duty-shortfall>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Duties · {monthLabel}
          </p>
          <h3 className="mt-0.5 text-base font-semibold">Sites short on duty</h3>
          <p className="text-xs text-muted-foreground">
            Actual duties {Math.round(DUTY_SHORT_THRESHOLD * 100)}% or more below the agreement
            (running periods count the days passed so far).
          </p>
        </div>
        <div className="text-right">
          <p
            className={cn(
              "text-2xl font-semibold tabular-nums",
              short.length ? "text-destructive" : "text-emerald-600",
            )}
          >
            {short.length}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            of {checked} sites · {fmt(missing)} duties short
          </p>
        </div>
      </div>
      {checked === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border/60 px-3 py-4 text-center text-xs text-muted-foreground">
          Duty figures appear as each site's totals are recalculated.
        </p>
      ) : short.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-emerald-500/40 bg-emerald-500/5 px-3 py-4 text-center text-xs text-emerald-700">
          Every site is within {Math.round(DUTY_SHORT_THRESHOLD * 100)}% of its agreed duties.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
          {visible.map(({ r, s }) => (
            <li key={r.unit_id}>
              <Link
                to="/admin/invoice/$unitId"
                params={{ unitId: r.unit_id }}
                search={{ start: r.period_start, end: r.period_end } as never}
                className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/50"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={r.unit_name}>
                    {r.unit_name || r.unit_code}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {[r.unit_code, r.customer_name].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="w-28 shrink-0 max-sm:hidden">
                  <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-destructive"
                      style={{ width: `${Math.min(100, (s.actual / s.expected) * 100)}%` }}
                    />
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block text-sm font-semibold text-destructive">
                    −{Math.abs(Math.round((s.pct ?? 0) * 100))}%
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {fmt(s.actual)} / {fmt(s.expected)}
                    {s.partial ? " so far" : ""}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {unmarked > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {unmarked} more site{unmarked === 1 ? "" : "s"} have no attendance marked yet this period
          — not counted as short.
        </p>
      )}
      {short.length > 8 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-medium text-primary hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${short.length}`}
        </button>
      )}
    </section>
  );
}
