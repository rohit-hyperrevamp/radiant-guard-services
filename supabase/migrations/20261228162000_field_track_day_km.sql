-- Radar pages (day team list, field expenses, leaderboards) added up GPS points in the browser, but one request returns
-- at most 1,000 points — about one and a half officer-days — so kilometres of later officers and days were missing.
-- The database now adds each officer's day up: the same straight-line sum, point to point in time order.
-- Runs with the reader's own rights (SECURITY INVOKER), so everyone still sees only the tracks they could read before.
CREATE INDEX IF NOT EXISTS idx_field_track_date_candidate ON public.field_track_points (track_date, candidate_id, recorded_at);

CREATE OR REPLACE FUNCTION public.field_track_day_km(_from date, _to date)
RETURNS TABLE (candidate_id uuid, track_date date, km numeric, first_lat numeric, first_lng numeric, last_lat numeric, last_lng numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  WITH p AS (
    SELECT t.candidate_id, t.track_date, t.lat, t.lng, t.recorded_at, t.id,
           lag(t.lat) OVER w AS plat, lag(t.lng) OVER w AS plng
      FROM public.field_track_points t
     WHERE t.track_date BETWEEN _from AND _to
    WINDOW w AS (PARTITION BY t.candidate_id, t.track_date ORDER BY t.recorded_at, t.id))
  SELECT p.candidate_id, p.track_date,
         coalesce(sum(CASE WHEN p.plat IS NULL THEN 0 ELSE
           2 * 6371.0 * asin(least(1, sqrt(power(sin(radians((p.lat - p.plat)::float8) / 2), 2)
             + cos(radians(p.plat::float8)) * cos(radians(p.lat::float8)) * power(sin(radians((p.lng - p.plng)::float8) / 2), 2)))) END), 0)::numeric,
         (array_agg(p.lat ORDER BY p.recorded_at, p.id))[1], (array_agg(p.lng ORDER BY p.recorded_at, p.id))[1],
         (array_agg(p.lat ORDER BY p.recorded_at DESC, p.id DESC))[1], (array_agg(p.lng ORDER BY p.recorded_at DESC, p.id DESC))[1]
    FROM p GROUP BY p.candidate_id, p.track_date;
$$;
REVOKE EXECUTE ON FUNCTION public.field_track_day_km(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.field_track_day_km(date, date) TO authenticated;
