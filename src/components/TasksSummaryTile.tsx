import { Fragment } from "react";
import { Link } from "@tanstack/react-router";
import { CardInfo } from "@/components/WhyHint";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ClipboardList } from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from '@/lib/supabase-ready';

import { TileNumber } from "@/components/TileNumber";
import { ACCENT_TILE_BG } from "@/components/tile-theme";
import { SlitRing } from "@/components/viz/Viz";

type Sum = {
  total: number;
  open: number;
  notResponded: number;
  overdue: number;
  completed: number;
  review: number;
};

/** Shared task counts for the dashboard tiles (assigned to me / created by me). */
export function useTaskSummary() {
  const ready = useHasSupabaseSession();
  return useQuery({
    queryKey: ["tasks-summary-tile"],
    enabled: ready,
    // Polled once a minute; a fresh mount within that minute reuses the value.
    staleTime: 60_000,
    refetchInterval: () => pollMs(60_000),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('task_summary_counts' as never);
      if (error) throw error;
      return data as unknown as { mine: Sum; created: Sum } | null;
    },
  });
}

/** One square for tasks assigned to me and tasks I created. */
export function TasksSummaryTile({ summary }: { summary: { mine: Sum; created: Sum } | null }) {
  const rows = [
    { label: "Mine", counts: summary?.mine },
    { label: "Created", counts: summary?.created },
  ];
  // Share of my own tasks that are done (ring beside the title).
  const mineTotal = summary?.mine?.total ?? 0;
  const mineDone = summary?.mine?.completed ?? 0;
  return (
    <Link
      data-panel="true"
      to="/admin/tasks"
      search={{} as never}
      className={`@container dashboard-summary-tile task-summary-tile group relative flex h-full min-h-[124px] min-w-0 flex-col rounded-[var(--r-card)] border border-border/40 ${ACCENT_TILE_BG.violet} p-3 transition-all duration-200 hover:-translate-y-0.5 sm:min-h-[172px] sm:p-5`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="dashboard-tile-title flex items-center gap-1.5 font-display text-[13px] font-medium text-foreground sm:text-[15px]">
          <ClipboardList className="h-3.5 w-3.5 shrink-0" />
          <span>Tasks<CardInfo k="tasks" /></span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {mineTotal > 0 && (
            <SlitRing value={mineDone} max={mineTotal} size={40} segments={22} className="hidden @min-[13rem]:block @xl:hidden">
              <span className="text-[9px] font-medium tabular-nums text-foreground">{Math.round((100 * mineDone) / mineTotal)}%</span>
            </SlitRing>
          )}
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-card text-foreground ring-1 ring-border sm:h-10 sm:w-10">
            <ArrowUpRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </span>
        </span>
      </div>
      <div className="mt-auto flex min-w-0 items-end gap-6">
      {/* Narrow square (two per row on a phone): one line per state, so every word stays readable. */}
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 pt-1 text-[11px] leading-4 text-muted-foreground @min-[15rem]:hidden">
        <span /><span className="text-right">Mine</span><span className="text-right">Created</span>
        {([["Open", "open"], ["Done", "completed"], ["No reply", "notResponded"], ["Overdue", "overdue"]] as const).map(([label, key]) => (
          <Fragment key={key}>
            <span>{label}</span>
            {rows.map((r) => <span key={r.label} className="text-right text-[13px] font-medium tabular-nums text-foreground">{r.counts?.[key] ?? 0}</span>)}
          </Fragment>
        ))}
      </div>
      <div className="hidden min-w-0 flex-1 grid-cols-[minmax(42px,1.25fr)_repeat(4,minmax(0,1fr))] items-center gap-x-1 gap-y-1.5 text-center @min-[15rem]:grid sm:gap-y-2 @xl:max-w-[440px]">
        <span />
        {["Open", "Done", "No reply", "Overdue"].map((label) => (
          <TileNumber
            variant="label"
            key={label}
            className="text-[11px] leading-tight text-muted-foreground"
          >
            {label}
          </TileNumber>
        ))}
        {rows.map(({ label, counts }) => (
          <TaskRow key={label} label={label} counts={counts} />
        ))}
      </div>
      {/* Wide tile: done share of my tasks and of the tasks I created, as slit rings. */}
      <div className="hidden shrink-0 items-center gap-5 @xl:flex">
        {rows.map(({ label, counts }) => {
          const total = counts?.total ?? 0;
          const done = counts?.completed ?? 0;
          return (
            <div key={label} className="flex flex-col items-center gap-1.5">
              <SlitRing value={done} max={Math.max(1, total)} size={62} segments={28}>
                <span className="text-[11px] font-medium tabular-nums text-foreground">
                  {total > 0 ? `${Math.round((100 * done) / total)}%` : "—"}
                </span>
              </SlitRing>
              <span className="text-[11px] text-muted-foreground">{label} done</span>
            </div>
          );
        })}
      </div>
      </div>
    </Link>
  );
}
function TaskRow({ label, counts }: { label: string; counts: Sum | undefined }) {
  return (
    <>
      <TileNumber
        variant="label"
        className="text-left text-[11px] leading-tight text-muted-foreground"
      >
        {label}
      </TileNumber>
      {[counts?.open, counts?.completed, counts?.notResponded, counts?.overdue].map(
        (value, index) => (
          <TileNumber
            key={index}
            className="font-display text-[15px] font-medium text-foreground sm:text-[19px]"
          >
            {value ?? 0}
          </TileNumber>
        ),
      )}
    </>
  );
}
