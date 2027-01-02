import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import { RelieverNotCome, useMyRelieverWait } from "@/components/duty/RelieverWait";
import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  CheckCircle2,
  ChevronsLeftRight,
  Loader2,
  LogIn,
  LogOut,
  Timer,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelfPunchUnitPicker } from "@/components/SelfPunchUnitPicker";
import { PresenceCheckAlert, PresenceCheckPreview } from "@/components/PresenceCheckAlert";
import { useQuery } from "@tanstack/react-query";
import { fetchMyOpenPresenceChecks, MY_OPEN_PRESENCE_KEY } from "@/lib/presence-checks";
import { useMyWorkday, useNow } from "@/lib/my-workday";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { supabase } from "@/integrations/supabase/client";
import {
  CelebrationHost,
  EndSoonBanner,
  ShiftSoonBanner,
  shiftScreens,
  ShiftStartScreen,
} from "@/components/celebration/CelebrationHost";
import {
  endPhase,
  endPromptDue,
  istTodayAt,
  minutesToEnd,
  officeOvertimeMs,
} from "@/lib/office-hours";
import { CelebrationPreview } from "@/components/celebration/CelebrationPreview";
import { DutyAlertPreview } from "@/components/duty/DutyAlertPreview";
import {
  fetchMyShiftStart,
  minutesToStart,
  MY_SHIFT_START_KEY,
  shiftPhase,
} from "@/lib/shift-start";
import { FlexDutyAsk } from "@/components/duty/FlexDutyAsk";
import { flexOvertimeMs, flexWorkedMs } from "@/lib/flex-duty";
import { onRing, useRing } from "@/lib/phone-ring";
import { useSelfPunch } from "@/lib/use-self-punch";
import { useCurrentPermissions } from "@/lib/rbac";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { DutyPreviewContext, useDutyLanguage } from "@/lib/duty-language";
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
  GUARD_REMIND_MS,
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
  const { can, roleKey, isLoading } = useCurrentPermissions();
  shiftScreens.useReady();
  // "View as user" must never start someone else's work day from the admin's browser.
  const [impersonating, setImpersonating] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    setImpersonating(!!readImpersonation());
    try {
      setPreview(new URLSearchParams(window.location.search).get("preview"));
    } catch {
      /* ignore */
    }
  }, []);
  // ?preview=start|soon|in|out|ot|duty|presence|presence-done shows the screens with sample data (nothing is saved) — for review and training videos.
  if (preview && ["start", "soon", "in", "out", "ot"].includes(preview))
    return <SampleScreen><CelebrationPreview kind={preview} /></SampleScreen>;
  if (preview === "duty") return <SampleScreen><DutyAlertPreview /></SampleScreen>;
  if (preview === "presence" || preview === "presence-done")
    return <SampleScreen><PresenceCheckPreview done={preview === "presence-done"} /></SampleScreen>;
  // Computers: the top bar is the one place for Start / End duty, the same for every employee (owner 2-Jan): also
  // before their first duty and for people without a role yet (they count as guards). The welcome and "are you coming"
  // screens stay with those who use it already.
  const eligible = !!wd.data?.eligible;
  const allowed = eligible || (!mobile && (can("my_attendance") || (!isLoading && !roleKey)));
  // "View as user": the button is shown where that person sees it, but it cannot be pressed for them.
  if (impersonating) return !mobile && allowed && wd.data?.candidate_id ? <ViewOnlyDuty candidateId={wd.data.candidate_id} /> : null;
  // Still being read (or a failed read, which tries again by itself): the place is kept, so nothing jumps or goes missing.
  if (!wd.data) return mobile ? null : <span aria-hidden data-duty-loading className="h-11 w-[116px] shrink-0 animate-pulse rounded-full bg-secondary motion-reduce:animate-none" />;
  if (!allowed || !wd.data.candidate_id) return null;
  return (
    <>
      <CelebrationHost />
      <CompanionInner mobile={mobile} eligible={eligible} candidateId={wd.data.candidate_id} />
      {/* Random presence checks ring full screen while the app is open. */}
      <PresenceCheckAlert
        candidateId={wd.data.candidate_id}
        name={wd.data.full_name ?? "Employee"}
      />
    </>
  );
}

/** What the person being viewed has in their top bar: Start duty, or that they are on duty. Never pressable. */
function ViewOnlyDuty({ candidateId }: { candidateId: string }) {
  const { t } = useDutyLanguage();
  const onDuty = useQuery({
    queryKey: ["view-only-duty", candidateId],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("self_attendance_punches" as never)
        .select("id")
        .eq("candidate_id", candidateId)
        .gte("punch_date", istDateOf(new Date(Date.now() - 86_400_000)))
        .not("check_in_at", "is", null)
        .is("check_out_at", null)
        .limit(1);
      if (error) throw error;
      return ((data ?? []) as unknown[]).length > 0;
    },
  });
  return (
    <button type="button" data-no-pill data-topbar-login disabled title="Only the person themself can press this"
      className={cn("inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-medium text-accent-foreground opacity-60", onDuty.isPending && "invisible")}>
      {onDuty.data ? <LogOut className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
      <span>{t(onDuty.data ? "endDuty" : "startDuty")}</span>
    </button>
  );
}

/** Sample screens show the guard's view, English / हिंदी switch included, whoever opens them. */
const SampleScreen = ({ children }: { children: React.ReactNode }) => (
  <DutyPreviewContext.Provider value={true}>{children}</DutyPreviewContext.Provider>
);

function CompanionInner({ mobile, eligible, candidateId }: { mobile: boolean; eligible: boolean; candidateId: string }) {
  const sp = useSelfPunch({ candidateId });
  const { lang, t } = useDutyLanguage();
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
  // Just ended a duty (a night duty ends on the next date): no "time to start your day" straight after it.
  const wasIn = useRef(false);
  useEffect(() => {
    if (state === "in") wasIn.current = true;
    else if (wasIn.current && !sp.isLoading) {
      wasIn.current = false;
      dismissGreeting();
    }
  }, [state, sp.isLoading, dismissGreeting]);
  const greetingOpen = shouldGreet({
    eligible,
    workday: wd?.workday !== false,
    punchState: sp.isLoading ? "loading" : state,
    dismissed: dismissed || sp.loggingIn,
  });

  // ---- Today's start time: duty assignment, else usual log-in time (owner 16-Dec) ----
  const session = useHasSupabaseSession();
  const startQ = useQuery({
    queryKey: [...MY_SHIFT_START_KEY, istDateOf()], // a new day asks again, also when the app stays open overnight
    enabled: session && eligible && state !== "in" && state !== "done",
    queryFn: fetchMyShiftStart,
    staleTime: 10 * 60_000,
  });
  const startAt = startQ.data?.start ?? null;

  // ---- Live clock: every second on duty or while greeting, else every 30s ----
  const now = useNow(true, skew, state === "in" || greetingOpen ? 1_000 : 30_000);
  const phase = shiftPhase(now, startAt);
  const notStarted = state !== "in" && state !== "done" && !sp.isLoading;
  const dayKey = istDateOf();
  // Closed for today only.
  const [soonClosedOn, setSoonClosedOn] = useState("");
  const soonClosed = soonClosedOn === dayKey;
  const setSoonClosed = (closed: boolean) => setSoonClosedOn(closed ? istDateOf() : "");
  const showSoon = notStarted && phase === "soon" && !soonClosed && !startQ.data?.cant_come;
  // Full-screen start: at the start time (if known), else the old once-a-day greeting moment.
  const showStart =
    greetingOpen &&
    !startQ.data?.cant_come &&
    !startQ.isLoading &&
    (startAt ? phase === "now" : true);
  const minutesLate = startAt ? Math.max(0, -Math.round(minutesToStart(now, startAt))) : null;
  // The phone rings with the screen: 10 minutes before, at the start and at the end (not when the app is opened hours later).
  useRing(showSoon && minutesToStart(now, startAt!) <= 10, startAt, 6);
  useRing(showStart && minutesLate != null && minutesLate <= 15, startAt);
  useEffect(() => onRing((k) => { if (k === "start") setDismissed(false); if (k === "soon") setSoonClosed(false); }), []);
  const flex = sp.flex; // flexible duty: several parts, OT only after "Continue"
  const worked = flex ? flexWorkedMs(flex, now) : workedMs(punch?.check_in_at, punch?.check_out_at, now);
  // Office staff (owner 21-Dec): fixed office end time — overtime is time after it.
  const officeEnd = flex ? null : sp.officeEnd;
  const overtime = flex ? flexOvertimeMs(flex, now) : officeEnd
    ? officeOvertimeMs(punch?.check_in_at, punch?.check_out_at, now, officeEnd)
    : sp.isGuard ? 0 : overtimeMs(worked, sp.shiftHours);

  // ---- "Are you still working?" (persisted per person + work day) ----
  const swKey = punch?.punch_date ? stillWorkingKey(candidateId, punch.punch_date) : null;
  const [swSaved, setSwSaved] = useState<{ key: string | null; state: StillWorkingState }>({ key: null, state: {} });
  // The saved answer is read in the same moment as the punch. Reading it a moment later made the question open
  // again on every page load and wiped the "Continue" already given.
  const sw = useMemo(() => (swSaved.key === swKey ? swSaved.state : swKey ? readStillWorking(swKey) : {}), [swKey, swSaved]);
  const setSw = (state: StillWorkingState) => setSwSaved({ key: swKey, state });
  useEffect(() => {
    if (!swKey) return;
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
  // A ringing presence check comes first; this question waits until it is answered.
  const presenceQ = useQuery({ queryKey: MY_OPEN_PRESENCE_KEY, queryFn: fetchMyOpenPresenceChecks, enabled: false });
  const stillWorkingDue =
    !flex &&
    !presenceQ.data?.length &&
    state === "in" &&
    !sp.loggingOut &&
    (officeEnd
      ? endPromptDue(now, officeEnd, true, sw.continuedAt)
      : isStillWorkingDue(punch, sp.shiftHours, sw, now, sp.isGuard ? GUARD_REMIND_MS : undefined));
  // Opens with all its buttons in place: the "reliever has not come" answer is read first (a failed read never holds it back).
  const relieverQ = useMyRelieverWait(stillWorkingDue && !officeEnd);
  const stillWorkingOpen = stillWorkingDue && (!!officeEnd || relieverQ.isFetched || relieverQ.isError || relieverQ.failureCount > 0);
  const [endSoonClosedOn, setEndSoonClosedOn] = useState("");
  const endSoonClosed = endSoonClosedOn === dayKey;
  const showEndSoon =
    !!officeEnd && state === "in" && !endSoonClosed && endPhase(now, officeEnd) === "soon";
  const endLabel = officeEnd ? istTimeLabel(istTodayAt(now, officeEnd)) : null;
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

  const shiftEnd = flex
    ? flex.regular_end_at ? new Date(flex.regular_end_at).getTime() : null
    : officeEnd
    ? istTodayAt(now, officeEnd)
    : punch?.check_in_at
      ? new Date(punch.check_in_at).getTime() + sp.shiftHours * 3_600_000
      : null;
  useRing(stillWorkingOpen && !!shiftEnd && now - shiftEnd < 15 * 60_000, swKey);
  const unitName = (sp.allowedUnits ?? []).find((u) => u.id === punch?.unit_id)?.name ?? null;
  const workedText = formatHoursMinutes(worked, lang);
  const otLabel =
    overtime >= 60_000 ? t("overtimePlus", { time: formatHoursMinutes(overtime, lang) }) : null;
  const shiftDone = t(sp.isGuard ? "dutyTimeOverText" : otLabel ? "shiftCompleteOt" : "shiftComplete", {
    hours: sp.shiftHours,
    overtime: otLabel ?? "",
  }).split("{worked}");

  const chip = state !== "in" && state !== "done" ? (
    // One tap: the place is checked and shown before anything is saved.
          <button
            type="button"
            data-no-pill
            aria-label={t("startDuty")}
            data-topbar-login
            // On duty or not is still being read: keep the place, never show the wrong button first.
            disabled={sp.isLoading || sp.loggingIn}
            onClick={() => sp.logIn()}
            className={cn(
              sp.isLoading && "invisible",
              "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent font-medium text-accent-foreground outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring",
              mobile ? "h-8 px-3 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            {sp.loggingIn ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogIn className="h-4 w-4" />
            )}
            <span data-topbar-login-text className={mobile ? "max-[22.4em]:sr-only" : undefined}>{t("startDuty")}</span>
          </button>
  ) : (
    // A new key closes the small window once duty has started or ended, so it never lies over the full screen.
    <Popover key={state}>
      <PopoverTrigger asChild>
        {state === "in" ? (
          <button
            type="button"
            data-no-pill
            aria-label={`${t("workTimer", { time: formatClock(worked) })}${otLabel ? `, ${otLabel}` : ""}`}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-full bg-[rgb(var(--tint-emerald))] font-medium text-emerald-800 outline-none ring-1 ring-emerald-500/25 transition hover:ring-emerald-500/50 focus-visible:ring-2 focus-visible:ring-ring dark:text-emerald-300",
              mobile ? "h-8 px-2.5 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            {/* Phones: the words, not a bare timer. Nobody knew the time could be tapped (owner 2-Jan); it is in the window. */}
            {mobile && <span data-topbar-end className="whitespace-nowrap font-semibold max-[21em]:sr-only">{t("endDuty")}</span>}
            <span data-topbar-time className={cn("tabular-nums", mobile && "hidden max-[21em]:inline")}>
              {compact || mobile ? formatClock(worked).slice(0, 5) : formatClock(worked)}
            </span>
            {/* Phones: only "OT" — the full time opened with a tap; the long text pushed the photo off the bar. */}
            {otLabel && !compact && mobile && (
              <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">OT</span>
            )}
            {otLabel && !compact && !mobile && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                +{formatHoursMinutes(overtime, lang)} OT
              </span>
            )}
            {!mobile && <span className="border-l border-emerald-700/25 pl-2 font-semibold dark:border-emerald-300/25">{t("endDuty")}</span>}
          </button>
        ) : state === "done" ? (
          <button
            type="button"
            data-no-pill
            aria-label={t("workDayComplete", { time: workedText })}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary font-medium text-foreground outline-none transition hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring",
              mobile ? "h-8 px-2.5 text-[12px]" : "h-11 px-4 text-[13px]",
            )}
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span className="tabular-nums">{workedText}</span>
          </button>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-24px))] rounded-[var(--r-card)] p-4">
        <DutyLanguageSwitch className="mb-3" />
        {state === "in" ? (
          <div className="space-y-3">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                {t("workingToday")}
              </div>
              <div className="mt-1 font-display text-3xl font-medium tabular-nums text-foreground">
                {formatClock(worked)}
              </div>
              {otLabel && (
                <div className="mt-1 text-[13px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                  {otLabel}
                </div>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-xl bg-secondary/60 p-2">
                <dt className="text-muted-foreground">{t("dutyStarted")}</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {punch?.check_in_at ? istTimeLabel(punch.check_in_at) : "—"}
                </dd>
              </div>
              <div className="rounded-xl bg-secondary/60 p-2">
                <dt className="text-muted-foreground">
                  {officeEnd ? "Office ends" : t("shiftEnds", { hours: sp.shiftHours })}
                </dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {shiftEnd ? istTimeLabel(shiftEnd) : "—"}
                </dd>
              </div>
            </dl>
            {unitName && <p className="truncate text-[12px] text-muted-foreground">{unitName}</p>}
            <Button
              className="h-11 w-full rounded-full"
              variant="destructive"
              disabled={sp.loggingOut}
              onClick={() => sp.logOut()}
            >
              {sp.loggingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              {t("endDuty")}
            </Button>
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <Link
                to="/admin/my-attendance"
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                <CalendarClock className="h-3.5 w-3.5" /> {t("myAttendance")}
              </Link>
              <button
                type="button"
                data-no-pill
                onClick={toggleCompact}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              >
                <ChevronsLeftRight className="h-3.5 w-3.5" />{" "}
                {t(compact ? "fullTimer" : "compactTimer")}
              </button>
            </div>
          </div>
        ) : state === "done" ? (
          <div className="space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              {t("today")}
            </div>
            <p className="text-[14px] text-foreground">
              {punch?.check_in_at ? istTimeLabel(punch.check_in_at) : "—"} –{" "}
              {punch?.check_out_at ? istTimeLabel(punch.check_out_at) : "—"} ·{" "}
              <span className="font-medium tabular-nums">{workedText}</span>
            </p>
            {otLabel && (
              <p className="text-[13px] tabular-nums text-amber-700 dark:text-amber-300">
                {otLabel}
              </p>
            )}
            {sp.canStartAgain && (
              <Button className="h-11 w-full rounded-full" disabled={sp.loggingIn} onClick={() => sp.logIn()}>
                {sp.loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}{t("startAgain")}
              </Button>
            )}
            <Link
              to="/admin/my-attendance"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline"
            >
              <CalendarClock className="h-3.5 w-3.5" /> {t("myAttendance")}
            </Link>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );

  return (
    <>
      {chip}

      {showSoon && (
        <ShiftSoonBanner
          minutes={minutesToStart(now, startAt!)}
          loggingIn={sp.loggingIn}
          onClose={() => setSoonClosed(true)}
          onLogIn={() => {
            setSoonClosed(true);
            sp.logIn({ skipConfirm: true });
          }}
        />
      )}
      {showStart && (
        <ShiftStartScreen
          firstName={firstName}
          office={startQ.data?.source === "office"}
          start={startAt}
          unitName={startQ.data?.unit_name ?? null}
          minutesLate={minutesLate}
          loggingIn={sp.loggingIn}
          onLater={dismissGreeting}
          onLogIn={() => {
            dismissGreeting();
            sp.logIn({ skipConfirm: true });
          }}
        />
      )}

      {showEndSoon && (
        <EndSoonBanner
          minutes={minutesToEnd(now, officeEnd!)}
          endLabel={endLabel ?? ""}
          onClose={() => setEndSoonClosedOn(istDateOf())}
        />
      )}

      <FlexDutyAsk candidateId={candidateId} flex={presenceQ.data?.length ? null : flex} now={now} ending={sp.loggingOut} onEnd={() => sp.logOut()} />

      <Dialog open={stillWorkingOpen} onOpenChange={(o) => !o && keepWorking()}>
        <DialogContent className="text-center sm:max-w-md">
          <div
            className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[rgb(var(--tint-amber))] text-amber-700 dark:text-amber-300"
            aria-hidden
          >
            <Timer className="h-7 w-7" />
          </div>
          <DialogTitle className="font-display text-2xl font-medium text-foreground">
            {officeEnd ? "Your duty time is over" : t(sp.isGuard ? "dutyTimeOver" : "stillWorkingTitle")}
          </DialogTitle>
          <DialogDescription className="!block text-[15px] text-muted-foreground">
            {officeEnd ? (
              <>
                Office time ended at {endLabel}. You have worked{" "}
                <span className="font-medium tabular-nums text-foreground">
                  {formatHoursMinutes(worked)}
                </span>{" "}
                today. Continue to keep working — time after {endLabel} counts as overtime
                {otLabel ? ` (${otLabel} so far)` : ""} — or end your duty now.
              </>
            ) : (
              <>
                {shiftDone[0]}
                <span className="font-medium tabular-nums text-foreground">{workedText}</span>
                {shiftDone[1]}
              </>
            )}
          </DialogDescription>
          <div className="grid gap-2">
            {/* A guard has no "continue" (owner 28-Dec): OT is only an OT duty from his officer. */}
            {!sp.isGuard && (
              <Button className="h-12 w-full rounded-full" onClick={keepWorking}>
                {officeEnd ? "Continue working (overtime)" : t("stillWorkingYes")}
              </Button>
            )}
            {!officeEnd && <RelieverNotCome now={now} compact />}
            <Button
              variant={sp.isGuard ? "default" : "outline"}
              className={cn("h-12 w-full rounded-full", sp.isGuard && "order-first")}
              disabled={sp.loggingOut}
              onClick={() => {
                // If the confirmation is cancelled they are still working: ask again in an hour.
                keepWorking();
                sp.logOut();
              }}
            >
              {sp.loggingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              {t(officeEnd ? "endDuty" : "endDutyNow")}
            </Button>
          </div>
          <DutyLanguageSwitch className="mx-auto" />
        </DialogContent>
      </Dialog>

      <SelfPunchUnitPicker picker={sp.picker} />
    </>
  );
}
