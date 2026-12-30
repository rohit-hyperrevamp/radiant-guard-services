-- Owner 31-Dec: a field officer's day in one look (start, visits, km, end) for the officer and the managers.
-- km = trips recorded for travel money; without a trip, the recorded duty route (points better than 50 m, steps of 30 m or more).
CREATE OR REPLACE FUNCTION public.officer_day_km(_candidate uuid, _date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _trips numeric; _route double precision := 0; r record; _la float8; _ln float8; _step float8;
BEGIN
  IF auth.uid() IS NULL OR NOT (_candidate IN (SELECT public.current_user_candidate_ids()) OR public.staff_attendance_can_view(_candidate) OR public.current_user_reviews_duty_proofs()) THEN
    RAISE EXCEPTION 'You cannot view this person''s day.' USING ERRCODE = '42501';
  END IF;
  SELECT sum(t.tracked_km + t.manual_km) INTO _trips FROM public.fo_travel_trips t WHERE t.candidate_id = _candidate AND t.travel_date = _date;
  IF coalesce(_trips, 0) > 0 THEN RETURN jsonb_build_object('km', round(_trips, 1), 'source', 'trips'); END IF;
  FOR r IN SELECT f.lat::float8 AS lat, f.lng::float8 AS lng FROM public.field_track_points f
            WHERE f.candidate_id = _candidate AND f.track_date = _date AND coalesce(f.accuracy, 0) <= 50 ORDER BY f.recorded_at LIMIT 10000 LOOP
    IF _la IS NULL THEN _la := r.lat; _ln := r.lng; CONTINUE; END IF;
    _step := public.geo_distance_m(_la, _ln, r.lat, r.lng);
    IF _step >= 30 THEN _route := _route + _step; _la := r.lat; _ln := r.lng; END IF;
  END LOOP;
  RETURN jsonb_build_object('km', round((_route / 1000)::numeric, 1), 'source', 'route');
END $$;
REVOKE ALL ON FUNCTION public.officer_day_km(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.officer_day_km(uuid, date) TO authenticated;
NOTIFY pgrst, 'reload schema';
