// Field travel (fuel reimbursement) — RPC wrappers and the on-phone point queue.
// Officers act only through fo_travel_* RPCs (own rows); the day's claim lands
// in Transport → Fuel & Expenses as a Submitted 'field_travel' expense that the
// transport team approves or rejects. Distance maths live in travel-distance.ts.
import { supabase } from "@/integrations/supabase/client";
import type { TravelPoint, TravelVehicleType } from "@/lib/travel-distance";

const rpc = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, (args ?? {}) as never);
  if (error) throw new Error(error.message);
  return data as T;
};

export const FIELD_TRAVEL_EXPENSE_TYPE = "field_travel";

export type TravelTrip = {
  id: string;
  candidate_id: string;
  travel_date: string;
  vehicle_type: TravelVehicleType;
  kind: "tracked" | "manual";
  status: "active" | "ended";
  started_at: string;
  ended_at: string | null;
  tracked_km: number | string;
  manual_km: number | string;
  point_count: number;
  proof_path: string;
  note: string;
  claim_id: string | null;
};

export type TravelBreakdown = {
  vehicle_type: TravelVehicleType;
  km: number;
  rate: number | null;
  amount: number | null;
};

export type TravelClaim = {
  id: string;
  candidate_id: string;
  travel_date: string;
  total_km: number | string;
  tracked_km: number | string;
  manual_km: number | string;
  trip_count: number;
  point_count: number;
  breakdown: TravelBreakdown[];
  amount: number | string | null;
  expense_id: string | null;
  source: string;
  submitted_at: string;
  status?: "submitted" | "approved" | "rejected" | "reimbursed" | null;
  reject_reason?: string | null;
  reimbursed_on?: string | null;
};

export type TravelDay = {
  date: string;
  active: TravelTrip | null;
  trips: TravelTrip[];
  claim: TravelClaim | null;
  rates: Partial<Record<TravelVehicleType, number | null>>;
};

export const tripKm = (t: Pick<TravelTrip, "kind" | "tracked_km" | "manual_km">) =>
  Number(t.kind === "manual" ? t.manual_km : t.tracked_km) || 0;

export const fetchMyTravelDay = (date?: string) =>
  rpc<TravelDay>("fo_travel_my_day", { _date: date ?? null });
export const startTravel = (vehicleType: TravelVehicleType) =>
  rpc<string>("fo_travel_start", { _vehicle_type: vehicleType });

type WirePoint = { t: string; lat: number; lng: number; acc: number | null };
const toWire = (p: TravelPoint): WirePoint => ({
  t: new Date(p.at).toISOString(),
  lat: Number(p.lat.toFixed(7)),
  lng: Number(p.lng.toFixed(7)),
  acc: p.accuracy == null ? null : Number(p.accuracy.toFixed(2)),
});

export type TripProgress = { status: "active" | "ended" | "locked"; km: number; points: number };
export const addTravelPoints = (trip: string, points: TravelPoint[]) =>
  rpc<TripProgress>("fo_travel_add_points", { _trip: trip, _points: points.map(toWire) });
export const stopTravel = (trip: string, points: TravelPoint[]) =>
  rpc<TripProgress>("fo_travel_stop", { _trip: trip, _points: points.map(toWire) });
export const addManualTravel = (e: {
  km: number;
  vehicle_type: TravelVehicleType;
  proof_path?: string;
  note?: string;
}) => rpc<string>("fo_travel_add_manual", { _e: e });
export const removeManualTravel = (trip: string) =>
  rpc<void>("fo_travel_remove_manual", { _trip: trip });
export const submitTravelDay = (date?: string) =>
  rpc<string>("fo_travel_submit_day", { _date: date ?? null });

/** Stored points of trips (own trips for officers; any for reviewers — RLS decides). */
export async function fetchTripPoints(
  tripIds: string[],
): Promise<Array<TravelPoint & { trip_id: string }>> {
  if (!tripIds.length) return [];
  const out: Array<TravelPoint & { trip_id: string }> = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("fo_travel_points" as never)
      .select("trip_id,lat,lng,accuracy,recorded_at")
      .in("trip_id", tripIds)
      .order("recorded_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Array<{
      trip_id: string;
      lat: number | string;
      lng: number | string;
      accuracy: number | string | null;
      recorded_at: string;
    }>;
    for (const r of rows) {
      out.push({
        trip_id: r.trip_id,
        lat: Number(r.lat),
        lng: Number(r.lng),
        accuracy: r.accuracy == null ? null : Number(r.accuracy),
        at: Date.parse(r.recorded_at),
      });
    }
    if (rows.length < PAGE) break;
  }
  return out;
}

// Transport team -------------------------------------------------------------------------------

export type TravelRate = {
  vehicle_type: TravelVehicleType;
  rate_per_km: number | string | null;
  updated_at: string;
};
export async function fetchTravelRates(): Promise<TravelRate[]> {
  const { data, error } = await supabase
    .from("fo_travel_rates" as never)
    .select("vehicle_type,rate_per_km,updated_at");
  if (error) throw error;
  return (data ?? []) as unknown as TravelRate[];
}
export const setTravelRate = (vehicleType: TravelVehicleType, rate: number | null) =>
  rpc<void>("fo_travel_set_rate", { _vehicle_type: vehicleType, _rate: rate });
export const repriceTravelClaim = (expenseId: string) =>
  rpc<{ amount: number | null }>("fo_travel_reprice_claim", { _expense: expenseId });

/** Claims behind the given expense rows (reviewers). Missing table/migration → empty, never breaks the page. */
export async function fetchClaimsForExpenses(
  expenseIds: string[],
): Promise<Map<string, TravelClaim>> {
  const map = new Map<string, TravelClaim>();
  for (let i = 0; i < expenseIds.length; i += 200) {
    const { data, error } = await supabase
      .from("fo_travel_claims" as never)
      .select("*")
      .in("expense_id", expenseIds.slice(i, i + 200));
    if (error) return map;
    for (const c of (data ?? []) as unknown as TravelClaim[])
      if (c.expense_id) map.set(c.expense_id, c);
  }
  return map;
}

export async function fetchTripsForClaim(
  claim: Pick<TravelClaim, "candidate_id" | "travel_date">,
): Promise<TravelTrip[]> {
  const { data, error } = await supabase
    .from("fo_travel_trips" as never)
    .select("*")
    .eq("candidate_id", claim.candidate_id)
    .eq("travel_date", claim.travel_date)
    .order("started_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as TravelTrip[];
}

// On-phone queue: points wait in localStorage until the server has them, so a
// closed app or a dead network loses nothing.

const QKEY = (trip: string) => `radiant.travel.queue.${trip}`;

export function readQueue(trip: string): TravelPoint[] {
  try {
    const raw = localStorage.getItem(QKEY(trip));
    const arr = raw ? (JSON.parse(raw) as TravelPoint[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
export function writeQueue(trip: string, points: TravelPoint[]) {
  try {
    if (points.length) localStorage.setItem(QKEY(trip), JSON.stringify(points.slice(-2000)));
    else localStorage.removeItem(QKEY(trip));
  } catch {
    /* storage full / private mode — points stay in memory */
  }
}

/** The day's trips as shared by the Travel card and the recorder. */
export const MY_TRAVEL_DAY_KEY = ["field-travel", "my-day"] as const;

/** The server takes at most 500 points a call. */
const POINTS_PER_CALL = 400;

/** Sends every waiting point of a trip, in parts; what could not be sent stays queued. Returns the trip's status. */
export async function flushTravelQueue(trip: string): Promise<string | null> {
  let status: string | null = null;
  const waiting = readQueue(trip);
  for (let i = 0; i < waiting.length; i += POINTS_PER_CALL) {
    const part = waiting.slice(i, i + POINTS_PER_CALL);
    const res = await addTravelPoints(trip, part);
    status = res.status;
    const sent = new Set(part.map((p) => p.at));
    writeQueue(
      trip,
      readQueue(trip).filter((p) => !sent.has(p.at)),
    );
  }
  return status;
}

/** Before end duty: ending duty closes the trip at the last point the server has, so send the waiting ones first. */
export async function flushAllTravelQueues(): Promise<void> {
  try {
    const trips = Object.keys(localStorage)
      .filter((k) => k.startsWith(QKEY("")))
      .map((k) => k.slice(QKEY("").length));
    await Promise.race([
      Promise.all(trips.map((trip) => flushTravelQueue(trip))),
      new Promise((resolve) => setTimeout(resolve, 8_000)),
    ]);
  } catch {
    /* never blocks ending duty */
  }
}

export type TravelNews = { trip: string; note: string | null; point?: TravelPoint };
const TRAVEL_EVENT = "radiant:travel";
let latestNews: TravelNews | null = null;

/** Recorder → Travel card: a new point, or why nothing is being recorded. */
export function announceTravel(news: TravelNews) {
  latestNews = news;
  window.dispatchEvent(new CustomEvent<TravelNews>(TRAVEL_EVENT, { detail: news }));
}
export function listenToTravel(trip: string, onNews: (news: TravelNews) => void): () => void {
  const handler = (e: Event) => {
    const news = (e as CustomEvent<TravelNews>).detail;
    if (news.trip === trip) onNews(news);
  };
  if (latestNews?.trip === trip) onNews({ trip, note: latestNews.note });
  window.addEventListener(TRAVEL_EVENT, handler);
  return () => window.removeEventListener(TRAVEL_EVENT, handler);
}
