import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarClock, CheckCircle2, ChevronsLeftRight, Loader2, LogIn, LogOut, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelfPunchUnitPicker } from "@/components/SelfPunchUnitPicker";
import { PresenceCheckAlert } from "@/components/PresenceCheckAlert";
import { useMyWorkday, useNow } from "@/lib/my-workday";
import { useSelfPunch } from "@/lib/use-self-punch";
import { readImpersonation } from "@/lib/impersonation";
import { istDateOf } from "@/lib/self-attendance";
import { cn } from "@/lib/utils";
import {
  firstNameOf,
  formatClock,
  formatHoursMinutes,
  greetingDismissedKey,
  greetingFor,
  isStillWorkingDue,
  istDayLabel,
  istTimeLabel,
  overtimeMs,
  readStillWorking,
  shouldGreet,
  stillWorkingKey,
  workedMs,
  writeStillWorking,
  type StillWorkingState,
} from "@/lib/workday";

const COMPACT_KEY = "radiant.workday.timer-compact";

/**
 * Work-day companion for people who self-attend (office staff on the portal, guards on the
 * phone): a greeting with one "Log in" button when the day has not started, a live timer
 * chip in the top bar (server punch time, so closing the tab never stops it), the
 * "Are you still working?" prompt once the shift length is reached (then hourly), overtime,
 * and the thank-you summary on log out. Log in / out reuse the one self-punch flow.
 */
export function WorkDayCompanion({ mobile }: { mobile: boolean }) {
  const wd = useMyWorkday();
  // "View as user" must never start someone else's work day from the admin's browser.
  const [impersonating, setImpersonating] = useState(false);
  useEffect(() => setImpersonating(!!readImpersonation()), []);
  if (impersonating || !wd.data?.eligible || !wd.data.candidate_id) return null;
  return (
    <>
      <CompanionInner mobile={mobile} candidateId={wd.data.candidate_id} />
      {/* Random presence checks ring full screen while the app is open. */}
      <PresenceCheckAlert candidateId={wd.data.candidate_id} name={wd.data.full_name ?? "Employee"} />
    </>
  );
}

function CompanionInner({ mobile, candidateId }: { mobile: boolean; candidateId: string }) {
  const sp = useSelfPunch({ candidateId });
  const wd = sp.workday;
  const skew = wd?.skewMs ?? 0;
  const { punch, state } = sp;
  const firstName = sp.firstName || firstNameOf(wd?.full_name);

  // ---- Greeting (once per portal session per day until logged in) ----
  const today = istDateOf();
  const dismissKey = greetingDismissedKey(candidateId, today);
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(dismissKey) === "1");
    } catch {
      setDismissed(false);
    }
  }, [dismissKey]);
  const dismissGreeting = useCallback(() => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(dismissKey, "1");
    } catch {
      /* ignore */
    }
  }, [dismissKey]);
  const greetingOpen = shouldGreet({
    eligible: true,
    workday: wd?.workday !== false,
    punchState: sp.isLoading ? "loading" : state,
    dismissed: dismissed || sp.loggingIn,
  });

  // ---- Live clock: every second on duty or while greeting, else every 30s ----
  const now = useNow(true, skew, state === "in" || greetingOpen ? 1_000 : 30_000);
  const worked = workedMs(punch?.check_in_at, punch?.check_out_at, now);
  const overtime = overtimeMs(worked, sp.shiftHours);

  // ---- "Are you still working?" (persisted per person + work day) ----
  const swKey = punch?.punch_date ? stillWorkingKey(candidateId, punch.punch_date) : null;
  const [sw, setSw] = useState<StillWorkingState>({});
  useEffect(() => {
    if (!swKey) return;
    setSw(readStillWorking(swKey));
    const onStorage = (e: StorageEvent) => {
      if (e.key === swKey) setSw(readStillWorking(swKey));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [swKey]);
  const saveSw = (next: StillWorkingState) => {
    setSw(next);
    if (swKey) writeStillWorking(swKey, next);
  };
  const stillWorkingOpen = state === "in" && !sp.loggingOut && isStillWorkingDue(punch, sp.shiftHours, sw, now);
  useEffect(() => {
    if (stillWorkingOpen && swKey && !(sw.askedAt && sw.askedAt > (sw.continuedAt ?? 0))) {
      saveSw({ ...sw, askedAt: Date.now() + skew });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stillWorkingOpen, swKey]);
  const keepWorking = () => saveSw({ ...sw, continuedAt: Date.now() + skew });

  // ---- Compact timer preference ----
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    try {
      setCompact(window.localStorage.getItem(COMPACT_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);
  const toggleCompact = () => {
    setCompact((v) => {
      try {
        window.localStorage.setItem(COMPACT_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  };

  const shiftEnd = punch?.check_in_at ? new Date(punch.check_in_at).getTime() + sp.shiftHours * 3_600_000 : null;
  const unitName = (sp.allowedUnits ?? []).find((u) => u.id === punch?.unit_id)?.name ?? null;
  const otLabel = overtime >= 60_000 ? `+${formatHoursMinutes(overtime)} overtime` : null;

  const chip = (
    <Popover>
      <PopoverTrigger asChild>
        {state === "in" ? (
          <button
            type="button"
            data-no-pill
            aria-label={`Work timer ${formatClock(worked)}${otLabel ? `, ${otLabel}` : ""}`}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-full bg-[rgb(var(--tint-emerald))] font-medium text-emerald-800 outline-none ring-1 ring-emerald-500/25 transition hover:ring-emerald-500/50 focus-visible:ring-2 focus-visible:ring-ring dark:text-emerald-300",
              mobile ? "h-8 px-2.5 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span className="tabular-nums">{compact ? formatClock(worked).slice(0, 5) : formatClock(worked)}</span>
            {otLabel && !compact && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                +{formatHoursMinutes(overtime)} OT
              </span>
            )}
          </button>
        ) : state === "done" ? (
          <button
            type="button"
            data-no-pill
            aria-label={`Work day complete, ${formatHoursMinutes(worked)}`}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary font-medium text-foreground outline-none transition hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring",
              mobile ? "h-8 px-2.5 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span className="tabular-nums">{formatHoursMinutes(worked)}</span>
          </button>
        ) : (
          <button
            type="button"
            data-no-pill
            aria-label="Log in for work"
            data-topbar-login
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent font-medium text-accent-foreground outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring",
              mobile ? "h-8 px-3 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            {sp.loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            Log in
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-24px))] rounded-[20px] p-4">
        {state === "in" ? (
          <div className="space-y-3">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Working today</div>
              <div className="mt-1 font-display text-3xl font-medium tabular-nums text-foreground">{formatClock(worked)}</div>
              {otLabel && <div className="mt-1 text-[13px] font-medium tabular-nums text-amber-700 dark:text-amber-300">{otLabel}</div>}
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-xl bg-secondary/60 p-2">
                <dt className="text-muted-foreground">Logged in</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">{punch?.check_in_at ? istTimeLabel(punch.check_in_at) : "—"}</dd>
              </div>
              <div className="rounded-xl bg-secondary/60 p-2">
                <dt className="text-muted-foreground">{sp.shiftHours}h shift ends</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">{shiftEnd ? istTimeLabel(shiftEnd) : "—"}</dd>
              </div>
            </dl>
            {unitName && <p className="truncate text-[12px] text-muted-foreground">{unitName}</p>}
            <Button className="h-11 w-full rounded-full" variant="destructive" disabled={sp.loggingOut} onClick={() => sp.logOut()}>
              {sp.loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              Log out
            </Button>
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <Link to="/admin/my-attendance" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                <CalendarClock className="h-3.5 w-3.5" /> My attendance
              </Link>
              <button type="button" data-no-pill onClick={toggleCompact} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                <ChevronsLeftRight className="h-3.5 w-3.5" /> {compact ? "Full timer" : "Compact timer"}
              </button>
            </div>
          </div>
        ) : state === "done" ? (
          <div className="space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Today</div>
            <p className="text-[14px] text-foreground">
              {punch?.check_in_at ? istTimeLabel(punch.check_in_at) : "—"} – {punch?.check_out_at ? istTimeLabel(punch.check_out_at) : "—"} ·{" "}
              <span className="font-medium tabular-nums">{formatHoursMinutes(worked)}</span>
            </p>
            {otLabel && <p className="text-[13px] tabular-nums text-amber-700 dark:text-amber-300">{otLabel}</p>}
            <Link to="/admin/my-attendance" className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
              <CalendarClock className="h-3.5 w-3.5" /> My attendance
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[14px] text-foreground">You have not logged in for work today.</p>
            <Button className="h-11 w-full rounded-full" disabled={sp.loggingIn} onClick={() => sp.logIn({ skipConfirm: true })}>
              {sp.loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
              Log in now
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  return (
    <>
      {chip}

      <Dialog open={greetingOpen} onOpenChange={(o) => !o && dismissGreeting()}>
        <DialogContent className="text-center sm:max-w-md">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-3xl" aria-hidden>
            👋
          </div>
          <DialogTitle className="font-display text-2xl font-medium text-foreground">
            {greetingFor(now)}{firstName ? `, ${firstName}` : ""} 👋
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-1 text-[15px] text-muted-foreground">
              <p>{wd?.is_office === false ? "Welcome to your shift." : "Welcome to the office."}</p>
              <p>
                It's <span className="font-medium tabular-nums text-foreground">{istTimeLabel(now)}</span>, {istDayLabel(now)}. Log in to start your day.
              </p>
            </div>
          </DialogDescription>
          <Button
            className="h-14 w-full rounded-full text-base"
            disabled={sp.loggingIn}
            onClick={() => {
              dismissGreeting();
              sp.logIn({ skipConfirm: true });
            }}
          >
            {sp.loggingIn ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
            Log in
          </Button>
          <button type="button" data-no-pill onClick={dismissGreeting} className="mx-auto text-[13px] text-muted-foreground hover:text-foreground">
            Not now
          </button>
        </DialogContent>
      </Dialog>

      <Dialog open={stillWorkingOpen} onOpenChange={(o) => !o && keepWorking()}>
        <DialogContent className="text-center sm:max-w-md">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[rgb(var(--tint-amber))] text-amber-700 dark:text-amber-300" aria-hidden>
            <Timer className="h-7 w-7" />
          </div>
          <DialogTitle className="font-display text-2xl font-medium text-foreground">Are you still working?</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            Your {sp.shiftHours}-hour shift is complete — you have worked <span className="font-medium tabular-nums text-foreground">{formatHoursMinutes(worked)}</span>.
            {otLabel ? ` Time after the shift counts as overtime (${otLabel}).` : " Time after the shift counts as overtime."}
          </DialogDescription>
          <div className="grid gap-2">
            <Button className="h-12 w-full rounded-full" onClick={keepWorking}>
              Yes, I'm still working
            </Button>
            <Button
              variant="outline"
              className="h-12 w-full rounded-full"
              disabled={sp.loggingOut}
              onClick={() => {
                // If the confirmation is cancelled they are still working: ask again in an hour.
                keepWorking();
                sp.logOut();
              }}
            >
              {sp.loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              Log out now
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <SelfPunchUnitPicker picker={sp.picker} />
    </>
  );
}
