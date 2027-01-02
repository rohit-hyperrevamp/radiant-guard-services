import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { ArrowRightLeft, CalendarClock, Check, Phone, Repeat, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import { AssignDutyDialog, type AssignDutyPrefill } from "@/components/duty/AssignDutyDialog";
import { FreePeople } from "@/components/duty/FreePeople";
import {
  cancelDuty, dutyDatesLabel, dutyTimeLabel, fetchDuties, markDutyFollowed, SENT_DUTIES_KEY, todayIST, type DutyPerson, type DutyRow,
} from "@/lib/duty-assignments";

const STATUS: Record<DutyRow["status"], { label: string; cls: string }> = {
  pending: { label: "Waiting", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-300" },
  accepted: { label: "Accepted", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" },
  declined: { label: "Declined", cls: "bg-red-500/15 text-red-600 dark:text-red-300" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
  completed: { label: "Finished", cls: "bg-muted text-muted-foreground" },
};

/**
 * Field officer home: "Assign duty" + the duties this officer sent. Declined ones (reason, note) and ones
 * whose last day is today come first with Call / Reassign / Next duty / Done — polled every 60 s.
 */
export function DutiesSentCard({ openNew = 0 }: { /** Goes up by one each time the page asks for a new, empty duty form. */ openNew?: number } = {}) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { duties?: unknown };
  const ref = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<{ open: boolean; prefill: AssignDutyPrefill | null }>({ open: false, prefill: null });
  const [showAll, setShowAll] = useState(false);
  const q = useQuery({ queryKey: SENT_DUTIES_KEY, enabled: session, queryFn: () => fetchDuties("sent"), refetchInterval: 60_000 });

  useEffect(() => {
    if (search.duties && ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [search.duties, q.isSuccess]);

  useEffect(() => {
    if (openNew > 0) setDialog({ open: true, prefill: null });
  }, [openNew]);

  const refresh = () => void qc.invalidateQueries({ queryKey: SENT_DUTIES_KEY });
  const done = useMutation({ mutationFn: markDutyFollowed, onSuccess: refresh, onError: (e: Error) => toast.error(e.message) });
  const cancel = useMutation({ mutationFn: cancelDuty, onSuccess: () => { toast.success("Duty cancelled — the employee was told"); refresh(); }, onError: (e: Error) => toast.error(e.message) });

  const rows = q.data ?? [];
  const today = todayIST();
  const needs = (r: DutyRow) => !r.followed_up && (r.status === "declined" || r.last_day);
  // Waiting or accepted, and not over yet: it can still be called off.
  const stillOn = (r: DutyRow) => r.status === "pending" || (r.status === "accepted" && r.end_date >= today);
  const live = rows.filter((r) => needs(r) || r.status === "pending" || (r.status === "accepted" && r.end_date >= today));
  const shown = showAll ? rows : live.slice(0, 8);

  const personOf = (r: DutyRow) => ({
    candidate_id: r.candidate_id, code: r.person_code, name: r.person, designation: r.role,
    home_unit_id: r.home_unit_id, home_code: r.home_code, home: r.home_name,
  });
  const reassign = (r: DutyRow, to?: DutyPerson) =>
    setDialog({ open: true, prefill: { person: to ?? personOf(r), site: { unit_id: r.unit_id, code: r.unit_code, name: r.unit_name, org: null }, designationId: r.designation_id, dutyHours: r.duty_hours, otHours: r.is_ot ? r.ot_hours : null, start: r.start_time.slice(0, 5), shift: r.shift, replacesId: r.id, from: r.duty_date, to: r.end_date } });
  const nextDuty = (r: DutyRow) => setDialog({ open: true, prefill: { person: personOf(r), from: addDay(r.end_date), replacesId: null } });

  return (
    <div ref={ref} className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold"><ArrowRightLeft className="h-4 w-4 text-primary" /> Assign duty</h2>
          <p className="truncate text-xs text-muted-foreground">Send an employee — or yourself — to a client for a day or more</p>
        </div>
        <Button size="sm" onClick={() => setDialog({ open: true, prefill: null })}>
          <UserPlus className="mr-1 h-4 w-4" /> Assign
        </Button>
      </div>

      {shown.length > 0 && (
        <ul className="mt-3 divide-y">
          {shown.map((r) => (
            <li key={r.id} className={cn("py-3", needs(r) && "-mx-2 rounded-xl bg-red-500/5 px-2")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{r.person}{r.person_code ? ` · ${r.person_code}` : ""}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {r.unit_code} {r.unit_name} · {r.role ?? "—"}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {dutyDatesLabel(r.duty_date, r.end_date)} · {dutyTimeLabel(r.start_time)} · {r.is_ot ? `OT ${r.ot_hours} h` : `${r.duty_hours} h`}
                    {r.is_ot && r.ot_started_at ? (r.ot_ended_at ? " · OT done" : " · OT running") : ""}
                  </div>
                  {r.status === "declined" && (
                    <div className="mt-1 text-xs text-red-600 dark:text-red-300">
                      Reason: {r.decline_reason}{r.decline_note ? ` — “${r.decline_note}”` : ""}
                    </div>
                  )}
                  {r.last_day && !r.followed_up && (
                    <div className="mt-1 flex items-center gap-1 text-xs text-amber-600 dark:text-amber-300">
                      <CalendarClock className="h-3.5 w-3.5" /> Last day today — next duty, or back to {r.home_code ?? "their own site"} tomorrow
                    </div>
                  )}
                </div>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[r.status].cls)}>{r.last_day && r.status === "accepted" ? "Ends today" : STATUS[r.status].label}</span>
              </div>
              {(needs(r) || stillOn(r)) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.person_mobile && (
                    <Button asChild size="sm" variant="outline"><a href={`tel:${r.person_mobile}`}><Phone className="mr-1 h-3.5 w-3.5" /> Call</a></Button>
                  )}
                  {r.status === "declined" && (
                    <Button size="sm" onClick={() => reassign(r)}><Repeat className="mr-1 h-3.5 w-3.5" /> Reassign</Button>
                  )}
                  {r.last_day && (
                    <Button size="sm" onClick={() => nextDuty(r)}><ArrowRightLeft className="mr-1 h-3.5 w-3.5" /> Next duty</Button>
                  )}
                  {needs(r) && (
                    <Button size="sm" variant="ghost" disabled={done.isPending} onClick={() => done.mutate(r.id)}>
                      <Check className="mr-1 h-3.5 w-3.5" /> {r.last_day ? "Back to own site" : "Done"}
                    </Button>
                  )}
                  {stillOn(r) && (
                    <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>
                      <X className="mr-1 h-3.5 w-3.5" /> Cancel
                    </Button>
                  )}
                </div>
              )}
              {r.status === "declined" && needs(r) && r.end_date >= today && (
                <FreePeople unitId={r.unit_id} from={r.duty_date < today ? today : r.duty_date} to={r.end_date} leaveOut={r.candidate_id} onPick={(p) => reassign(r, p)} />
              )}
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown.length && (
        <button type="button" className="mt-2 text-xs font-medium text-primary" onClick={() => setShowAll(true)}>Show all {rows.length} (last 45 days)</button>
      )}

      <AssignDutyDialog open={dialog.open} prefill={dialog.prefill} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </div>
  );
}

function addDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
