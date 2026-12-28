import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BellRing, Clock, Loader2, LogIn, LogOut, MapPin, Moon, Sun, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { useTopAlert } from "@/hooks/use-top-alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Confetti } from "@/components/celebration/Confetti";
import { CardGeometry } from "@/components/Gauge";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { useDutyLanguage } from "@/lib/duty-language";
import type { DutyLang } from "@/lib/duty-words";
import { cn } from "@/lib/utils";
import { istTodayAt } from "@/lib/office-hours";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";
import {
  absenceToldText, CANT_COME_REASONS, loginCelebration, logoutCelebration, MY_SHIFT_START_KEY, sendCantCome, type CelebrationDetail,
} from "@/lib/shift-start";

/**
 * Theme window (owner 16-Dec): blurred scrim, one solid card in the app's own colours — an ink
 * `page-hero` panel on top (like the dashboard hero tiles) and plain card content below.
 */
function Shell({ children, confetti, onClose }: { children: React.ReactNode; confetti?: boolean; onClose: () => void }) {
  const { t } = useDutyLanguage();
  const top = useTopAlert();
  // Portal to <body>: the companion lives inside the top bar, whose stacking context would put the
  // dock and the floating button above a full-screen layer.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div {...top} className="modal-scrim fixed inset-0 z-[165] flex flex-col overflow-y-auto p-3 pt-[max(0.75rem,var(--safe-top))] pb-[max(0.75rem,var(--safe-bottom))] sm:p-6" role="dialog" aria-modal="true">
      {confetti && <Confetti />}
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}
        className="relative m-auto flex w-full max-w-md shrink-0 flex-col overflow-hidden rounded-[var(--r-outer)] bg-card text-card-foreground shadow-2xl ring-1 ring-border/60"
      >
        <button type="button" onClick={onClose} aria-label={t("close")} className="absolute right-3 top-3 z-10 rounded-full bg-white/10 p-2 text-white/80 hover:bg-white/20">
          <X className="h-4 w-4" />
        </button>
        {children}
        <DutyLanguageSwitch className="mx-auto mb-5" />
      </motion.div>
    </div>,
    document.body,
  );
}

/** Ink hero panel with the theme's card geometry and one quiet animated mark. */
function Hero({ icon: Icon, eyebrow, title, sub, accent = "text-amber-300", spin }: { icon: typeof Sun; eyebrow: string; title: string; sub?: string; accent?: string; spin?: boolean }) {
  return (
    <div className="page-hero relative shrink-0 overflow-hidden rounded-none px-6 pb-6 pt-7 text-white" style={HERO_VARS}>
      <CardGeometry tone="light" className="-right-10 -top-10 h-44 w-44" />
      <div className="relative flex items-center gap-4">
        <motion.span
          initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}
          className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/15", accent)}
        >
          <motion.span className="flex" animate={spin ? { rotate: 360 } : undefined} transition={{ duration: 24, repeat: Infinity, ease: "linear" }}>
            <Icon className="h-7 w-7" />
          </motion.span>
        </motion.span>
        <div className="min-w-0 pr-8">
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-white/60">{eyebrow}</div>
          <h2 className="font-display text-[26px] font-medium leading-tight">{title}</h2>
          {sub && <p className="mt-0.5 text-sm text-white/70">{sub}</p>}
        </div>
      </div>
    </div>
  );
}

function istDayLabelSafe(ms: number, lang: DutyLang): string {
  return new Date(ms).toLocaleDateString(`${lang}-IN`, { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
}

export function LoginCelebration({ d, onClose }: { d: Extract<CelebrationDetail, { kind: "in" }>; onClose: () => void }) {
  const at = Date.parse(d.checkInAt) || Date.now();
  const { lang, t } = useDutyLanguage();
  const c = loginCelebration(d.firstName, at, lang);
  const ends = d.officeEnd ? istTodayAt(at, d.officeEnd) : at + (d.shiftHours || 8) * 3_600_000;
  useEffect(() => { const timer = setTimeout(onClose, 12_000); return () => clearTimeout(timer); }, [onClose]);
  return (
    <Shell confetti onClose={onClose}>
      <Hero icon={c.icon === "moon" ? Moon : Sun} spin={c.icon !== "moon"} eyebrow={t("welcomeToDuty")} title={c.title} sub={istDayLabelSafe(at, lang)} />
      <div className="space-y-4 p-6">
        <p className="text-[15px] leading-relaxed text-foreground">{c.line}</p>
        <div className="grid grid-cols-2 gap-2">
          <Stat icon={LogIn} label={t("dutyStarted")} value={istTimeLabel(at)} />
          <Stat icon={Clock} label={d.officeEnd ? "Office ends" : t("dutyEndsAt", { hours: d.shiftHours || 8 })} value={istTimeLabel(ends)} />
        </div>
        {d.location && <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" /> {d.location}</p>}
        <Button size="lg" onClick={onClose} className="h-12 w-full rounded-full">{t("okay")}</Button>
      </div>
    </Shell>
  );
}

export function LogoutCelebration({ d, onClose }: { d: Extract<CelebrationDetail, { kind: "out" }>; onClose: () => void }) {
  const { lang, t } = useDutyLanguage();
  const c = logoutCelebration(d.firstName, d.workedMs, d.shiftHours, lang, d.noOvertime);
  return (
    <Shell confetti={c.celebrate} onClose={onClose}>
      <Hero icon={c.celebrate ? Trophy : LogOut} eyebrow={t(c.celebrate ? "dutyComplete" : "dutyEnded")} title={c.title} accent={c.celebrate ? "text-amber-300" : "text-white/80"} />
      <div className="space-y-4 p-6">
        <p className="text-[15px] leading-relaxed text-foreground">{c.line}</p>
        <div className="grid grid-cols-2 gap-2">
          <Stat icon={LogIn} label={t("cameIn")} value={d.checkInAt ? istTimeLabel(d.checkInAt) : "—"} />
          <Stat icon={LogOut} label={t("wentOut")} value={istTimeLabel(d.checkOutAt)} />
          <Stat icon={Clock} label={t("worked")} value={formatHoursMinutes(d.workedMs, lang)} />
          <Stat icon={Trophy} label={t("dutiesToday")} value={c.code === "P" ? String(c.duties) : c.code} sub={c.code === "P" ? (c.otDuties ? `P + ${c.otDuties} OT` : "P") : undefined} tone={c.otDuties ? "amber" : undefined} />
        </div>
        {c.overtimeMs >= 60_000 && (
          <p className="rounded-2xl bg-[rgb(var(--tint-amber))] px-3 py-2 text-sm font-medium text-amber-800 dark:text-amber-300">{t("overtimeToday", { time: formatHoursMinutes(c.overtimeMs, lang) })}</p>
        )}
        {d.location && <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" /> {d.location}</p>}
        <Button size="lg" onClick={onClose} className="h-12 w-full rounded-full">{t(c.celebrate ? "keepItUp" : "okay")}</Button>
      </div>
    </Shell>
  );
}

function Stat({ icon: Icon, label, value, sub, tone }: { icon: typeof Clock; label: string; value: string; sub?: string; tone?: "amber" }) {
  return (
    <div className="rounded-2xl bg-secondary/60 p-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground"><Icon className="h-3.5 w-3.5" /> {label}</div>
      <div className={cn("mt-1 truncate font-display text-xl font-medium tabular-nums", tone === "amber" ? "text-amber-700 dark:text-amber-300" : "text-foreground")}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** "Duty starts in N minutes" strip (15 minutes before the start). */
export function ShiftSoonBanner({ minutes, onLogIn, onClose, loggingIn }: { minutes: number; onLogIn: () => void; onClose: () => void; loggingIn?: boolean }) {
  const { t } = useDutyLanguage();
  if (typeof document === "undefined") return null;
  return createPortal(
    <motion.div initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
      className="fixed inset-x-3 top-[calc(var(--safe-top)+4.25rem)] z-[140] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink p-3 text-ink-foreground shadow-xl">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300"><BellRing className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{t("startsInMinutes", { n: Math.max(1, Math.ceil(minutes)) })}</div>
        <div className="truncate text-xs opacity-75">{t("reachPost")}</div>
      </div>
      <Button size="sm" className="rounded-full" disabled={loggingIn} onClick={onLogIn}>{loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : t("startDuty")}</Button>
      <button type="button" aria-label={t("close")} onClick={onClose} className="rounded-full p-1 opacity-70"><X className="h-4 w-4" /></button>
    </motion.div>,
    document.body,
  );
}

/** "Duty ends in N minutes" strip (office staff, 10 minutes before the office end time). */
export function EndSoonBanner({ minutes, endLabel, onClose }: { minutes: number; endLabel: string; onClose: () => void }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <motion.div initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
      className="fixed inset-x-3 top-[calc(var(--safe-top)+4.25rem)] z-[140] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink p-3 text-ink-foreground shadow-xl">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300"><BellRing className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">Your duty ends in {Math.max(1, Math.ceil(minutes))} min</div>
        <div className="truncate text-xs opacity-75">Office time ends at {endLabel} — finish up or plan your overtime</div>
      </div>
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
  firstName, start, unitName, minutesLate, onLogIn, loggingIn, onLater, preview, office, askReason = false,
}: { office?: boolean; /** Open on the "why" step (the button on the attendance card). */ askReason?: boolean; firstName: string; start: string | null; unitName?: string | null; minutesLate: number | null; onLogIn: () => void; loggingIn?: boolean; onLater: () => void; preview?: boolean }) {
  const qc = useQueryClient();
  const { lang, t, choice } = useDutyLanguage();
  const [cant, setCant] = useState(askReason);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const now = Date.now();
  const greet = loginCelebration(firstName, now, lang);
  const send = useMutation({
    mutationFn: () => (preview ? Promise.resolve(null) : sendCantCome(reason, note)),
    onSuccess: (told) => {
      if (told && !told.length) toast.warning(absenceToldText(told, lang), { duration: 10_000 });
      else toast.success(office && !told ? "Sent to your manager" : absenceToldText(told, lang), { duration: 8_000 });
      void qc.invalidateQueries({ queryKey: MY_SHIFT_START_KEY });
      onLater();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const startLabel = start ? istTimeLabel(Date.parse(`2000-01-01T${start}:00+05:30`)) : null;
  const headline = minutesLate == null ? t("timeToStart") : minutesLate <= 1 ? t("startsNow") : t("startedAgo", { time: formatHoursMinutes(minutesLate * 60_000, lang) });
  return (
    <Shell onClose={onLater}>
      <Hero icon={greet.icon === "moon" ? Moon : Sun} spin={greet.icon !== "moon"} eyebrow={headline} title={greet.title} sub={istDayLabelSafe(now, lang)} />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-2">
          <Stat icon={Clock} label={t("startTime")} value={startLabel ?? istTimeLabel(now)} />
          <Stat icon={BellRing} label={t("status")} value={minutesLate == null || minutesLate <= 1 ? t("now") : t("minutesLate", { n: minutesLate })} tone={minutesLate != null && minutesLate > 1 ? "amber" : undefined} />
        </div>
        {unitName && <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" /> {unitName}</p>}
        {cant ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("whyCantCome")}</p>
            <div className="grid grid-cols-2 gap-2">
              {CANT_COME_REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)}
                  className={cn("min-h-11 rounded-xl border px-2 py-2 text-left text-[13px]", reason === r ? "border-primary bg-primary/10 font-medium outline outline-2 outline-primary" : "hover:bg-secondary/50")}>
                  {choice(r)}
                </button>
              ))}
            </div>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={t("anythingElse")} />
            <p className="text-[11px] text-muted-foreground">{office ? "Your manager gets this. If you can come later, start duty when you arrive." : t("officerWillCall")}</p>
            <div className="flex gap-2">
              <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={() => setCant(false)}>{t("back")}</Button>
              <Button className="h-11 flex-1 rounded-full" disabled={!reason || send.isPending} onClick={() => send.mutate()}>
                {send.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} {t("send")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <Button size="lg" disabled={loggingIn} onClick={onLogIn} className="h-12 w-full rounded-full">
              {loggingIn ? <Loader2 className="mr-1 h-5 w-5 animate-spin" /> : <LogIn className="mr-1 h-5 w-5" />} {t("startDuty")}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setCant(true)} className="h-12 w-full rounded-full">{t("cantComeToday")}</Button>
            <button type="button" onClick={onLater} className="min-h-11 w-full text-sm text-muted-foreground hover:text-foreground">{t("notNow")}</button>
          </div>
        )}
      </div>
    </Shell>
  );
}

/** Brand hue for the `page-hero` panel — these screens render at <body>, outside any page identity. */
const HERO_VARS = { "--page-c": "0.16", "--page-h": "258", "--hero-l": "0.5" } as React.CSSProperties;
