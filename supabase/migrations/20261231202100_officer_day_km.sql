-- Owner 31-Dec: a field officer's day in one look (start, visits, km, end) for the officer and the managers.
-- km = the recorded duty route (start, visits, end and points better than 50 m, steps of 30 m or more), or the road km the Visits page saved for the
-- same day when that is more; only without any route the trips recorded for travel money. One number on every screen.
CREATE OR REPLACE FUNCTION public.officer_day_km(_candidate uuid, _date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _trips numeric; _saved double precision; _route double precision := 0; r record; _la float8; _ln float8; _step float8;
BEGIN
  IF auth.uid() IS NULL OR NOT (_candidate IN (SELECT public.current_user_candidate_ids()) OR public.staff_attendance_can_view(_candidate) OR public.current_user_reviews_duty_proofs()) THEN
    RAISE EXCEPTION 'You cannot view this person''s day.' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT q.lat, q.lng FROM (
      SELECT f.recorded_at AS at, f.lat::float8 AS lat, f.lng::float8 AS lng FROM public.field_track_points f
       WHERE f.candidate_id = _candidate AND f.track_date = _date AND coalesce(f.accuracy, 0) <= 50
      UNION ALL SELECT p.check_in_at, p.check_in_lat::float8, p.check_in_lng::float8 FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = _date
      UNION ALL SELECT p.check_out_at, p.check_out_lat::float8, p.check_out_lng::float8 FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = _date
      UNION ALL SELECT v.check_in_at, v.check_in_lat::float8, v.check_in_lng::float8 FROM public.field_visits v
       WHERE v.candidate_id = _candidate AND (v.check_in_at AT TIME ZONE 'Asia/Kolkata')::date = _date
    ) q WHERE q.at IS NOT NULL AND q.lat IS NOT NULL AND q.lng IS NOT NULL ORDER BY q.at LIMIT 10000
  LOOP
    IF _la IS NULL THEN _la := r.lat; _ln := r.lng; CONTINUE; END IF;
    _step := public.geo_distance_m(_la, _ln, r.lat, r.lng);
    IF _step >= 30 THEN _route := _route + _step; _la := r.lat; _ln := r.lng; END IF;
  END LOOP;
  SELECT max(p.distance_km) * 1000 INTO _saved FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = _date;
  _route := greatest(_route, coalesce(_saved, 0));
  IF _route < 50 THEN
    SELECT sum(t.tracked_km + t.manual_km) INTO _trips FROM public.fo_travel_trips t WHERE t.candidate_id = _candidate AND t.travel_date = _date;
    IF coalesce(_trips, 0) > 0 THEN RETURN jsonb_build_object('km', round(_trips, 1), 'source', 'trips'); END IF;
  END IF;
  RETURN jsonb_build_object('km', round((_route / 1000)::numeric, 1), 'source', 'route');
END $$;
REVOKE ALL ON FUNCTION public.officer_day_km(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.officer_day_km(uuid, date) TO authenticated;
NOTIFY pgrst, 'reload schema';
