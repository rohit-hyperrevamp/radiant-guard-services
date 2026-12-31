import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { UserMinus } from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/FormField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/form-copy";
import { formatDate } from "@/lib/format";
import { TEAM_EXIT_QK, TEAM_EXIT_STATUS, askTeamExit, cancelTeamExit, declineTeamExit, fetchExitReasons, fetchTeamExits, type TeamExit } from "@/lib/team-exits";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

export function useTeamExits(scope: "mine" | "team" | "hiring", enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: [...TEAM_EXIT_QK, scope], queryFn: () => fetchTeamExits(scope), enabled: session && enabled, refetchInterval: 60_000 });
}
const who = (x: { full_name: string; employee_code: string | null }) => [x.full_name, x.employee_code].filter(Boolean).join(" · ");

/** Last day + reason + send. Recruitment does the exit; the person keeps working until then. */
export function AskExitDialog({ person, onClose }: { person: { id: string; full_name: string; employee_code: string | null }; onClose: () => void }) {
  const qc = useQueryClient();
  const reasons = useQuery({ queryKey: ["exit-reasons"], queryFn: fetchExitReasons, staleTime: 600_000 });
  const [day, setDay] = useState(indiaDate());
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const sent = useRef(false); // a double tap sends once
  const send = useMutation({
    mutationFn: () => askTeamExit(person.id, day, reason, note.trim()),
    onSuccess: () => { toast.success("Sent to Recruitment. You will see the answer here."); void qc.invalidateQueries({ queryKey: TEAM_EXIT_QK }); onClose(); },
    onError: (e) => { sent.current = false; toast.error(errorText(e, "Could not send. Try again.")); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !send.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md" data-testid="ask-exit">
        <DialogHeader>
          <DialogTitle>Offboard {person.full_name}?</DialogTitle>
          <DialogDescription>Recruitment gets this request and does the exit. Nothing changes for the person until then.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4">
          <FormField label="Last working day" required><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></FormField>
          <FormField label="Reason" required>
            <div className="grid grid-cols-2 gap-2">
              {(reasons.data ?? []).map((r) => (
                <button key={r.id} type="button" aria-pressed={reason === r.id} onClick={() => setReason(r.id)}
                  className={cn("min-h-[44px] rounded-2xl border px-3 text-sm font-medium", reason === r.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted/40")}>{r.name}</button>
              ))}
            </div>
          </FormField>
          <FormField label="Note" optional><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything Recruitment should know" /></FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={send.isPending}>Cancel</Button>
          <Button data-no-confirm="true" onClick={() => { if (sent.current) return; sent.current = true; send.mutate(); }} disabled={!day || !reason || send.isPending}>{send.isPending ? "Sending…" : "Send to Recruitment"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What I asked and where it stands, under My Team. */
export function MyExitRequests() {
  const qc = useQueryClient();
  const q = useTeamExits("mine");
  const back = useMutation({
    mutationFn: cancelTeamExit,
    onSuccess: () => { toast.success("Request taken back"); void qc.invalidateQueries({ queryKey: TEAM_EXIT_QK }); },
    onError: (e) => { toast.error(errorText(e, "Could not take it back")); void qc.invalidateQueries({ queryKey: TEAM_EXIT_QK }); },
  });
  const rows = (q.data ?? []).filter((r) => r.status !== "cancelled").slice(0, 5);
  if (!rows.length) return null;
  return (
    <ul className="divide-y divide-border rounded-2xl bg-card px-4" aria-label="Exit requests">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">Exit: {who(r)}</span>
            <span className="block text-xs text-muted-foreground">{r.status === "declined" ? `Reason: ${r.decision_note}` : `Last day ${formatDate(r.last_day)} · ${r.reason}`}</span></span>
          <Badge variant={r.status === "declined" ? "destructive" : "outline"} className="whitespace-nowrap font-normal">{TEAM_EXIT_STATUS[r.status]}</Badge>
          {r.status === "requested" && <Button size="sm" variant="ghost" disabled={back.isPending} onClick={() => back.mutate(r.id)}>Take back</Button>}
        </li>
      ))}
    </ul>
  );
}

/** Hiring desk: exits managers ask for, on the side this recruiter handles. */
export function ExitRequestsInbox({ canDecide }: { canDecide: boolean }) {
  const q = useTeamExits("hiring", canDecide);
  const [declining, setDeclining] = useState<TeamExit | null>(null);
  const rows = q.data ?? [];
  if (!canDecide || !rows.length) return null;
  return (
    <section id="exit-requests" className="rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-medium"><UserMinus className="h-4 w-4 text-warning" />People to offboard <span className="text-muted-foreground">· {rows.length}</span></h2>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="truncate text-sm font-medium">{who(r)}</p>
              <p className="text-xs text-muted-foreground">{[r.designation, r.department].filter(Boolean).join(" · ")}</p>
              <p className="text-[13px]">Last day {formatDate(r.last_day)} · {r.reason} · asked by {r.requested_by}</p>
              {r.note && <p className="break-words text-xs text-muted-foreground">{r.note}</p>}
            </div>
            {r.status === "started" ? <Badge variant="outline">Collecting uniform and things</Badge> : (
              <div className="flex gap-2">
                <Button asChild size="sm"><Link to="/admin/employees" search={{ exit: r.candidate_id }}>Start exit</Link></Button>
                <Button size="sm" variant="outline" onClick={() => setDeclining(r)}>Decline</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {declining && <DeclineDialog row={declining} onClose={() => setDeclining(null)} />}
    </section>
  );
}

function DeclineDialog({ row, onClose }: { row: TeamExit; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => declineTeamExit(row.id, note.trim()),
    onSuccess: () => { toast.success("Declined. The manager is told."); void qc.invalidateQueries({ queryKey: TEAM_EXIT_QK }); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Decline the exit of {row.full_name}?</DialogTitle><DialogDescription>{row.requested_by} reads your reason.</DialogDescription></DialogHeader>
        <FormField label="Reason" required><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Still serving the notice period" /></FormField>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" data-no-confirm="true" disabled={!note.trim() || save.isPending} onClick={() => save.mutate()}>Decline</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
