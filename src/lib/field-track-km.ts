import { supabase } from "@/integrations/supabase/client";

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
    if (error) throw error;
    const rows = (data ?? []) as unknown as Array<Record<string, string | number>>;
    for (const r of rows) out.push({
      candidate_id: String(r.candidate_id), track_date: String(r.track_date), km: Number(r.km),
      first: { lat: Number(r.first_lat), lng: Number(r.first_lng) }, last: { lat: Number(r.last_lat), lng: Number(r.last_lng) },
    });
    if (rows.length < 1000) return out;
  }
}
