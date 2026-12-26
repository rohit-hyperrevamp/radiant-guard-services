import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarX2, ClipboardCheck, Phone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { AssignDutyDialog, type AssignDutyPrefill } from "@/components/duty/AssignDutyDialog";
import { FreePeople } from "@/components/duty/FreePeople";
import { cn } from "@/lib/utils";
import { istTimeLabel } from "@/lib/workday";
import { todayIST } from "@/lib/duty-assignments";
import { ABSENCES_KEY, fetchAbsences, handleAbsence, type AbsenceRow } from "@/lib/shift-start";

const OUTCOME: Record<NonNullable<AbsenceRow["outcome"]>, string> = { working: "Asked to work", leave: "Leave", absent: "Absent" };

/**
 * Field officer home (owner 16-Dec): people who said "I can't come today" — reason, Call, then decide:
 * Work today (they are told to log in), Leave or Absent (they are told; mark the day on the sheet).
 * `whenAsked`: on the main dashboard it shows only from its notice (?absences=1) — the HR executive or
 * operations manager who is told when the site has no field officer.
 */
export function AbsencesCard({ whenAsked = false }: { whenAsked?: boolean }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { absences?: unknown };
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ABSENCES_KEY, enabled: session && (!whenAsked || !!search.absences), queryFn: fetchAbsences, refetchInterval: 60_000 });
  useEffect(() => {
    if (search.absences && ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [search.absences, q.isSuccess]);
  const decide = useMutation({
    mutationFn: (a: { id: string; outcome: "working" | "leave" | "absent" }) => handleAbsence(a.id, a.outcome),
    onSuccess: (_v, a) => {
      toast.success(a.outcome === "working" ? "They were asked to start duty" : a.outcome === "leave" ? "Leave noted — mark it on the sheet" : "Absent noted — mark it on the sheet");
      void qc.invalidateQueries({ queryKey: ABSENCES_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const [cover, setCover] = useState<AssignDutyPrefill | null>(null);
  const rows = q.data ?? [];
  if (!rows.length || (whenAsked && !search.absences)) return null;
  return (
    <div ref={ref} className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><CalendarX2 className="h-4 w-4 text-red-500" /> Can't come today</h2>
      <ul className="mt-2 divide-y">
        {rows.map((r) => (
          <li key={r.id} className={cn("py-3", r.status === "open" && "-mx-2 rounded-xl bg-red-500/5 px-2")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{r.person}{r.person_code ? ` · ${r.person_code}` : ""}</div>
                <div className="truncate text-xs text-muted-foreground">{r.unit_code} {r.unit_name} · {istTimeLabel(r.created_at)}</div>
                <div className="mt-1 text-xs text-red-600 dark:text-red-300">{r.reason}{r.note ? ` — “${r.note}”` : ""}</div>
              </div>
              {r.outcome && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{OUTCOME[r.outcome]}</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {r.mobile && <Button asChild size="sm" variant="outline"><a href={`tel:${r.mobile}`}><Phone className="mr-1 h-3.5 w-3.5" /> Call</a></Button>}
              {r.status === "open" && (
                <>
                  <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, outcome: "working" })}>Work today</Button>
                  <Button size="sm" variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, outcome: "leave" })}>Leave</Button>
                  <Button size="sm" variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, outcome: "absent" })}>Absent</Button>
                </>
              )}
              {r.unit_id && r.status === "handled" && r.outcome !== "working" && (
                <Button asChild size="sm" variant="ghost">
                  <Link to="/admin/attendance/$unitId" params={{ unitId: r.unit_id }} search={{ today: 1 }}><ClipboardCheck className="mr-1 h-3.5 w-3.5" /> Mark on sheet</Link>
                </Button>
              )}
            </div>
            {r.unit_id && r.outcome !== "working" && r.notice_date >= todayIST() && (
              <FreePeople
                unitId={r.unit_id}
                from={r.notice_date}
                leaveOut={r.candidate_id}
                onPick={(p) => setCover({ person: p, site: { unit_id: r.unit_id!, code: r.unit_code, name: r.unit_name, org: null }, from: r.notice_date })}
              />
            )}
          </li>
        ))}
      </ul>
      <AssignDutyDialog open={!!cover} prefill={cover} onOpenChange={(o) => { if (!o) setCover(null); }} />
    </div>
  );
}
