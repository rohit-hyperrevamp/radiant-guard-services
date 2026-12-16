import { useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CalendarDays, ChevronRight, Clock, Loader2, MapPin, Navigation, PartyPopper, ShieldCheck, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import {
  DUTY_DECLINE_REASONS, DUTY_SHIFTS, dutyDatesLabel, dutyTimeLabel, fetchDuties, MY_DUTIES_KEY, respondDuty, todayIST, type DutyRow,
} from "@/lib/duty-assignments";

const useMyDuties = () => {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: MY_DUTIES_KEY, enabled: session, queryFn: () => fetchDuties("mine"), refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false });
};

/**
 * New-duty notice (owner 16-Dec): when a field officer sends this person a duty, a full-screen celebration
 * opens — "You are assigned to a new unit" with date(s), site, address (Maps), shift, start time, hours,
 * role and who sent it — with Accept / Decline (reason list + note). Polled every 60 s and on focus.
 * Every duty stays in "My duties" (`MyDutiesCard`) to open again later.
 */
export function DutyAlert() {
  const qc = useQueryClient();
  const q = useMyDuties();
  const [later, setLater] = useState<string[]>([]);
  const [accepted, setAccepted] = useState<DutyRow | null>(null);
  const duty = (q.data ?? []).find((d) => d.status === "pending" && !later.includes(d.id)) ?? null;

  const answer = useMutation({
    mutationFn: (a: { accept: boolean; reason?: string; note?: string }) => respondDuty(duty!.id, a.accept, a.reason, a.note),
    onSuccess: (_v, a) => {
      if (a.accept && duty) setAccepted({ ...duty, status: "accepted" });
      else toast.success("Sent back to your field officer");
      void qc.invalidateQueries({ queryKey: MY_DUTIES_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (accepted) return <DutyScreen duty={accepted} mode="accepted" onClose={() => setAccepted(null)} />;
  if (!duty) return null;
  return (
    <DutyScreen
      key={duty.id}
      duty={duty}
      mode="new"
      busy={answer.isPending}
      onAccept={() => answer.mutate({ accept: true })}
      onDecline={(reason, note) => answer.mutate({ accept: false, reason, note })}
      onLater={() => setLater((l) => [...l, duty.id])}
    />
  );
}

/** Employee home: upcoming duties (waiting and accepted), each opening the full duty screen again. */
export function MyDutiesCard() {
  const q = useMyDuties();
  const [open, setOpen] = useState<DutyRow | null>(null);
  const today = todayIST();
  const rows = (q.data ?? []).filter((d) => d.end_date >= today);
  if (!rows.length) return null;
  return (
    <div className="rounded-[22px] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> My duties</h2>
      <ul className="mt-2 divide-y">
        {rows.map((d) => {
          const now = d.duty_date <= today && d.end_date >= today;
          return (
            <li key={d.id}>
              <button type="button" onClick={() => setOpen(d)} className="flex w-full items-center gap-3 py-3 text-left">
                <span className={cn("flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl text-[10px] font-semibold leading-tight",
                  now ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
                  <span className="text-base leading-none">{new Date(`${d.duty_date}T00:00:00`).getDate()}</span>
                  {new Date(`${d.duty_date}T00:00:00`).toLocaleDateString("en-IN", { month: "short" })}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.unit_code} {d.unit_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {dutyDatesLabel(d.duty_date, d.end_date)} · {dutyTimeLabel(d.start_time)} · {d.duty_hours} h{d.role ? ` · ${d.role}` : ""}
                  </span>
                </span>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  d.status === "pending" ? "bg-amber-500/15 text-amber-600 dark:text-amber-300" : now ? "bg-primary/15 text-primary" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300")}>
                  {d.status === "pending" ? "Answer" : now ? "Today" : "Accepted"}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      {open && <DutyScreen duty={open} mode="view" onClose={() => setOpen(null)} />}
    </div>
  );
}

function DutyScreen({
  duty, mode, busy, onAccept, onDecline, onLater, onClose,
}: {
  duty: DutyRow; mode: "new" | "accepted" | "view"; busy?: boolean;
  onAccept?: () => void; onDecline?: (reason: string, note: string) => void; onLater?: () => void; onClose?: () => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const shiftLabel = DUTY_SHIFTS.find((s) => s.key === duty.shift)?.label ?? duty.shift;
  const site = `${duty.unit_code ?? ""} ${duty.unit_name ?? ""}`.trim();
  const maps = duty.address || duty.unit_name ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(duty.address || duty.unit_name || "")}` : null;
  const celebrate = mode !== "view";
  const title = mode === "accepted" ? "You're all set!" : mode === "new" ? "New duty assigned!" : "Your duty";
  const lead = mode === "accepted"
    ? "Your field officer has been told. Find this duty any time under My duties."
    : `You are assigned to a new unit for ${dutyDatesLabel(duty.duty_date, duty.end_date)}.`;

  return (
    <div className="fixed inset-0 z-[160] flex flex-col overflow-y-auto bg-background/70 backdrop-blur-xl sm:p-6"
      role="alertdialog" aria-modal="true" aria-labelledby="duty-screen-title">
      {celebrate && <Confetti />}
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 24 }}
        className="relative flex min-h-full w-full shrink-0 flex-col bg-card text-card-foreground sm:m-auto sm:min-h-0 sm:max-w-md sm:rounded-[32px] sm:shadow-2xl sm:ring-1 sm:ring-border/60"
      >
        {/* Hero */}
        <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-primary via-sky-500 to-emerald-500 px-6 pb-8 pt-[max(env(safe-area-inset-top),2.5rem)] text-white sm:rounded-t-[32px]">
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-[max(env(safe-area-inset-top),1rem)] rounded-full bg-white/20 p-2">
              <X className="h-4 w-4" />
            </button>
          )}
          <motion.div initial={{ scale: 0, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.15 }}
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-[28px] bg-white/20 ring-1 ring-white/40">
            {mode === "view" ? <ShieldCheck className="h-10 w-10" /> : <PartyPopper className="h-10 w-10" />}
          </motion.div>
          <h2 id="duty-screen-title" className="mt-4 text-center text-2xl font-semibold">{title}</h2>
          <p className="mx-auto mt-1 max-w-xs text-center text-sm text-white/90">{lead}</p>
          <div className="mt-5 rounded-2xl bg-white/15 p-4 text-center ring-1 ring-white/30">
            <div className="text-xs uppercase tracking-wide text-white/80">Report to</div>
            <div className="mt-1 text-lg font-semibold leading-snug">{site}</div>
            <div className="mt-1 text-sm text-white/90">{dutyDatesLabel(duty.duty_date, duty.end_date)} · from {dutyTimeLabel(duty.start_time)}</div>
          </div>
        </div>

        {/* Details */}
        <div className="flex-1 space-y-3 px-6 py-5">
          <Row icon={CalendarDays} label="Date" value={dutyDatesLabel(duty.duty_date, duty.end_date)} />
          <Row icon={Clock} label="Shift" value={`${shiftLabel} · ${dutyTimeLabel(duty.start_time)} · ${duty.duty_hours}-hour duty`} />
          {duty.role && <Row icon={ShieldCheck} label="Work as" value={duty.role} />}
          <Row icon={Building2} label="Site" value={site} />
          {duty.address && <Row icon={MapPin} label="Address" value={duty.address} />}
          <Row icon={UserRound} label="Sent by" value={duty.assigned_by_name ?? "Your field officer"} />
          {duty.note && <p className="rounded-2xl bg-secondary/60 p-3 text-sm">“{duty.note}”</p>}
          {maps && (
            <a href={maps} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-2xl border py-2.5 text-sm font-medium text-primary">
              <Navigation className="h-4 w-4" /> Directions
            </a>
          )}
        </div>

        {/* Actions */}
        <div className="sticky bottom-0 shrink-0 border-t bg-card/95 px-6 pb-[max(env(safe-area-inset-bottom),1rem)] pt-3 backdrop-blur sm:rounded-b-[32px]">
          {mode === "new" && declining ? (
            <div className="space-y-2">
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
                <Button variant="destructive" className="flex-1" disabled={!reason || busy} onClick={() => onDecline?.(reason, note)}>
                  {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Send
                </Button>
              </div>
            </div>
          ) : mode === "new" ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="lg" onClick={() => setDeclining(true)}>Decline</Button>
                <Button size="lg" disabled={busy} onClick={onAccept}>
                  {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Accept duty
                </Button>
              </div>
              <button type="button" className="mt-2 w-full text-xs text-muted-foreground" onClick={onLater}>Remind me later</button>
            </>
          ) : (
            <Button size="lg" className="w-full" onClick={onClose}>{mode === "accepted" ? "Done" : "Close"}</Button>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary"><Icon className="h-4 w-4 text-muted-foreground" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <span className="block font-medium leading-snug">{value}</span>
      </span>
    </div>
  );
}

const COLOURS = ["#f43f5e", "#f59e0b", "#10b981", "#3b82f6", "#a855f7", "#facc15"];

/** A short confetti burst (framer-motion, no library); skipped for reduced motion. */
function Confetti() {
  const reduce = useReducedMotion();
  const pieces = useMemo(
    () => Array.from({ length: 70 }, (_, i) => ({
      i, x: Math.random() * 100, drift: (Math.random() - 0.5) * 40, delay: Math.random() * 0.6,
      dur: 2.4 + Math.random() * 1.6, rot: Math.random() * 720 - 360, w: 6 + Math.random() * 6, round: Math.random() > 0.6,
      c: COLOURS[i % COLOURS.length],
    })),
    [],
  );
  if (reduce) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[170] overflow-hidden">
      {pieces.map((p) => (
        <motion.span
          key={p.i}
          className={cn("absolute top-0 block", p.round ? "rounded-full" : "rounded-[2px]")}
          style={{ left: `${p.x}vw`, width: p.w, height: p.round ? p.w : p.w * 1.6, background: p.c }}
          initial={{ y: "-5vh", x: 0, rotate: 0, opacity: 1 }}
          animate={{ y: "105vh", x: `${p.drift}vw`, rotate: p.rot, opacity: [1, 1, 0.9, 0] }}
          transition={{ duration: p.dur, delay: p.delay, ease: "easeIn" }}
        />
      ))}
    </div>
  );
}
