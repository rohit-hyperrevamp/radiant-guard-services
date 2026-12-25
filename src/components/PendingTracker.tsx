import { useMemo, useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BellRing, CalendarClock, FileCheck2, Hourglass, Route as RouteIcon, RotateCcw, UserPlus, Workflow } from "lucide-react";
import { toast } from "sonner";
import { pollMs } from "@/lib/device-perf";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { isPendingLate } from "@/lib/pending-age";
import { splitPendingLink } from "@/lib/my-pending";
import { cn } from "@/lib/utils";

export type PendingItem = {
  kind: "approval" | "interview" | "rehire" | "documents" | "travel";
  id: string;
  title: string;
  workflow: string;
  step: string | null;
  waiting_on: string[];
  waiting_count: number;
  since: string;
  link: string;
  mine_to_act: boolean;
  requested_by_me: boolean;
  can_nudge: boolean;
  last_nudged_at: string | null;
};

export const PENDING_QK = ["pending-overview"] as const;

export function usePendingOverview() {
  return useQuery({
    queryKey: PENDING_QK,
    refetchInterval: () => pollMs(60_000),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pending_overview" as never);
      if (error) throw error;
      return (data ?? []) as unknown as PendingItem[];
    },
  });
}

const age = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (h < 0) {
    const d = -h / 24;
    return d >= 1 ? `in ${Math.round(d)}d` : `in ${Math.max(1, Math.round(-h))}h`;
  }
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)}h`;
  return `${Math.round(h / 24)}d`;
};
const tone = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h >= 72 ? "text-destructive bg-destructive/10" : h >= 24 ? "text-amber-700 bg-amber-500/10 dark:text-amber-300" : "text-muted-foreground bg-muted";
};
const KIND_ICON = { approval: Workflow, interview: CalendarClock, rehire: RotateCcw, documents: FileCheck2, travel: RouteIcon } as const;

/**
 * Everything waiting on someone: which step, who it waits on, for how long — with a Remind button that
 * re-notifies those people. Scope comes from the database: leadership sees all, recruiters see hiring,
 * everyone sees their own requests and what waits on them.
 */
export function PendingTracker({
  title = "Waiting on people",
  filter,
  limit = 8,
  emptyText = "Nothing is waiting — all clear.",
  className,
  hideWhenEmpty = false,
  onOpen,
}: {
  /** Open a row on this page instead of following its link; return false to follow the link. */
  onOpen?: (i: PendingItem) => boolean;
  hideWhenEmpty?: boolean;
  title?: string;
  filter?: (i: PendingItem) => boolean;
  limit?: number;
  emptyText?: string;
  className?: string;
}) {
  const q = usePendingOverview();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(() => (q.data ?? []).filter((i) => !filter || filter(i)), [q.data, filter]);
  const mine = rows.filter((r) => r.mine_to_act).length;
  const late = rows.filter((r) => isPendingLate(r.since)).length;
  const shown = showAll ? rows : rows.slice(0, limit);

  async function nudge(i: PendingItem) {
    setBusy(i.id);
    const { data, error } = await supabase.rpc("pending_nudge" as never, { _kind: i.kind, _id: i.id } as never);
    setBusy(null);
    if (error) return toast.error(error.message);
    toast.success(`Reminder sent to ${Number(data) || i.waiting_on.length || 1} ${Number(data) === 1 ? "person" : "people"}`);
    void qc.invalidateQueries({ queryKey: PENDING_QK });
  }

  if (q.error) return null;
  if (hideWhenEmpty && !q.isLoading && rows.length === 0) return null;
  return (
    <section className={cn("overflow-hidden rounded-2xl border border-border/60 bg-card/80", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Hourglass className="h-4 w-4 text-accent" />
          <span className="flex items-center">{title}<CardInfo k="pending_approvals" /></span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{rows.length}</span>
        </div>
        <div className="flex gap-1.5 text-[11px] font-semibold">
          {mine > 0 && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-accent">{mine} need you</span>}
          {late > 0 && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-destructive">{late} over 3 days</span>}
        </div>
      </div>
      {q.isLoading ? (
        <p className="p-4 text-xs text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {shown.map((i) => {
            const Icon = KIND_ICON[i.kind] ?? UserPlus;
            const nudgedRecently = i.last_nudged_at && Date.now() - new Date(i.last_nudged_at).getTime() < 30 * 60_000;
            return (
              <li key={`${i.kind}:${i.id}`} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <Link to={splitPendingLink(i.link).to as never} search={splitPendingLink(i.link).search as never} onClick={(e) => { if (onOpen?.(i)) e.preventDefault(); }} className="group flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold group-hover:text-accent">{i.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span>{i.workflow}{i.step ? ` · ${i.step}` : ""}</span>
                      <span>
                        {i.mine_to_act ? <b className="text-accent">Waiting on you</b> : i.waiting_on.length
                          ? `Waiting on ${i.waiting_on.slice(0, 3).join(", ")}${i.waiting_count > 3 ? ` +${i.waiting_count - 3}` : ""}`
                          : <b className="text-destructive">No approver set — fix in Workflow Manager</b>}
                      </span>
                    </span>
                  </span>
                </Link>
                <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", tone(i.since))}>{age(i.since)}</span>
                  {i.can_nudge && !i.mine_to_act && i.waiting_count > 0 && (
                    <Button size="sm" variant="outline" className="h-8 rounded-full" disabled={busy === i.id || !!nudgedRecently} onClick={() => nudge(i)}
                      title={nudgedRecently ? "Reminded in the last 30 minutes" : "Send a reminder notification"}>
                      <BellRing className="mr-1 h-3.5 w-3.5" />{nudgedRecently ? "Reminded" : "Remind"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > limit && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="w-full border-t border-border/60 px-4 py-2 text-xs font-semibold text-accent hover:bg-accent/5">
          {showAll ? "Show less" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}
