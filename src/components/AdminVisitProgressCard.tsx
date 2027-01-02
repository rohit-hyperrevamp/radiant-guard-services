import { istDate } from "@/lib/dashboard-base";
import { pollMs } from "@/lib/device-perf";
import { CardInfo } from "@/components/WhyHint";
import { dateRangeLabel } from "@/lib/date-range-label";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { NEGATIVE, PAGE, SlitBar, SlitRing, VizStat } from "@/components/viz/Viz";
import { supabase } from "@/integrations/supabase/client";
import { resolveRange, type RangePreset } from "@/lib/field-visits";
import { FieldSenseRangeFilter } from "@/components/FieldSenseRangeFilter";

type Row = {
  id: string;
  candidate_id: string;
  unit_id: string;
  visit_date: string;
  check_in_at: string;
  check_out_at: string | null;
  customer_rating: number | null;
  candidate: { full_name: string | null; employee_code: string | null } | null;
  unit: {
    name: string | null;
    code: string | null;
    customer: { name: string | null } | null;
  } | null;
};

function whenAgo(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function fmtHm(from: string, to?: string | null) {
  const ms = (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime();
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

export function AdminVisitProgressCard() {
  const [preset, setPreset] = useState<RangePreset>("today");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const range = useMemo(
    () => resolveRange(preset, customStart || null, customEnd || null),
    [preset, customStart, customEnd],
  );

  const q = useQuery({
    queryKey: ["admin-visit-progress", range.start, range.end],
    refetchInterval: () => pollMs(30_000),
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase
        .from("field_visits" as never)
        .select(
          "id, candidate_id, unit_id, visit_date, check_in_at, check_out_at, customer_rating, " +
            "candidate:candidates!inner(full_name, employee_code), " +
            "unit:units!inner(name, code, customer:customers(name))",
        )
        .gte("visit_date", range.start)
        .lte("visit_date", range.end)
        .order("check_in_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });

  const rows = q.data ?? [];
  // A visit of an earlier day without a check-out was never closed; nobody is there now.
  const today = istDate();
  const inProgress = rows.filter((r) => !r.check_out_at && r.visit_date === today);
  const notClosed = rows.filter((r) => !r.check_out_at && r.visit_date !== today).length;
  const completed = rows.filter((r) => r.check_out_at);
  const officers = new Set(inProgress.map((r) => r.candidate_id)).size;
  const avgRating = (() => {
    const rated = completed.filter((r) => r.customer_rating != null);
    if (!rated.length) return null;
    const s = rated.reduce((a, r) => a + (r.customer_rating ?? 0), 0);
    return Math.round((s / rated.length) * 10) / 10;
  })();

  return (
    <section className="@container rounded-[var(--r-card)] bg-card">
      <header className="space-y-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Site visits
          </div>
          <h3 className="mt-0.5 font-display text-[17px] font-medium text-foreground">
            Completed vs in-progress · {range.label}<CardInfo k="visit_progress" />
          </h3>
        </div>
        <FieldSenseRangeFilter
          bare
          preset={preset}
          onPresetChange={setPreset}
          customStart={customStart}
          customEnd={customEnd}
          onCustomChange={(s, e) => { setCustomStart(s); setCustomEnd(e); }}
          resolvedLabel={dateRangeLabel(range.start, range.end)}
        />
      </header>

      <div className="grid grid-cols-1 gap-2 px-4 py-3 @sm:grid-cols-2 sm:gap-3 sm:px-5 @3xl:grid-cols-4">
        <VizStat
          label="Completed"
          value={completed.length}
          sub={rows.length ? `of ${rows.length} visits${notClosed ? ` · ${notClosed} never checked out` : ""}` : "No visits yet"}
          chartSide
          chart={
            <SlitRing
              size={48}
              segments={24}
              series={
                rows.length
                  ? [
                      { label: "Completed", value: completed.length, color: PAGE },
                      { label: "In progress", value: inProgress.length, color: "oklch(0.76 0.15 75)" },
                    ]
                  : undefined
              }
            >
              <span className="text-[11px] font-medium tabular-nums text-foreground">
                {rows.length ? `${Math.round((100 * completed.length) / rows.length)}%` : "—"}
              </span>
            </SlitRing>
          }
        />
        <VizStat
          label="In progress"
          value={inProgress.length}
          sub="Checked in, not out"
          chart={<SlitBar value={inProgress.length} max={Math.max(1, rows.length)} segments={24} height={9} color="oklch(0.76 0.15 75)" />}
        />
        <VizStat
          label="Live officers"
          value={officers}
          sub="On a site right now"
          chart={<SlitBar value={officers} max={Math.max(1, inProgress.length)} segments={24} height={9} />}
        />
        <VizStat
          label="Avg rating"
          value={avgRating ?? "—"}
          sub="Customer rating out of 5"
          chart={<SlitBar value={avgRating ?? 0} max={5} segments={5} height={9} color={avgRating != null && avgRating < 3 ? NEGATIVE : PAGE} />}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 px-4 pb-4 sm:px-5 sm:pb-5 @xl:grid-cols-2">
        <Column
          title="In progress"
          tone="amber"
          empty="No visits in progress."
          rows={inProgress}
          isLoading={q.isLoading}
          renderMeta={(r) => (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
              </span>
              {fmtHm(r.check_in_at)} · in {whenAgo(r.check_in_at)}
            </span>
          )}
        />
        <Column
          title="Completed"
          tone="emerald"
          empty={preset === "today" ? "No visits completed yet today." : "No completed visits in this range."}
          rows={completed}
          isLoading={q.isLoading}
          renderMeta={(r) => (
            <span className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <span>{fmtHm(r.check_in_at, r.check_out_at)}</span>
              {r.customer_rating != null && (
                <span className="inline-flex items-center gap-0.5">
                  <Star className="h-3 w-3 fill-current" />
                  {r.customer_rating}
                </span>
              )}
            </span>
          )}
        />
      </div>
    </section>
  );
}

function Column({
  title, tone, rows, isLoading, empty, renderMeta,
}: {
  title: string;
  tone: "emerald" | "amber";
  rows: Row[];
  isLoading: boolean;
  empty: string;
  renderMeta: (r: Row) => React.ReactNode;
}) {
  const dot = tone === "emerald" ? "bg-emerald-500" : "bg-amber-500";
  return (
    <div className="rounded-[var(--r-inner)] bg-secondary/60">
      <div className="flex items-center justify-between border-b border-border/50 px-3 py-2">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-foreground">
          <span className={"h-1.5 w-1.5 rounded-full " + dot} />
          {title}
        </div>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">
          {rows.length}
        </span>
      </div>
      <ul className="max-h-[280px] divide-y divide-border/50 overflow-y-auto">
        {isLoading && (
          <li className="px-3 py-6 text-center text-xs text-muted-foreground">Loading…</li>
        )}
        {!isLoading && rows.length === 0 && (
          <li className="px-3 py-6 text-center text-xs text-muted-foreground">{empty}</li>
        )}
        {rows.map((r) => {
          const unitLabel = [r.unit?.customer?.name, r.unit?.name].filter(Boolean).join(" — ") || "Client";
          return (
            <li key={r.id} className="px-3 py-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-foreground">{unitLabel}</div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {r.candidate?.full_name ?? "—"} · {r.candidate?.employee_code ?? ""}
                  </div>
                </div>
                <div className="shrink-0 text-right text-[11px] font-semibold">
                  {renderMeta(r)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
