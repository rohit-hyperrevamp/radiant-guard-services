import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { requestLocationPermission } from "@/lib/location-permission";
import { shouldRecordPoint, type TravelPoint } from "@/lib/travel-distance";
import {
  MY_TRAVEL_DAY_KEY,
  announceTravel,
  fetchMyTravelDay,
  flushTravelQueue,
  readQueue,
  writeQueue,
} from "@/lib/field-travel";

/** Send queued points at least this often, or as soon as this many are waiting. */
const FLUSH_EVERY_MS = 60_000;
const FLUSH_AT_POINTS = 10;

/**
 * Records the running trip on every page while the app is open (mounted once in
 * admin.tsx for field officers). The Travel card only shows it — leaving Home for
 * My visits or Attendance must not stop the route. Only phones and tablets record: an
 * office computer signed in as the same officer would mix its own position into the trip.
 */
export function TravelRecorder() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const mobileApp = useMobileApp();
  const dayQ = useQuery({
    queryKey: MY_TRAVEL_DAY_KEY,
    enabled: session,
    queryFn: () => fetchMyTravelDay(),
    refetchInterval: 120_000,
  });
  const activeId = dayQ.data?.active?.id ?? null;
  const lastFlushRef = useRef(0);
  const flushingRef = useRef(false);

  const flush = useCallback(
    async (trip: string, force = false) => {
      if (flushingRef.current) return;
      const waiting = readQueue(trip).length;
      if (
        !waiting ||
        (!force &&
          waiting < FLUSH_AT_POINTS &&
          Date.now() - lastFlushRef.current < FLUSH_EVERY_MS)
      )
        return;
      flushingRef.current = true;
      try {
        const status = await flushTravelQueue(trip);
        lastFlushRef.current = Date.now();
        // The card reads the sent points again the next time it opens.
        void qc.invalidateQueries({ queryKey: ["field-travel", "points"], refetchType: "none" });
        // Closed on the server (end duty / day reviewed): stop recording here too.
        if (status && status !== "active")
          void qc.invalidateQueries({ queryKey: MY_TRAVEL_DAY_KEY });
      } catch {
        /* offline — the queue keeps the points for the next try */
      } finally {
        flushingRef.current = false;
      }
    },
    [qc],
  );

  useEffect(() => {
    if (!activeId) return;
    const trip = activeId;
    lastFlushRef.current = Date.now();
    if (!mobileApp && !window.matchMedia("(pointer: coarse)").matches) {
      announceTravel({ trip, note: "The route is recorded by your phone — keep Radiant open there." });
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      announceTravel({ trip, note: "Location is not available on this device — add the km by hand." });
      return;
    }
    let last: TravelPoint | null = readQueue(trip).at(-1) ?? null;
    let watchId: number | null = null;
    let cancelled = false;
    void requestLocationPermission().then((state) => {
      if (cancelled) return;
      if (state === "denied")
        announceTravel({
          trip,
          note: "Location is off for Radiant. Turn it on to record the route.",
        });
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const p: TravelPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? null,
            at: pos.timestamp || Date.now(),
          };
          if (!shouldRecordPoint(last, p)) {
            announceTravel({ trip, note: null });
            return;
          }
          last = p;
          writeQueue(trip, [...readQueue(trip), p]);
          announceTravel({ trip, note: null, point: p });
          void flush(trip);
        },
        (err) =>
          announceTravel({
            trip,
            note:
              err.code === err.PERMISSION_DENIED
                ? "Location is off for Radiant. Turn it on to record the route."
                : "Waiting for GPS…",
          }),
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
      );
    });
    const timer = window.setInterval(() => void flush(trip), FLUSH_EVERY_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush(trip, true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [activeId, flush, mobileApp]);

  return null;
}
