import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { selfPunchTodayKey } from "@/lib/use-self-punch";
import { useMe } from '@/lib/use-me';
import { trackingEligible, usableLocationFix } from '@/lib/work-location';
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { fetchTodayPunch, pushTelemetry, readBattery, readNetworkType, distanceMeters } from "@/lib/self-attendance";
import { sendTrackPoints } from "@/lib/field-visits";
import { keepRoutePoint, ROUTE_MIN_MOVE_M, sendRoute } from "@/lib/driver-route";
import { useSendWaitingPunches } from "@/lib/waiting-punch";
import { confirmAction } from "@/components/ConfirmProvider";
import { useDutyLanguage } from "@/lib/duty-language";
import { toast } from "sonner";
import { REALTIME_THROTTLE_MS } from "@/lib/dashboard-realtime";
import { readImpersonation } from "@/lib/impersonation";
import { dutyTrackingPlugin, syncDutyTracking } from "@/lib/duty-tracking";

/** How often (ms) we push the officer's position while on duty. */
const BEACON_INTERVAL_MS = 30_000; // twice a minute
/** Minimum movement (m) before a new track point is stored. */
const MIN_MOVE_METERS = 25;
/** Re-check the punch state at this cadence so check-in/out is picked up without a reload. */
const PUNCH_POLL_MS = 60_000;

type Last = { lat: number; lng: number; at: number } | null;

/**
 * Foreground live-location beacon for field officers and transport drivers.
 *
 * Mounted once in the admin layout: while the signed-in employee is on
 * duty (checked in, not checked out), their position is streamed to
 * `self_attendance_punches` telemetry on every screen — not only on Radar —
 * so viewers with Radar access see them move in real time. Track points are
 * appended when they actually move, keeping the day's trail meaningful.
 */
export function useLiveLocationBeacon() {
  const { candidateId, roleKey } = useCurrentUserRole();
  const me = useMe();
  const qc = useQueryClient();
  const { t } = useDutyLanguage();
  // "View as user": another person's waiting duty is never sent from here.
  useSendWaitingPunches(readImpersonation() ? null : candidateId, (r) => {
    for (const key of ["self-attendance-today", "self-attendance-month", "my-flex-duty", "my-workday"]) void qc.invalidateQueries({ queryKey: [key] });
    if (r.sent.length) toast.success(t("dutySentLate"));
    if (r.refused) void confirmAction({ title: t("dutyRefused"), description: r.refused.why, confirmText: t("gotIt"), hideCancel: true, tone: "warning" });
  });
  const eligible = trackingEligible(roleKey, me.designation);
  const punchRef = useRef<{ id: string; onDuty: boolean } | null>(null);
  const lastRef = useRef<Last>(null);
  // The same answer the Start / End duty button uses, so tracking begins the moment duty starts, and a
  // stretch without network keeps the last known answer.
  const punchQ = useQuery({
    queryKey: selfPunchTodayKey(candidateId),
    enabled: (eligible || !!dutyTrackingPlugin()) && !!candidateId,
    queryFn: () => (candidateId ? fetchTodayPunch(candidateId) : null),
    refetchInterval: PUNCH_POLL_MS,
  });
  const punchId = punchQ.data?.id ?? null;
  const onDuty = !!punchQ.data?.check_in_at && !punchQ.data.check_out_at;

  // New phone app: the app itself follows the whole duty, also with the screen off. Drivers, guards, field officers.
  const nativeRef = useRef(false);
  const answered = punchQ.isSuccess;
  useEffect(() => {
    if (!candidateId || !answered || !dutyTrackingPlugin() || readImpersonation()) return;
    let gone = false;
    const sync = () => void syncDutyTracking(punchId, onDuty).then((on) => { if (!gone) nativeRef.current = on; });
    sync();
    const again = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", again);
    return () => { gone = true; document.removeEventListener("visibilitychange", again); };
  }, [candidateId, answered, punchId, onDuty]);

  useEffect(() => {
    const wasOnDuty = punchRef.current?.onDuty;
    punchRef.current = punchId ? { id: punchId, onDuty } : null;
    // Duty just ended: send the last stretch of the route now, not when the app opens next.
    if (wasOnDuty && !onDuty && eligible && candidateId && roleKey !== "field_officer" && !readImpersonation()) void sendRoute(candidateId).catch(() => {});
  }, [punchId, onDuty, eligible, candidateId, roleKey]);

  useEffect(() => {
    if (!eligible || !candidateId) return;
    // "View as user": the admin's own position must never be saved as this person's.
    if (readImpersonation()) return;
    const employeeId = candidateId;
    const foKey = `fo:${candidateId}`;
    lastRef.current = null;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    let cancelled = false;
    let watchId: number | null = null;
    let pushTimer: number | null = null;
    let current: { lat: number; lng: number; accuracy: number | null; timestamp: number } | null = null;
    let flushing = false;
    let lastPushedAt = 0;

    /** Drivers: a route point about every 75 m, kept on the phone first so a stretch without network is not lost. */
    function noteRoute() {
      if (nativeRef.current || roleKey === "field_officer" || !punchRef.current?.onDuty || !current || !usableLocationFix(current.timestamp, current.accuracy)) return;
      const from = lastRef.current;
      if (from && (distanceMeters(from, current) ?? 0) < ROUTE_MIN_MOVE_M) return;
      keepRoutePoint(employeeId, { lat: current.lat, lng: current.lng, accuracy: current.accuracy ?? 0, at: new Date(current.timestamp).toISOString() });
      lastRef.current = { lat: current.lat, lng: current.lng, at: Date.now() };
    }

    async function flush() {
      const punch = punchRef.current;
      if (nativeRef.current || cancelled || flushing || Date.now() - lastPushedAt < BEACON_INTERVAL_MS || !punch?.onDuty || !current || !usableLocationFix(current.timestamp, current.accuracy)) return;
      flushing = true;
      const geo = { lat: current.lat, lng: current.lng, accuracy: current.accuracy ?? 0 };
      // Drivers: the route kept on the phone goes with every live update; unsent points stay for the next try.
      if (roleKey !== "field_officer") void sendRoute(employeeId).catch(() => {});
      try {
        const [battery, network] = await Promise.all([readBattery(), readNetworkType()]);
        if (cancelled) { flushing = false; return; }
        await pushTelemetry(punch.id, { geo, battery, network });
        lastPushedAt = Date.now();
      } catch {
        /* telemetry is best-effort */
      }
      const prev = lastRef.current;
      const moved = prev ? distanceMeters(prev, geo) : null;
      const precise = geo.accuracy == null || geo.accuracy === 0 || geo.accuracy <= 100;
      if (roleKey === "field_officer" && precise && (!prev || (moved != null && moved >= MIN_MOVE_METERS))) {
        // Kept on the phone first, so a stretch without signal is not lost; what could not be sent goes with the next one.
        keepRoutePoint(foKey, { ...geo, at: new Date(current.timestamp).toISOString() });
        lastRef.current = { lat: geo.lat, lng: geo.lng, at: Date.now() };
      }
      if (roleKey === "field_officer") await sendRoute(foKey, (p) => sendTrackPoints(employeeId, p)).catch(() => {});
      flushing = false;
    }

    // Points left from a duty that ended without network.
    if (roleKey !== "field_officer") void sendRoute(employeeId).catch(() => {});
    else void sendRoute(foKey, (p) => sendTrackPoints(employeeId, p)).catch(() => {});

    watchId = navigator.geolocation.watchPosition(
      (p) => {
        current = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null, timestamp: p.timestamp };
        noteRoute();
        void flush();
      },
      () => { /* permission denied or unavailable — stay silent */ },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );

    pushTimer = window.setInterval(() => void flush(), BEACON_INTERVAL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void flush();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      if (pushTimer) window.clearInterval(pushTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [candidateId, eligible, roleKey]);
}

/** Live punch screens refresh no faster than this. */
export const LIVE_PUNCH_POLL_MIN_MS = 30_000;

/**
 * Run `onChange` every `intervalMs` (never faster than 30 s) while the tab is
 * visible, plus once when it becomes visible again. self_attendance_punches is
 * no longer in the realtime publication (every on-duty beacon writes a row
 * about every 30 s — a high-volume per-row stream), so screens poll instead.
 * Returns the cleanup function, like the old subscription helper.
 */
export function subscribeLivePunches(onChange: () => void, intervalMs: number = REALTIME_THROTTLE_MS) {
  const every = Math.max(LIVE_PUNCH_POLL_MIN_MS, intervalMs);
  if (typeof window === "undefined") return () => {};
  const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
  const timer = window.setInterval(() => {
    if (visible()) onChange();
  }, every);
  const onVisible = () => {
    if (visible()) onChange();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.clearInterval(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
  };
}
