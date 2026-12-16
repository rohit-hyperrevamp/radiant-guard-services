import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Building2, CalendarDays, Clock, Loader2, MapPin, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import {
  DUTY_DECLINE_REASONS, DUTY_SHIFTS, dutyDatesLabel, dutyTimeLabel, fetchDuties, MY_DUTIES_KEY, respondDuty,
} from "@/lib/duty-assignments";

/**
 * New-duty notice (owner 16-Dec): when a field officer sends this person a duty, the whole screen blurs
 * and the duty shows — date(s), site, address, shift, start time, hours, role, who sent it — with
 * Accept / Decline (reason list + note). Polled every 60 s and on focus; never realtime.
 */
export function DutyAlert() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: MY_DUTIES_KEY, enabled: session, queryFn: () => fetchDuties("mine"), refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false });
  const [later, setLater] = useState<string[]>([]);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");

  const duty = (q.data ?? []).find((d) => d.status === "pending" && !later.includes(d.id)) ?? null;

  const answer = useMutation({
    mutationFn: (accept: boolean) => respondDuty(duty!.id, accept, reason, note),
    onSuccess: (_v, accept) => {
      toast.success(accept ? "Duty accepted — your field officer is told" : "Sent back to your field officer");
      setDeclining(false); setReason(""); setNote("");
      void qc.invalidateQueries({ queryKey: MY_DUTIES_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!duty) return null;
  const shiftLabel = DUTY_SHIFTS.find((s) => s.key === duty.shift)?.label ?? duty.shift;

  return (
    <div className="modal-scrim fixed inset-0 z-[160] flex items-end justify-center p-3 sm:items-center" role="alertdialog" aria-modal="true" aria-labelledby="duty-alert-title">
      <div className="w-full max-w-md animate-in fade-in-0 zoom-in-95 rounded-[28px] bg-card p-5 text-card-foreground shadow-2xl ring-1 ring-border/60">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15 text-primary"><BellRing className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h2 id="duty-alert-title" className="text-lg font-semibold leading-tight">New duty for you</h2>
            <p className="truncate text-xs text-muted-foreground"><UserRound className="mr-1 inline h-3 w-3" />Sent by {duty.assigned_by_name ?? "your field officer"}</p>
          </div>
        </div>

        <dl className="mt-4 space-y-2.5 text-sm">
          <Row icon={CalendarDays} label="Date" value={dutyDatesLabel(duty.duty_date, duty.end_date)} strong />
          <Row icon={Building2} label="Go to" value={`${duty.unit_code ?? ""} ${duty.unit_name ?? ""}`.trim()} strong />
          {duty.address && <Row icon={MapPin} label="Address" value={duty.address} />}
          <Row icon={Clock} label="Shift" value={`${shiftLabel} · from ${dutyTimeLabel(duty.start_time)} · ${duty.duty_hours}-hour duty`} />
          {duty.role && <Row icon={UserRound} label="Work as" value={duty.role} />}
        </dl>
        {duty.note && <p className="mt-3 rounded-xl bg-secondary/60 p-3 text-sm">“{duty.note}”</p>}

        {declining ? (
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium">Why can't you go?</p>
            <div className="grid grid-cols-2 gap-2">
              {DUTY_DECLINE_REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)}
                  className={cn("rounded-xl border px-2 py-2 text-left text-xs", reason === r ? "border-primary bg-primary/10 font-medium outline outline-2 outline-primary" : "hover:bg-secondary/50")}>
                  {r}
                </button>
              ))}
            </div>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Anything else for your field officer (optional)" />
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setDeclining(false)}>Back</Button>
              <Button variant="destructive" className="flex-1" disabled={!reason || answer.isPending} onClick={() => answer.mutate(false)}>
                {answer.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Send
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button variant="outline" size="lg" onClick={() => setDeclining(true)}>Decline</Button>
            <Button size="lg" disabled={answer.isPending} onClick={() => answer.mutate(true)}>
              {answer.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Accept
            </Button>
            <button type="button" className="col-span-2 mt-1 text-xs text-muted-foreground" onClick={() => setLater((l) => [...l, duty.id])}>Remind me later</button>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, value, strong }: { icon: typeof Clock; label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 flex-1", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}
