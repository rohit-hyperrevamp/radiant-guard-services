// Shared Sales & Marketing pieces: who am I, stages, owner picker, "log a call", lost, alerts.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import {
  ACTIVITY_KINDS, crmRpc, fetchAlerts, fetchAllStages, fetchLostReasons, fetchMe, fetchOwners, fmtDate, OUTCOMES, QK,
  stageTone, type CrmAlert, type CrmLead, type CrmStage,
} from "@/lib/crm";
import { cn } from "@/lib/utils";

export function useCrmMe() {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: QK.me, queryFn: fetchMe, enabled: session, staleTime: 5 * 60_000 });
}

/** All stages (retired ones too, so old rows keep a label); `active` = the ones people pick. */
export function useStages() {
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: QK.stages, queryFn: fetchAllStages, enabled: session, staleTime: 10 * 60_000 });
  const all = q.data ?? [];
  return { all, active: all.filter((s) => s.is_active), byKey: new Map(all.map((s) => [s.key, s])), isLoading: q.isLoading };
}

export function useOwners(enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: QK.owners, queryFn: fetchOwners, enabled: session && enabled, staleTime: 10 * 60_000 });
}

export function StageBadge({ stage, fallback }: { stage: CrmStage | undefined; fallback?: string }) {
  return (
    <span className={cn("inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium", stageTone(stage))}>
      {stage?.label ?? fallback ?? "—"}
    </span>
  );
}

export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

/** Staff picker for the lead owner (a real person, stored as owner_id). */
export function OwnerSelect({ value, onChange, disabled }: { value: string | null; onChange: (id: string) => void; disabled?: boolean }) {
  const owners = useOwners();
  return (
    <Select value={value ?? undefined} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label="Owner"><SelectValue placeholder={owners.isLoading ? "Loading…" : "Choose a person"} /></SelectTrigger>
      <SelectContent className="max-h-72">
        {(owners.data ?? []).map((o) => (
          <SelectItem key={o.id} value={o.id}>{o.full_name}{o.employee_code ? ` (${o.employee_code})` : ""}{o.designation ? ` · ${o.designation}` : ""}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** "How did it go?" after a call / meeting / visit. The database moves the stage forward. */
export function LogActivityDialog({ lead, open, onOpenChange }: { lead: Pick<CrmLead, "id" | "company_name">; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState("call");
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const o = OUTCOMES.find((x) => x.value === outcome);
  const reset = () => { setKind("call"); setOutcome(""); setNote(""); setNext(""); };
  const save = useMutation({
    mutationFn: () => crmRpc("crm_log_activity", {
      _lead: lead.id, _kind: kind, _outcome: kind === "note" ? "" : outcome, _note: note.trim(),
      _next_follow_up: next ? new Date(next).toISOString() : null,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Saved"); reset(); onOpenChange(false); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });
  const ready = kind === "note" ? note.trim() !== "" : !!outcome && (!o?.needsDate || !!next) && (!o?.needsNote || note.trim() !== "");
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) reset(); onOpenChange(v); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>How did it go?</DialogTitle>
          <DialogDescription>{lead.company_name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="What did you do?">
            <div className="flex flex-wrap gap-1.5">
              {ACTIVITY_KINDS.map((k) => (
                <button key={k.value} type="button" onClick={() => setKind(k.value)}
                  className={cn("rounded-full border px-3 py-1.5 text-sm", kind === k.value ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground")}>
                  {k.label}
                </button>
              ))}
            </div>
          </Field>
          {kind !== "note" && (
            <Field label="How did it go?">
              <div className="grid grid-cols-2 gap-1.5">
                {OUTCOMES.map((x) => (
                  <button key={x.value} type="button" onClick={() => setOutcome(x.value)}
                    className={cn("rounded-xl border px-3 py-2 text-left text-sm", outcome === x.value ? "border-primary bg-primary/10 font-medium" : "border-border")}>
                    {x.label}
                    {x.moves && <span className="block text-[11px] text-muted-foreground">Moves to {x.moves}</span>}
                  </button>
                ))}
              </div>
            </Field>
          )}
          <Field label={o?.needsNote ? "Why? (needed)" : kind === "note" ? "Note" : "Note (optional)"}>
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did the client say?" />
          </Field>
          <Field label={o?.needsDate ? "Next call / meeting (needed)" : "Next follow-up (optional)"}>
            <Input type="datetime-local" value={next} min={localInput(new Date())} onChange={(e) => setNext(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LostDialog({ lead, open, onOpenChange }: { lead: Pick<CrmLead, "id" | "company_name">; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const reasons = useQuery({ queryKey: QK.lostReasons, queryFn: fetchLostReasons, enabled: session && open });
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => crmRpc("crm_set_stage", { _lead: lead.id, _stage: "lost", _reason: [reason, note.trim()].filter(Boolean).join(": ") }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Marked lost"); onOpenChange(false); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Mark as lost</DialogTitle><DialogDescription>{lead.company_name}</DialogDescription></DialogHeader>
        <Field label="Why was it lost?">
          <Select value={reason || undefined} onValueChange={setReason}>
            <SelectTrigger><SelectValue placeholder="Choose a reason" /></SelectTrigger>
            <SelectContent>{(reasons.data ?? []).map((r) => <SelectItem key={r.id} value={r.label}>{r.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="More detail (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={!reason || save.isPending} onClick={() => save.mutate()}>Mark lost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Leadership alerts sent to me that I have not acknowledged yet (optionally for one lead). */
export function useMyOpenAlerts(leadId?: string) {
  const session = useHasSupabaseSession();
  const me = useCrmMe();
  const q = useQuery({
    queryKey: leadId ? QK.leadAlerts(leadId) : QK.alerts,
    queryFn: () => fetchAlerts(leadId),
    enabled: session && !!me.data?.candidate_id,
    staleTime: 60_000,
  });
  const mine = (q.data ?? []).filter((a) => a.sent_to === me.data?.candidate_id && !a.acknowledged_at);
  return { all: q.data ?? [], mine, isLoading: q.isLoading };
}

export function AcknowledgeButton({ alert, size = "sm" }: { alert: CrmAlert; size?: "sm" | "default" }) {
  const qc = useQueryClient();
  const ack = useMutation({
    mutationFn: () => crmRpc("crm_ack_alert", { _alert: alert.id, _note: "" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Acknowledged — leadership can see it"); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });
  return (
    <Button size={size} onClick={() => ack.mutate()} disabled={ack.isPending}>
      <Check className="mr-1 h-4 w-4" /> Acknowledge
    </Button>
  );
}

/** Banner on the deal page: alerts from leadership waiting for my acknowledgement. */
export function AlertBanner({ leadId }: { leadId: string }) {
  const { mine } = useMyOpenAlerts(leadId);
  if (mine.length === 0) return null;
  return (
    <div className="mb-4 space-y-2" data-panel>
      {mine.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <BellRing className="h-5 w-5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-foreground">Alert from leadership · {fmtDate(a.created_at, true)}</div>
            <div className="text-muted-foreground">{a.message || "Please update this lead."}</div>
          </div>
          <AcknowledgeButton alert={a} />
        </div>
      ))}
    </div>
  );
}
