import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BellRing, Clock, Loader2, LogIn, LogOut, MapPin, Moon, Sun, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Confetti } from "@/components/celebration/Confetti";
import { cn } from "@/lib/utils";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";
import {
  CANT_COME_REASONS, loginCelebration, logoutCelebration, MY_SHIFT_START_KEY, onCelebration, sendCantCome, type CelebrationDetail,
} from "@/lib/shift-start";

/** Listens for log in / log out and shows the full-screen celebration (owner 16-Dec). */
export function CelebrationHost() {
  const [d, setD] = useState<CelebrationDetail | null>(null);
  useEffect(() => onCelebration(setD), []);
  if (!d) return null;
  return d.kind === "in" ? <LoginCelebration d={d} onClose={() => setD(null)} /> : <LogoutCelebration d={d} onClose={() => setD(null)} />;
}

function Shell({ tone, children, confetti, onClose }: { tone: "sun" | "moon" | "gold" | "calm"; children: React.ReactNode; confetti?: boolean; onClose: () => void }) {
  const bg = {
    sun: "from-amber-300 via-orange-400 to-rose-400",
    moon: "from-indigo-600 via-violet-600 to-fuchsia-600",
    gold: "from-emerald-500 via-teal-500 to-sky-500",
    calm: "from-slate-500 via-slate-600 to-slate-700",
  }[tone];
  // Portal to <body>: the companion lives inside the top bar, whose stacking context would put the
  // dock and the floating button above a full-screen layer.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[165] flex flex-col overflow-y-auto bg-background/60 backdrop-blur-xl sm:p-6" role="dialog" aria-modal="true">
      {confetti && <Confetti />}
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 240, damping: 22 }}
        className={cn("relative flex min-h-full w-full shrink-0 flex-col overflow-hidden bg-gradient-to-b text-white sm:m-auto sm:min-h-0 sm:max-w-md sm:rounded-[32px] sm:shadow-2xl", bg)}
      >
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-[max(env(safe-area-inset-top),1rem)] z-10 rounded-full bg-white/20 p-2">
          <X className="h-4 w-4" />
        </button>
        {children}
      </motion.div>
    </div>,
    document.body,
  );
}

function SunBurst({ moon }: { moon?: boolean }) {
  return (
    <div className="relative mx-auto mt-[max(env(safe-area-inset-top),3rem)] h-40 w-40">
      {!moon && (
        <motion.div className="absolute inset-0" animate={{ rotate: 360 }} transition={{ duration: 18, repeat: Infinity, ease: "linear" }}>
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="absolute left-1/2 top-0 h-7 w-1.5 -translate-x-1/2 rounded-full bg-white/70" style={{ transformOrigin: "50% 80px", transform: `translateX(-50%) rotate(${i * 30}deg)` }} />
          ))}
        </motion.div>
      )}
      <motion.div
        initial={{ scale: 0 }} animate={{ scale: [0, 1.15, 1] }} transition={{ duration: 0.8, delay: 0.1 }}
        className="absolute inset-7 flex items-center justify-center rounded-full bg-white/90 text-amber-500 shadow-[0_0_60px_rgba(255,255,255,0.7)]"
      >
        {moon ? <Moon className="h-14 w-14 text-indigo-500" /> : <Sun className="h-14 w-14" />}
      </motion.div>
    </div>
  );
}

function LoginCelebration({ d, onClose }: { d: Extract<CelebrationDetail, { kind: "in" }>; onClose: () => void }) {
  const at = Date.parse(d.checkInAt) || Date.now();
  const c = loginCelebration(d.firstName, at);
  const ends = at + (d.shiftHours || 8) * 3_600_000;
  useEffect(() => { const t = setTimeout(onClose, 12_000); return () => clearTimeout(t); }, [onClose]);
  return (
    <Shell tone={c.icon === "moon" ? "moon" : "sun"} confetti onClose={onClose}>
      <SunBurst moon={c.icon === "moon"} />
      <div className="flex flex-1 flex-col px-7 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-6 text-center">
        <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="text-3xl font-semibold">{c.title}</motion.h2>
        <p className="mt-1 text-lg text-white/90">Welcome to your duty</p>
        <p className="mx-auto mt-4 max-w-xs text-[15px] leading-relaxed text-white/90">{c.line}</p>
        <div className="mt-6 grid grid-cols-2 gap-2 text-left">
          <Stat icon={LogIn} label="Logged in" value={istTimeLabel(at)} />
          <Stat icon={Clock} label={`${d.shiftHours || 8}h duty ends`} value={istTimeLabel(ends)} />
        </div>
        {d.location && <p className="mt-3 flex items-center justify-center gap-1 truncate text-sm text-white/85"><MapPin className="h-4 w-4 shrink-0" /> {d.location}</p>}
        <Button size="lg" onClick={onClose} className="mt-auto h-14 w-full rounded-full bg-white text-base font-semibold text-slate-900 hover:bg-white/90 sm:mt-8">Let's go!</Button>
      </div>
    </Shell>
  );
}

function LogoutCelebration({ d, onClose }: { d: Extract<CelebrationDetail, { kind: "out" }>; onClose: () => void }) {
  const c = logoutCelebration(d.firstName, d.workedMs, d.shiftHours);
  return (
    <Shell tone={c.celebrate ? "gold" : "calm"} confetti={c.celebrate} onClose={onClose}>
      <motion.div
        initial={{ scale: 0, rotate: -25 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 260, damping: 13, delay: 0.1 }}
        className="mx-auto mt-[max(env(safe-area-inset-top),3.5rem)] flex h-28 w-28 items-center justify-center rounded-[36px] bg-white/20 ring-1 ring-white/40"
      >
        {c.celebrate ? <Trophy className="h-14 w-14 text-yellow-200" /> : <LogOut className="h-12 w-12" />}
      </motion.div>
      <div className="flex flex-1 flex-col px-7 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-6 text-center">
        <h2 className="text-3xl font-semibold">{c.title}</h2>
        <p className="mt-1 text-lg text-white/90">{c.celebrate ? "Duty complete" : "Logged out"}</p>
        <p className="mx-auto mt-4 max-w-xs text-[15px] leading-relaxed text-white/95">{c.line}</p>
        <div className="mt-6 grid grid-cols-2 gap-2 text-left">
          <Stat icon={LogIn} label="Came in" value={d.checkInAt ? istTimeLabel(d.checkInAt) : "—"} />
          <Stat icon={LogOut} label="Went out" value={istTimeLabel(d.checkOutAt)} />
          <Stat icon={Clock} label="Worked" value={formatHoursMinutes(d.workedMs)} />
          <Stat icon={Trophy} label="Duties today" value={c.code === "P" ? `${c.duties}${c.otDuties ? ` (P + ${c.otDuties} OT)` : " (P)"}` : c.code} />
        </div>
        {c.overtimeMs >= 60_000 && <p className="mt-3 text-sm font-medium text-yellow-100">+{formatHoursMinutes(c.overtimeMs)} overtime</p>}
        {d.location && <p className="mt-2 flex items-center justify-center gap-1 truncate text-sm text-white/85"><MapPin className="h-4 w-4 shrink-0" /> {d.location}</p>}
        <Button size="lg" onClick={onClose} className="mt-auto h-14 w-full rounded-full bg-white text-base font-semibold text-slate-900 hover:bg-white/90 sm:mt-8">
          {c.celebrate ? "Keep it up! 🙌" : "Okay"}
        </Button>
      </div>
    </Shell>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white/15 p-3 ring-1 ring-white/25">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/80"><Icon className="h-3.5 w-3.5" /> {label}</div>
      <div className="mt-1 truncate text-base font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/** "Duty starts in N minutes" strip (15 minutes before the start). */
export function ShiftSoonBanner({ minutes, onLogIn, onClose, loggingIn }: { minutes: number; onLogIn: () => void; onClose: () => void; loggingIn?: boolean }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <motion.div initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
      className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[140] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink p-3 text-ink-foreground shadow-xl">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300"><BellRing className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">Your duty starts in {Math.max(1, Math.ceil(minutes))} min</div>
        <div className="truncate text-xs opacity-75">Reach your post and log in on time</div>
      </div>
      <Button size="sm" className="rounded-full" disabled={loggingIn} onClick={onLogIn}>{loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : "Log in"}</Button>
      <button type="button" aria-label="Close" onClick={onClose} className="rounded-full p-1 opacity-70"><X className="h-4 w-4" /></button>
    </motion.div>,
    document.body,
  );
}

/**
 * Full-screen start prompt: at the start time (or when the day is opened without a known start) — Log in,
 * or "Can't come today" with a reason that goes to the field officer, who calls and decides.
 */
export function ShiftStartScreen({
  firstName, start, unitName, minutesLate, onLogIn, loggingIn, onLater, preview,
}: { firstName: string; start: string | null; unitName?: string | null; minutesLate: number | null; onLogIn: () => void; loggingIn?: boolean; onLater: () => void; preview?: boolean }) {
  const qc = useQueryClient();
  const [cant, setCant] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const now = Date.now();
  const greet = loginCelebration(firstName, now);
  const send = useMutation({
    mutationFn: () => (preview ? Promise.resolve() : sendCantCome(reason, note)),
    onSuccess: () => {
      toast.success("Sent to your field officer — they will call you");
      void qc.invalidateQueries({ queryKey: MY_SHIFT_START_KEY });
      onLater();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const startLabel = start ? istTimeLabel(Date.parse(`2000-01-01T${start}:00+05:30`)) : null;
  const headline = minutesLate == null ? "Time to start your day" : minutesLate <= 1 ? "Your duty starts now" : `Your duty started ${formatHoursMinutes(minutesLate * 60_000)} ago`;
  return (
    <Shell tone={greet.icon === "moon" ? "moon" : "sun"} onClose={onLater}>
      <SunBurst moon={greet.icon === "moon"} />
      <div className="flex flex-1 flex-col px-7 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-5 text-center">
        <h2 className="text-3xl font-semibold">{greet.title}</h2>
        <p className="mt-1 text-lg font-medium text-white/95">{headline}</p>
        <div className="mx-auto mt-4 w-full max-w-xs rounded-2xl bg-white/15 p-3 text-sm ring-1 ring-white/25">
          {startLabel && <div className="flex items-center justify-center gap-1.5"><Clock className="h-4 w-4" /> Start time {startLabel}</div>}
          {unitName && <div className="mt-1 flex items-center justify-center gap-1.5 truncate"><MapPin className="h-4 w-4 shrink-0" /> {unitName}</div>}
          {!startLabel && !unitName && <div>{istTimeLabel(now)} · log in when you reach your post</div>}
        </div>
        {cant ? (
          <div className="mt-5 space-y-2 rounded-2xl bg-white/95 p-3 text-left text-slate-900">
            <p className="text-sm font-semibold">Why can't you come today?</p>
            <div className="grid grid-cols-2 gap-2">
              {CANT_COME_REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)}
                  className={cn("rounded-xl border px-2 py-2 text-left text-xs", reason === r ? "border-slate-900 bg-slate-900 font-medium text-white" : "border-slate-200")}>
                  {r}
                </button>
              ))}
            </div>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Anything else (optional)" className="bg-white text-slate-900" />
            <p className="text-[11px] text-slate-500">Your field officer gets this and will call you. If they ask you to work, log in from this app.</p>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1 border-slate-300 bg-white text-slate-900" onClick={() => setCant(false)}>Back</Button>
              <Button className="flex-1 bg-slate-900 text-white hover:bg-slate-800" disabled={!reason || send.isPending} onClick={() => send.mutate()}>
                {send.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Send
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-auto space-y-2 pt-6 sm:mt-8">
            <Button size="lg" disabled={loggingIn} onClick={onLogIn} className="h-14 w-full rounded-full bg-white text-base font-semibold text-slate-900 hover:bg-white/90">
              {loggingIn ? <Loader2 className="mr-1 h-5 w-5 animate-spin" /> : <LogIn className="mr-1 h-5 w-5" />} Log in & start duty
            </Button>
            <Button size="lg" variant="outline" onClick={() => setCant(true)} className="h-12 w-full rounded-full border-white/60 bg-white/10 text-white hover:bg-white/20">
              I can't come today
            </Button>
            <button type="button" onClick={onLater} className="w-full pt-1 text-sm text-white/80">Not now</button>
          </div>
        )}
      </div>
    </Shell>
  );
}
