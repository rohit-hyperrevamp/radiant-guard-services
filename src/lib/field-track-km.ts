import { supabase } from "@/integrations/supabase/client";
import { haversineM } from "@/lib/travel-distance";

export type TrackDay = {
  candidate_id: string; track_date: string; km: number;
  first: { lat: number; lng: number }; last: { lat: number; lng: number };
};

/**
 * GPS kilometres per officer and day, added up by the database (`field_track_day_km`). Reading the points themselves
 * stopped at 1,000 rows — about one and a half officer-days — and lost everyone after that.
 */
export async function fetchTrackDays(from: string, to: string): Promise<TrackDay[]> {
  const out: TrackDay[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await supabase
      .rpc("field_track_day_km" as never, { _from: from, _to: to } as never)
      .order("track_date").order("candidate_id").range(at, at + 999);
    // The app can go live a little before the database helper: then the points are read page by page and added here.
    if (error?.code === "PGRST202") return trackDaysFromPoints(from, to);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Array<Record<string, string | number>>;
    for (const r of rows) out.push({
      candidate_id: String(r.candidate_id), track_date: String(r.track_date), km: Number(r.km),
      first: { lat: Number(r.first_lat), lng: Number(r.first_lng) }, last: { lat: Number(r.last_lat), lng: Number(r.last_lng) },
    });
    if (rows.length < 1000) return out;
  }
}

type TrackPoint = { candidate_id: string; track_date: string; lat: number; lng: number };

/** Points (sorted by day, officer, time) → one row per officer and day. */
export function sumTrackDays(points: TrackPoint[]): TrackDay[] {
  const days = new Map<string, TrackDay>();
  for (const p of points) {
    const at = { lat: Number(p.lat), lng: Number(p.lng) };
    const key = `${p.track_date}|${p.candidate_id}`;
    const day = days.get(key);
    if (!day) days.set(key, { candidate_id: p.candidate_id, track_date: p.track_date, km: 0, first: at, last: at });
    else { day.km += haversineM(day.last, at) / 1000; day.last = at; }
  }
  return [...days.values()];
}

async function trackDaysFromPoints(from: string, to: string): Promise<TrackDay[]> {
  const points: TrackPoint[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await supabase
      .from("field_track_points" as never)
      .select("candidate_id,track_date,lat,lng")
      .gte("track_date", from).lte("track_date", to)
      .order("track_date").order("candidate_id").order("recorded_at").order("id").range(at, at + 999);
    if (error) throw error;
    const rows = (data ?? []) as unknown as TrackPoint[];
    points.push(...rows);
    if (rows.length < 1000) return sumTrackDays(points);
  }
}
