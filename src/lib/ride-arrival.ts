import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { placeMargin } from "@/lib/attendance-position";
import { haversineM } from "@/lib/travel-distance";

/**
 * Tells the driver he has reached (owner 2-Jan-2027). It only reminds: every ride step works from anywhere.
 * A ride to a client site is measured to the site; a ride with only a written place is "reached" when the car stands after driving.
 */
export type RidePlace = { name: string | null; lat: number | null; lng: number | null; radius_m: number; start_lat: number | null; start_lng: number | null };
export type RidePos = { lat: number; lng: number; accuracy: number; at: number };
export type Arrival = { near: boolean; metres: number | null };

/** After this much driving, standing this long within this distance counts as "reached". */
export const DROVE_M = 700;
export const STOOD_MS = 4 * 60_000;
export const STOOD_M = 90;

/** Keeps where the car stands and since when. */
export type Standing = { lat: number; lng: number; since: number; drove: number };
export function standing(prev: Standing | null, p: RidePos): Standing {
  if (!prev) return { lat: p.lat, lng: p.lng, since: p.at, drove: 0 };
  const m = haversineM(prev, p);
  return m <= STOOD_M ? prev : { lat: p.lat, lng: p.lng, since: p.at, drove: prev.drove + m };
}

export function arrival(target: { lat: number | null; lng: number | null; radius_m: number } | null, pos: RidePos | null, stand: Standing | null): Arrival {
  if (!pos) return { near: false, metres: null };
  if (target?.lat != null && target.lng != null) {
    const metres = haversineM(pos, { lat: Number(target.lat), lng: Number(target.lng) });
    return { near: metres <= target.radius_m + placeMargin(pos.accuracy), metres };
  }
  return { near: !!stand && stand.drove >= DROVE_M && pos.at - stand.since >= STOOD_MS, metres: null };
}

/** `stage` "go" = to the destination, "back" = to where the ride began; null = nothing to tell now. */
export function useRideArrival(trip: string | null, stage: "go" | "back" | null): Arrival & { place: RidePlace | null } {
  const on = !!trip && !!stage;
  const placeQ = useQuery({
    queryKey: ["my-ride-place", trip],
    enabled: on,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("transport_my_ride_place" as never, { _trip: trip } as never);
      if (error) throw error;
      return (data as unknown as RidePlace | null) ?? null;
    },
  });
  const [pos, setPos] = useState<RidePos | null>(null);
  const [now, setNow] = useState(0);
  const stand = useRef<Standing | null>(null);
  useEffect(() => {
    setPos(null);
    stand.current = null;
    if (!on || typeof navigator === "undefined" || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const next = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? 0, at: Date.now() };
        if (next.accuracy > 200) return;
        stand.current = standing(stand.current, next);
        setPos(next);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    // A phone that stands still sends no new reading: the clock goes on by itself.
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => { navigator.geolocation.clearWatch(id); window.clearInterval(timer); };
  }, [on, trip, stage]);
  const place = placeQ.data ?? null;
  const target = place && (stage === "back" ? { lat: place.start_lat, lng: place.start_lng, radius_m: place.radius_m } : place);
  return { ...arrival(target, pos && now > pos.at ? { ...pos, at: now } : pos, stand.current), place };
}
