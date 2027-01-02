import { flexOvertimeMs, flexWorkedMs } from "@/lib/flex-duty";
import { useExplicitFab } from "@/components/mobile/MobileActions";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { useEffect, useRef, useState } from "react";
import { CloudOff, Fingerprint, LogIn, LogOut, MapPin, Loader2, Clock, CheckCircle2, AlertTriangle, ExternalLink, Battery, BatteryCharging, Wifi, Signal, Radio } from "lucide-react";

import { useQuery } from "@tanstack/react-query";
import { ShiftStartScreen, shiftScreens } from "@/components/celebration/CelebrationHost";
import { Button } from "@/components/ui/button";
import { fetchMyShiftStart, MY_SHIFT_START_KEY } from "@/lib/shift-start";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { SelfPunchUnitPicker } from "@/components/SelfPunchUnitPicker";
import {
  istDateOf,
  distanceMeters,
  formatDistance,
  mapsUrl,
  DEVIATION_THRESHOLD_M,
  type SelfPunch,
} from "@/lib/self-attendance";

import { isNativePlatform } from "@/lib/native";
import { cn } from "@/lib/utils";
import { attendancePositionStatus } from "@/lib/attendance-position";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { RelieverNotCome } from "@/components/duty/RelieverWait";
import { useDutyLanguage } from "@/lib/duty-language";
import { useSelfPunch, type AllowedUnit } from "@/lib/use-self-punch";
import { officeOvertimeMs } from "@/lib/office-hours";
import { useNow } from "@/lib/my-workday";
import { formatClock, formatHoursMinutes, overtimeMs, workedMs } from "@/lib/workday";

export type { AllowedUnit };

// In-memory reverse-geocode cache keyed by rounded coords.
const placeCache = new Map<string, string>();

function useReverseGeocode(lat: number | null | undefined, lng: number | null | undefined) {
  const [place, setPlace] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  useEffect(() => {
    cancelledRef.current = false;
    if (lat == null || lng == null) { setPlace(null); return; }
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = placeCache.get(key);
    if (cached) { setPlace(cached); return; }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=16&addressdetails=1`,
          { headers: { "Accept-Language": "en" } },
        );
        if (!res.ok) return;
        const j = (await res.json()) as { address?: Record<string, string>; display_name?: string };
        const a = j.address ?? {};
        const primary = a.neighbourhood || a.suburb || a.village || a.town || a.city_district || a.city || a.county;
        const secondary = a.city || a.town || a.state_district || a.state;
        const label = [primary, secondary && secondary !== primary ? secondary : null]
          .filter(Boolean)
          .join(", ") || (j.display_name?.split(",").slice(0, 2).join(",").trim() ?? null);
        if (!cancelledRef.current && label) {
          placeCache.set(key, label);
          setPlace(label);
        }
      } catch { /* ignore */ }
    }, 250);
    return () => { cancelledRef.current = true; clearTimeout(t); };
  }, [lat, lng]);
  return place;
}

function MapLink({
  lat,
  lng,
  label,
}: {
  lat: number | null | undefined;
  lng: number | null | undefined;
  label?: string;
}) {
  const url = mapsUrl(lat, lng);
  const place = useReverseGeocode(lat, lng);
  if (!url || lat == null || lng == null) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex max-w-full flex-col gap-0.5 rounded-md text-xs font-medium text-primary underline-offset-2 hover:underline"
    >
      {place && (
        <span className="inline-flex min-w-0 items-start gap-1">
          <MapPin className="h-3 w-3 shrink-0" />
          <span className="line-clamp-2">{place}</span>
        </span>
      )}
      <span className={cn("inline-flex items-center gap-1 truncate", place ? "pl-4 text-[11px] font-medium text-muted-foreground" : "")}>
        {!place && <MapPin className="h-3 w-3 shrink-0" />}
        {label ?? `${lat.toFixed(4)}, ${lng.toFixed(4)}`}
        <ExternalLink className="h-2.5 w-2.5 opacity-70" />
      </span>
    </a>
  );
}
function LiveTelemetryStrip({ punch }: { punch: SelfPunch }) {
  const { t } = useDutyLanguage();
  const url = mapsUrl(punch.last_lat ?? punch.check_in_lat, punch.last_lng ?? punch.check_in_lng);
  const seen = punch.last_seen_at ? new Date(punch.last_seen_at) : null;
  const secs = seen ? Math.max(0, Math.round((Date.now() - seen.getTime()) / 1000)) : null;
  const seenLabel = secs == null ? t("waiting") : secs < 60 ? t("secondsAgo", { n: secs }) : t("minutesAgo", { n: Math.round(secs / 60) });
  const bat = punch.battery_pct;
  const batTone = bat == null ? "text-muted-foreground" : bat <= 20 ? "text-rose-600 dark:text-rose-400" : bat <= 40 ? "text-amber-600 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400";
  const net = punch.network_type;
  const NetIcon = net === "WiFi" ? Wifi : net === "5G" || net === "4G" ? Signal : Radio;
  return (
    <div className="mobile-glass-control mt-3 flex flex-col gap-2 rounded-xl border border-primary/20 bg-card/65 p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          {t("live")} · {seenLabel}
        </span>
        <span className={cn("inline-flex items-center gap-1", batTone)}>
          {punch.battery_charging ? <BatteryCharging className="h-3.5 w-3.5" /> : <Battery className="h-3.5 w-3.5" />}
          {bat == null ? t("batteryUnknown") : `${bat}%${punch.battery_charging ? " ⚡" : ""}`}
        </span>
        <span className="inline-flex items-center gap-1 text-foreground">
          <NetIcon className="h-3.5 w-3.5" />
          {net ?? t("networkUnknown")}
        </span>
      </div>
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <MapPin className="h-4 w-4" />
          {t("viewLiveLocation")}
          <ExternalLink className="h-3 w-3 opacity-80" />
        </a>
      )}

    </div>
  );
}



function timeStr(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
}

/**
 * "I can't come today" stays on the card until duty starts. The full-screen start prompt offers it too, but
 * only near the start time, and "Not now" took it away for the rest of the day.
 */
function CantCome({ firstName, start }: { firstName: string; start: { logIn: () => void; busy: boolean } }) {
  const { t } = useDutyLanguage();
  const session = useHasSupabaseSession();
  const [open, setOpen] = useState(false);
  shiftScreens.useReady();
  const q = useQuery({ queryKey: [...MY_SHIFT_START_KEY, istDateOf()], enabled: session, queryFn: fetchMyShiftStart, staleTime: 10 * 60_000 });
  if (!q.isSuccess) return null;
  if (q.data?.cant_come) return <p className="text-xs font-medium text-muted-foreground">{t("cantComeSent")}</p>;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-11 rounded-full px-4 text-[13px] sm:h-9" onClick={() => setOpen(true)}>
        {t("cantComeToday")}
      </Button>
      {open && (
        <ShiftStartScreen
          firstName={firstName}
          office={q.data?.source === "office"}
          start={q.data?.start ?? null}
          unitName={q.data?.unit_name ?? null}
          minutesLate={null}
          askReason
          loggingIn={start.busy}
          onLater={() => setOpen(false)}
          onLogIn={() => { setOpen(false); start.logIn(); }}
        />
      )}
    </>
  );
}

export function MarkAttendanceCard({
  candidateId,
  compact,
  simple,
  allowedUnits: allowedUnitsProp,
  proximityThresholdM: proximityProp = 300,
}: {
  candidateId: string | null;
  compact?: boolean;
  /** Status, in/out, live hours and the button only (My Attendance); details live in the day view. */
  simple?: boolean;
  /** Fallback only — the Control Center attendance location rule (server) wins. */
  allowedUnits?: AllowedUnit[];
  proximityThresholdM?: number;
}) {
  const { lang, t } = useDutyLanguage();
  const sp = useSelfPunch({ candidateId, allowedUnits: allowedUnitsProp, proximityThresholdM: proximityProp });
  const { punch, state, allowedUnits, gated, proximityThresholdM, locState, askingLoc } = sp;
  // A site may have its own distance: one number for all sites, or (null) each site shows its own.
  const radii = new Set((allowedUnits ?? []).map((u) => u.radiusM ?? proximityThresholdM));
  const oneRadius = radii.size === 1 ? [...radii][0] : null;
  // Ticks every second while on duty; elapsed time always comes from the saved punch.
  const now = useNow(state === "in", sp.workday?.skewMs ?? 0);
  const worked = sp.flex ? flexWorkedMs(sp.flex, now) : workedMs(punch?.check_in_at, punch?.check_out_at, now);
  // Office staff: overtime is the time after the office end, the same figure the top bar shows.
  const overtime = sp.flex ? flexOvertimeMs(sp.flex, now) : sp.officeEnd
    ? officeOvertimeMs(punch?.check_in_at, punch?.check_out_at, now, sp.officeEnd)
    : sp.isGuard ? 0 : overtimeMs(worked, sp.shiftHours);
  const duration = punch?.check_in_at ? (state === "in" ? formatClock(worked) : formatHoursMinutes(worked, lang)) : "";
  const overtimeText = formatHoursMinutes(overtime, lang);
  const mobileApp = useMobileApp();
  // One Start / End duty on the screen: computers have it in the top bar only. On phones it is the wide button in
  // this card; scrolled out of sight, the round floating button takes over. My Profile leaves it to the top bar.
  const punchHere = mobileApp && !(compact && simple) && !!candidateId;
  useEffect(() => {
    if (!punchHere || state !== "idle") return;
    const root = document.documentElement;
    root.dataset.punchOnPage = "true";
    return () => { delete root.dataset.punchOnPage; };
  }, [punchHere, state]);
  const nextPunch: { label: string; icon: typeof LogIn; run: () => void; busy: boolean } | null =
    sp.isLoading
      ? null // on duty or not is still being read: never offer the wrong button first
      : state === "idle"
        ? { label: t("startDuty"), icon: LogIn, run: () => sp.logIn(), busy: sp.loggingIn }
        : state === "in"
          ? { label: t("endDuty"), icon: LogOut, run: () => sp.logOut(), busy: sp.loggingOut }
          : sp.canStartAgain
            ? { label: t("startAgain"), icon: LogIn, run: () => sp.logIn(), busy: sp.loggingIn }
            : null;
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!button || typeof IntersectionObserver === "undefined") return;
    // Under the top bar or behind the bottom bar counts as out of sight.
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: "-64px 0px -84px 0px", threshold: 0.6 });
    io.observe(button);
    return () => { io.disconnect(); setInView(true); };
  }, [button]);
  useExplicitFab(
    nextPunch ? { label: nextPunch.label, icon: nextPunch.icon, round: true, onClick: nextPunch.run, disabled: nextPunch.busy || locState === "unavailable" } : undefined,
    punchHere && !!button && !inView,
  );

  const pillClass =
    state === "done"
      ? "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20"
      : state === "in"
      ? "bg-amber-500/10 text-amber-600 ring-amber-500/20"
      : sp.isLoading
      ? "bg-muted text-muted-foreground ring-border"
      : "bg-destructive/10 text-destructive ring-destructive/20";

  // Phones: straight under the title. Without GPS nothing else on this card works, and at the bottom of
  // the card the "Turn on GPS" button sat behind the menu bar.
  const gpsWarning = locState && locState !== "granted" && state !== "done" ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 text-[13px] font-semibold text-destructive sm:text-[11px]">
            {t(locState === "unavailable" ? "locationUnavailable" : "locationOff")}
          </p>
          {locState !== "unavailable" && (
            <Button
              size="sm"
              variant="outline"
              className="h-11 rounded-lg text-sm font-semibold sm:h-9 sm:text-xs"
              disabled={askingLoc}
              onClick={() => void sp.enableLocation()}
            >
              {askingLoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
              {t("turnOnGps")}
            </Button>
          )}
        </div>
  ) : null;

  return (
    <section
      className={cn(
        "rounded-2xl border border-border/60 bg-card/90 shadow-sm backdrop-blur-xl sm:rounded-3xl",
        compact ? "p-3.5 sm:p-4" : "p-4 sm:p-6",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-[13rem] flex-1 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Fingerprint className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t("today")}</div>
            <h3 className="mt-0.5 text-lg font-bold text-foreground sm:text-xl">{t("myAttendance")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(isNativePlatform() ? "checkInApp" : "checkOnWeb")}
            </p>
          </div>
        </div>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1", pillClass)}>
          {state === "done" ? (
            <><CheckCircle2 className="h-3.5 w-3.5" /> {t("completed")}</>
          ) : state === "in" ? (
            <><Clock className="h-3.5 w-3.5" /> {t("onDuty")} <span className="tabular-nums">{duration ? `· ${duration}` : ""}</span>{overtime >= 60_000 ? <span className="tabular-nums"> · +{overtimeText} OT</span> : null}</>
          ) : sp.isLoading ? (
            <>{sp.unreadable ? t("dutyUnknown") : "…"}</>
          ) : (
            <><Fingerprint className="h-3.5 w-3.5" /> {t("notMarked")}</>
          )}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 empty:hidden">
        <DutyLanguageSwitch />
        {!compact && state === "idle" && !sp.isLoading && candidateId && <CantCome firstName={sp.firstName} start={{ logIn: () => sp.logIn(), busy: sp.loggingIn }} />}
      </div>
      {sp.unreadable && (
        <div className="mt-3 grid gap-2 rounded-xl border border-border bg-muted/50 p-3 text-sm font-medium">
          {t("dutyUnread")}
          <Button variant="outline" className="h-11 w-full" onClick={sp.retryRead}>{t("readAgain")}</Button>
        </div>
      )}
      {sp.waitingToSend && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/15 px-3 py-2.5 text-sm font-medium text-amber-800 dark:text-amber-200">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t("dutyWaiting")}
        </p>
      )}
      {gpsWarning && mobileApp && gpsWarning}
      {punchHere && nextPunch && (
        <Button
          ref={setButton}
          data-no-confirm="true"
          className={cn("mt-3 h-14 w-full rounded-full text-base font-semibold", state === "in" && "bg-emerald-600 text-white hover:bg-emerald-600/90")}
          disabled={nextPunch.busy || locState === "unavailable"}
          onClick={nextPunch.run}
        >
          {nextPunch.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <nextPunch.icon className="h-5 w-5" />}
          {nextPunch.label}
        </Button>
      )}

      <div className={cn("mt-3 grid gap-2 sm:mt-4 sm:gap-3", simple ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2")}>
        <div className="rounded-xl border border-border/50 bg-background/40 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t(punch && punch.punch_date !== istDateOf() ? "dutyStartedYesterday" : "dutyStarted")}
          </div>
          <div className="mt-0.5 font-display text-base font-bold tabular-nums text-foreground sm:text-lg">
            {timeStr(punch?.check_in_at ?? null)}
          </div>
          {punch?.check_in_lat != null && (
            <div className="mt-1 truncate">
              <MapLink lat={punch.check_in_lat} lng={punch.check_in_lng} />
            </div>
          )}
        </div>
        <div className="rounded-xl border border-border/50 bg-background/40 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("dutyEnded")}</div>
          <div className="mt-0.5 font-display text-base font-bold tabular-nums text-foreground sm:text-lg">
            {timeStr(punch?.check_out_at ?? null)}
          </div>
          {punch?.check_out_lat != null && (
            <div className="mt-1 truncate">
              <MapLink lat={punch.check_out_lat} lng={punch.check_out_lng} />
            </div>
          )}
        </div>
        {simple && (
          <div className="rounded-xl border border-border/50 bg-background/40 p-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("hours")}</div>
            <div className="mt-0.5 font-display text-base font-bold tabular-nums text-foreground sm:text-lg">{duration || "—"}</div>
            {overtime >= 60_000 && <div className="mt-1 text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">{t("overtimePlus", { time: overtimeText })}</div>}
          </div>
        )}
      </div>

      {(sp.flex?.parts.length ?? 0) > 1 && (
        <ul className="mt-2 flex flex-wrap gap-1.5 text-xs font-medium tabular-nums" aria-label={t("dutyParts")}>
          {sp.flex!.parts.map((p) => <li key={p.start} className="rounded-full bg-secondary px-2.5 py-1">{timeStr(p.start)} – {p.end ? timeStr(p.end) : t("onDuty")}</li>)}
        </ul>
      )}

      {!simple && (() => {
        const dist = distanceMeters(
          punch?.check_in_lat != null && punch?.check_in_lng != null ? { lat: punch.check_in_lat, lng: punch.check_in_lng } : null,
          punch?.check_out_lat != null && punch?.check_out_lng != null ? { lat: punch.check_out_lat, lng: punch.check_out_lng } : null,
        );
        if (dist == null) return null;
        const deviated = dist > DEVIATION_THRESHOLD_M;
        // Someone who may start and end anywhere (drivers) ends elsewhere every day: nothing to warn about.
        if (deviated && !gated) return null;
        return (
          <div
            className={cn(
              "mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] font-semibold ring-1",
              deviated
                ? "bg-amber-500/10 text-amber-700 ring-amber-500/20 dark:text-amber-400"
                : "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:text-emerald-400",
            )}
          >
            {deviated ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            <span className="min-w-0 flex-1 truncate">
              {t(deviated ? "locationDeviation" : "sameLocation", { distance: formatDistance(dist) })}
            </span>
          </div>
        );
      })()}

      {!simple && gated && (allowedUnits?.length ?? 0) > 0 && (
        <div className="mt-3 rounded-xl border border-border/50 bg-background/40 p-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t((allowedUnits?.length ?? 0) > 1 ? "assignedUnits" : "assignedUnit")}
            </div>
            {oneRadius != null && (
              <span className="text-[11px] font-semibold text-muted-foreground">{t("withinMetres", { metres: oneRadius })}</span>
            )}
          </div>
          <ul className="mt-1.5 space-y-1.5">
            {(allowedUnits ?? []).map((u) => {
              const hasCoords = u.latitude != null && u.longitude != null;
              const ref = hasCoords
                ? { lat: u.latitude as number, lng: u.longitude as number }
                : null;
              const here =
                punch?.last_lat != null && punch?.last_lng != null
                  ? { lat: punch.last_lat, lng: punch.last_lng }
                  : punch?.check_in_lat != null && punch?.check_in_lng != null
                  ? { lat: punch.check_in_lat, lng: punch.check_in_lng }
                  : null;
              const d = ref && here ? distanceMeters(here, ref) : null;
              const within = d != null && attendancePositionStatus(d, punch?.last_accuracy ?? punch?.check_in_accuracy ?? 0, u.radiusM ?? proximityThresholdM) === "within";
              return (
                <li
                  key={u.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/40 bg-card/60 px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-semibold text-foreground">{u.name}</div>
                    {oneRadius == null && (
                      <div className="text-[11px] text-muted-foreground">{t("withinMetres", { metres: u.radiusM ?? proximityThresholdM })}</div>
                    )}
                    {hasCoords && <MapLink lat={u.latitude} lng={u.longitude} label={t("openMap")} />}
                  </div>
                  {d != null && (
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1",
                        within
                          ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:text-emerald-400"
                          : "bg-amber-500/10 text-amber-700 ring-amber-500/20 dark:text-amber-400",
                      )}
                    >
                      {attendancePositionStatus(d, punch?.last_accuracy ?? punch?.check_in_accuracy ?? 0, u.radiusM ?? proximityThresholdM) === "uncertain"
                        ? t("locationUncertain")
                        : t("distanceAway", { distance: formatDistance(d) })}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {state === "in" && <RelieverNotCome now={now} />}
      {!simple && state === "in" && punch && <LiveTelemetryStrip punch={punch} />}

      {gpsWarning && !mobileApp && gpsWarning}

      <div className="mt-3 empty:hidden sm:mt-4">
        {state === "done" && (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 text-center text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            {t(overtime >= 60_000 ? "recordedTodayOt" : "recordedToday", { time: duration, overtime: overtimeText })}
          </div>
        )}
      </div>

      <SelfPunchUnitPicker picker={sp.picker} />
    </section>
  );
}
