import { supabase } from "@/integrations/supabase/client";
import { haversineM, type TravelPoint } from "@/lib/travel-distance";

/**
 * A driver's route during a duty. Points are kept on the phone first and sent together, so a road
 * without network loses nothing. The database keeps only points inside the person's own duty.
 */
export const ROUTE_MIN_MOVE_M = 75;
export const ROUTE_MAX_KEPT = 3000;
export const ROUTE_BATCH = 300;

export type RoutePoint = { lat: number; lng: number; accuracy: number; at: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (driverId: string) => `radiant.driver-route.${driverId}`;

export function readRoute(driverId: string, store: Store = localStorage): RoutePoint[] {
  try {
    const v = JSON.parse(store.getItem(keyOf(driverId)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as RoutePoint[]) : [];
  } catch {
    return [];
  }
}

function writeRoute(driverId: string, points: RoutePoint[], store: Store) {
  try {
    if (points.length) store.setItem(keyOf(driverId), JSON.stringify(points.slice(-ROUTE_MAX_KEPT)));
    else store.removeItem(keyOf(driverId));
  } catch {
    /* storage full or blocked: the live position still goes */
  }
}

export function keepRoutePoint(driverId: string, point: RoutePoint, store: Store = localStorage) {
  writeRoute(driverId, [...readRoute(driverId, store), point], store);
}

/** Send what is kept, oldest first; what could not be sent stays for the next try. */
export async function sendRoute(
  driverId: string,
  send: (points: RoutePoint[]) => Promise<void> = sendToServer,
  store: Store = localStorage,
): Promise<void> {
  for (let i = 0; i < Math.ceil(ROUTE_MAX_KEPT / ROUTE_BATCH); i++) {
    const batch = readRoute(driverId, store).slice(0, ROUTE_BATCH);
    if (!batch.length) return;
    await send(batch);
    const sent = new Set(batch.map((p) => p.at));
    writeRoute(driverId, readRoute(driverId, store).filter((p) => !sent.has(p.at)), store);
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}
const sendToServer = async (points: RoutePoint[]) => {
  await rpc<number>("transport_track_add", { _points: points });
};

type Stop = { at: string | null; lat: number | null; lng: number | null; place: string | null; photo: string | null };
export type DriverDay = {
  start: Stop | null;
  end: Stop | null;
  last: { at: string; lat: number; lng: number } | null;
  cars: Array<{ number: string; name: string; to_place: string; status: string; from: string | null; to: string | null }>;
  points: Array<{ lat: number; lng: number; at: string }>;
};

/** `radar`: a guard or field officer, for the people who see them on the Radar map; else a driver, for their transport manager. */
export async function fetchDriverDay(driverId: string, date: string, radar = false): Promise<DriverDay> {
  const d = await rpc<{ duty: Record<string, string | number | null> | null; cars: DriverDay["cars"]; points: Array<[number, number, string]> }>(
    radar ? "duty_day_route" : "transport_driver_day",
    radar ? { _person: driverId, _date: date } : { _driver: driverId, _date: date },
  );
  const u = d.duty;
  const num = (v: unknown) => (v == null ? null : Number(v));
  const stop = (k: "in" | "out"): Stop | null =>
    u?.[`${k}_at`]
      ? { at: String(u[`${k}_at`]), lat: num(u[`${k}_lat`]), lng: num(u[`${k}_lng`]), place: (u[`${k}_place`] as string) || null, photo: (u[`${k}_photo`] as string) || null }
      : null;
  return {
    start: stop("in"),
    end: stop("out"),
    last: u?.last_at && u.last_lat != null && u.last_lng != null ? { at: String(u.last_at), lat: Number(u.last_lat), lng: Number(u.last_lng) } : null,
    cars: d.cars ?? [],
    points: (d.points ?? []).map(([lat, lng, at]) => ({ lat: Number(lat), lng: Number(lng), at })),
  };
}

/** Kilometres along the saved route; a gap (phone closed) is counted as a straight line, so it is "about". */
export function routeKm(points: Array<Pick<TravelPoint, "lat" | "lng">>): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += haversineM(points[i - 1], points[i]);
  return m / 1000;
}
