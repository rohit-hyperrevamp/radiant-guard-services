import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarCheck2, CalendarX2, UserRoundCog } from "lucide-react";
import { toast } from "sonner";
import { EmployeePicker } from "@/components/EmployeePicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtDateTime, recDb, type RecInterview } from "@/lib/recruitment";
import { cn } from "@/lib/utils";

/** Interviewer's answer to a scheduled round, as a small badge. Nothing for decided rounds. */
export function InterviewResponseBadge({ interview, className }: { interview: RecInterview; className?: string }) {
  if (interview.status !== "scheduled") return null;
  const r = interview.response ?? "pending";
  const label = r === "accepted" ? "Confirmed" : r === "declined" ? "Declined" : "Awaiting confirmation";
  return (
    <span
      title={r === "declined" && interview.response_note ? interview.response_note : undefined}
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
        r === "accepted" && "bg-primary/15 text-primary",
        r === "declined" && "bg-destructive/15 text-destructive",
        r === "pending" && "bg-amber-500/15 text-amber-700 dark:text-amber-300",
        className,
      )}
    >
      {label}
    </span>
  );
}

/** The assigned interviewer confirms the slot, or says they can't take it (the recruiter is told and reassigns). */
export function InterviewResponseBar({ interview, onDone }: { interview: RecInterview; onDone?: () => void }) {
  const qc = useQueryClient();
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (interview.status !== "scheduled") return null;
  const r = interview.response ?? "pending";

  async function respond(accept: boolean) {
    if (!accept && !note.trim()) return toast.error("Say why you can't take it, so the recruiter can plan");
    setBusy(true);
    const { error } = await recDb.rpc("rec_respond_interview", { _interview_id: interview.id, _accept: accept, _note: note.trim() });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(accept ? "Confirmed — the recruiter has been told" : "Declined — the recruiter will reassign it");
    setDeclining(false);
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onDone?.();
  }

  if (r === "declined") {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
        You said you can't take this interview{interview.response_note ? ` — “${interview.response_note}”` : ""}. The recruiter has been told and will reassign it.
        <Button size="sm" variant="link" className="h-auto px-1" disabled={busy} onClick={() => respond(true)}>I can take it after all</Button>
      </div>
    );
  }
  return (
    <div className={cn("space-y-2 rounded-xl border p-3", r === "accepted" ? "border-primary/30 bg-primary/5" : "border-amber-500/40 bg-amber-500/5")}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          {r === "accepted" ? `You confirmed this interview · ${fmtDateTime(interview.scheduled_at)}` : `Can you take this interview on ${fmtDateTime(interview.scheduled_at)}?`}
        </span>
        <div className="flex gap-2">
          {r !== "accepted" && (
            <Button size="sm" disabled={busy} onClick={() => respond(true)}><CalendarCheck2 className="mr-1 h-4 w-4" />Yes, I'll take it</Button>
          )}
          {!declining && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDeclining(true)}><CalendarX2 className="mr-1 h-4 w-4" />Can't take it</Button>
          )}
        </div>
      </div>
      {declining && (
        <div className="space-y-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. On a client visit that day — free after 4 pm, or ask Ramesh" />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDeclining(false)}>Back</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => respond(false)}>Send to recruiter</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReassignInterviewDialog({ interview, candidateName, onClose }: { interview: RecInterview; candidateName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [to, setTo] = useState("");
  const [reason, setReason] = useState(interview.response === "declined" ? interview.response_note ?? "" : "");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!to) return toast.error("Pick the new interviewer");
    setBusy(true);
    const { data, error } = await recDb.rpc("rec_reassign_interview", { _interview_id: interview.id, _interviewer: to, _reason: reason.trim() });
    setBusy(false);
    if (error) return toast.error(error.message);
    const reachable = (data as { new_interviewer_can_be_notified: boolean }[] | null)?.[0]?.new_interviewer_can_be_notified;
    if (reachable === false) toast.warning("Reassigned — but this person has never signed in to Radiant, so they won't see the notice. Tell them directly.");
    else toast.success("Reassigned — both interviewers have been told");
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Reassign round {interview.round_no}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{candidateName} · {interview.round_name} · {fmtDateTime(interview.scheduled_at)}. The new interviewer is asked to confirm; the previous one is told they're off it.</p>
          {interview.response === "declined" && interview.response_note && (
            <p className="rounded-lg bg-destructive/5 p-2 text-xs text-destructive">Declined: “{interview.response_note}”</p>
          )}
          <div className="space-y-1.5"><Label className="text-xs">New interviewer *</Label><EmployeePicker value={to} onChange={setTo} /></div>
          <div className="space-y-1.5"><Label className="text-xs">Note (optional)</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button disabled={busy} onClick={save}><UserRoundCog className="mr-1 h-4 w-4" />{busy ? "Saving…" : "Reassign"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CancelInterviewDialog({ interview, onClose }: { interview: RecInterview; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { error } = await recDb.rpc("rec_cancel_interview", { _interview_id: interview.id, _reason: reason.trim() });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Interview cancelled — the interviewer has been told");
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Cancel round {interview.round_no}?</DialogTitle></DialogHeader>
        <div className="space-y-1.5"><Label className="text-xs">Reason (shown to the interviewer)</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Keep it</Button>
          <Button variant="destructive" disabled={busy} onClick={save}>{busy ? "Cancelling…" : "Cancel interview"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
