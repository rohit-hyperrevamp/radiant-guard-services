-- Live location during the whole duty, also with the phone locked or another app open (owner 31-Dec-2026):
-- drivers, security guards and field officers. The phone app sends points with a key that is valid for one
-- open duty only; ending the duty ends the key. Nothing is recorded before Start duty or after End duty.

CREATE TABLE IF NOT EXISTS public.duty_track_sessions (
  punch_id uuid PRIMARY KEY REFERENCES public.self_attendance_punches(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('driver', 'field_officer', 'guard')),
  key_hash bytea NOT NULL UNIQUE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz
);
ALTER TABLE public.duty_track_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.duty_track_sessions FROM anon, authenticated;
COMMENT ON TABLE public.driver_track_points IS 'Route during a duty for drivers and guards (driver_id = the person). Field officers use field_track_points.';

-- Who is followed: drivers always; field officers and guards by the "Show on Radar" switch of Attendance Location Rules.
CREATE OR REPLACE FUNCTION public.duty_track_kind(_cid uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE WHEN k.rk = 'driver' THEN 'driver'
              WHEN coalesce(o.radar_track, p.radar_track, true) IS NOT TRUE THEN NULL
              WHEN k.rk = 'field_officer' THEN 'field_officer'
              WHEN k.rk IN ('guard', 'security_guard') AND NOT coalesce(c.non_billable, false) THEN 'guard' END
    FROM candidates c CROSS JOIN LATERAL (SELECT public.attendance_rule_key(c.id) rk) k
    LEFT JOIN attendance_location_overrides o ON o.candidate_id = c.id
    LEFT JOIN attendance_location_policies p ON p.role_key = k.rk
   WHERE c.id = _cid AND c.is_enabled AND c.status IN ('active', 'approved');
$function$;

-- How often the phone looks and sends (seconds), and how far a person moves before a new route point (metres).
CREATE OR REPLACE FUNCTION public.duty_track_pace(_kind text)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $function$
  SELECT CASE WHEN _kind = 'guard' THEN jsonb_build_object('fix', 60, 'send', 180, 'move', 50)
              WHEN _kind = 'driver' THEN jsonb_build_object('fix', 10, 'send', 30, 'move', 50)
              ELSE jsonb_build_object('fix', 15, 'send', 45, 'move', 30) END;
$function$;

-- The app asks for this when duty starts (and again whenever it opens during a duty).
CREATE OR REPLACE FUNCTION public.duty_track_start()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$
DECLARE me uuid := public.current_user_candidate_id(); p record; k text; secret text;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  k := public.duty_track_kind(me);
  IF k IS NULL THEN RETURN NULL; END IF;
  SELECT id, check_in_at INTO p FROM self_attendance_punches
   WHERE candidate_id = me AND check_in_at > now() - interval '16 hours' AND check_out_at IS NULL ORDER BY check_in_at DESC LIMIT 1;
  IF p.id IS NULL THEN RETURN NULL; END IF;
  secret := encode(gen_random_bytes(32), 'hex');
  INSERT INTO duty_track_sessions (punch_id, candidate_id, kind, key_hash) VALUES (p.id, me, k, sha256(secret::bytea))
  ON CONFLICT (punch_id) DO UPDATE SET key_hash = excluded.key_hash, kind = excluded.kind, started_at = now();
  RETURN public.duty_track_pace(k) || jsonb_build_object('key', secret, 'duty', p.id, 'kind', k, 'until', extract(epoch FROM p.check_in_at + interval '16 hours')::bigint);
END $function$;

-- An accepted ride whose driver has moved 300 m or more is in transit, without pressing anything.
CREATE OR REPLACE FUNCTION public._driver_ride_moving(_driver uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE trip record; u uuid; me_user uuid := public.get_user_id_by_candidate(_driver);
BEGIN
  IF EXISTS (SELECT 1 FROM driver_trips t WHERE t.driver_id = _driver AND t.status = 'started') THEN RETURN; END IF;
  SELECT t.*, v.vehicle_number, c.full_name INTO trip FROM driver_trips t JOIN candidates c ON c.id = t.driver_id LEFT JOIN vehicles v ON v.id = t.vehicle_id
   CROSS JOIN LATERAL (SELECT greatest(t.accepted_at, ((t.trip_date + coalesce(t.start_time, time '00:00')) AT TIME ZONE 'Asia/Kolkata') - interval '30 minutes') since) s
   CROSS JOIN LATERAL (SELECT k.lat, k.lng FROM driver_track_points k WHERE k.driver_id = _driver AND k.duty_date >= t.trip_date - 1 AND k.recorded_at >= s.since ORDER BY k.recorded_at LIMIT 1) a
   WHERE t.driver_id = _driver AND t.status = 'accepted' AND t.trip_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND s.since <= now()
     AND EXISTS (SELECT 1 FROM driver_track_points k WHERE k.driver_id = _driver AND k.duty_date >= t.trip_date - 1 AND k.recorded_at >= s.since
                  AND 111320 * sqrt(power(k.lat - a.lat, 2) + power((k.lng - a.lng) * cos(radians(a.lat)), 2)) >= 300)
   ORDER BY t.start_time NULLS LAST, t.created_at LIMIT 1;
  IF trip.id IS NULL THEN RETURN; END IF;
  PERFORM set_config('app.transport_self_service', 'on', true);
  UPDATE driver_trips SET status = 'started', started_at = now() WHERE id = trip.id AND status = 'accepted';
  PERFORM set_config('app.transport_self_service', 'off', true);
  FOR u IN SELECT DISTINCT x FROM (SELECT trip.created_by x UNION SELECT public.transport_manager_user_ids(_driver)) s WHERE x IS NOT NULL AND x IS DISTINCT FROM me_user LOOP
    PERFORM public.transport_notify(u, 'vehicles_trip_started', 'Driver is in transit',
      concat_ws(' · ', coalesce(trip.full_name, 'Driver'), nullif(trip.to_location, ''), trip.vehicle_number), '/admin/vehicles/drivers', 'driver_trip', trip.id::text);
  END LOOP;
EXCEPTION WHEN others THEN NULL; -- the route itself must always be saved
END $function$;

-- Usable points inside the duty: a sharp position (100 m or better) with a time between start and end.
CREATE OR REPLACE FUNCTION public._duty_points(_points jsonb, _from timestamptz, _to timestamptz)
 RETURNS TABLE(lat numeric, lng numeric, accuracy numeric, at timestamptz) LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT DISTINCT ON (x.at) round(x.lat, 6), round(x.lng, 6), round(x.accuracy, 1), x.at
    FROM jsonb_to_recordset(CASE WHEN jsonb_typeof(_points) = 'array' THEN _points ELSE '[]'::jsonb END) x(lat numeric, lng numeric, accuracy numeric, at timestamptz)
   WHERE x.at BETWEEN _from - interval '1 minute' AND _to AND abs(x.lat) <= 90 AND abs(x.lng) <= 180 AND coalesce(x.accuracy, 999) <= 100 ORDER BY x.at;
$function$;

-- Called only by our own server (service key) with the phone's duty key.
CREATE OR REPLACE FUNCTION public.duty_track_push(_key text, _points jsonb, _last jsonb DEFAULT NULL, _battery int DEFAULT NULL, _charging boolean DEFAULT NULL, _network text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE s record; n int := 0; l record; upto timestamptz;
BEGIN
  SELECT d.*, p.punch_date, p.check_in_at, p.check_out_at, p.last_seen_at INTO s FROM duty_track_sessions d JOIN self_attendance_punches p ON p.id = d.punch_id
   WHERE d.key_hash = sha256(_key::bytea);
  IF s.punch_id IS NULL THEN RETURN jsonb_build_object('stop', true); END IF;
  IF jsonb_typeof(coalesce(_points, '[]')) <> 'array' OR jsonb_array_length(coalesce(_points, '[]')) > 500 THEN RAISE EXCEPTION 'Send at most 500 points.'; END IF;
  upto := least(coalesce(s.check_out_at, now() + interval '1 minute'), s.check_in_at + interval '16 hours');
  IF s.kind = 'field_officer' THEN
    INSERT INTO field_track_points (candidate_id, track_date, lat, lng, accuracy, recorded_at)
    SELECT s.candidate_id, s.punch_date, x.lat, x.lng, x.accuracy, x.at FROM public._duty_points(_points, s.check_in_at, upto) x
     WHERE NOT EXISTS (SELECT 1 FROM field_track_points f WHERE f.candidate_id = s.candidate_id AND f.track_date = s.punch_date AND f.recorded_at = x.at);
  ELSE
    INSERT INTO driver_track_points (driver_id, duty_date, recorded_at, lat, lng, accuracy)
    SELECT s.candidate_id, s.punch_date, x.at, x.lat, x.lng, x.accuracy FROM public._duty_points(_points, s.check_in_at, upto) x ON CONFLICT DO NOTHING;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF s.check_out_at IS NULL THEN
    SELECT * INTO l FROM public._duty_points(coalesce(_points, '[]') || coalesce(_last, '[]'), s.check_in_at, upto) ORDER BY at DESC LIMIT 1;
    IF l.at IS NOT NULL THEN
      UPDATE self_attendance_punches SET last_lat = l.lat, last_lng = l.lng, last_accuracy = l.accuracy, last_seen_at = l.at,
             battery_pct = coalesce(least(greatest(_battery, 0), 100), battery_pct), battery_charging = coalesce(_charging, battery_charging), network_type = coalesce(left(_network, 20), network_type)
       WHERE id = s.punch_id AND check_out_at IS NULL AND (last_seen_at IS NULL OR last_seen_at < l.at);
    END IF;
    UPDATE duty_track_sessions SET last_sent_at = now() WHERE punch_id = s.punch_id;
    IF s.kind = 'driver' AND n > 0 THEN PERFORM public._driver_ride_moving(s.candidate_id); END IF;
  END IF;
  RETURN public.duty_track_pace(s.kind) || jsonb_build_object('saved', n, 'stop', s.check_out_at IS NOT NULL OR now() > s.check_in_at + interval '16 hours' OR public.duty_track_kind(s.candidate_id) IS NULL);
END $function$;

-- One guard's or field officer's day for the people who already see them on the Radar map.
CREATE OR REPLACE FUNCTION public.duty_day_route(_person uuid, _date date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE dt date := coalesce(_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
BEGIN
  IF auth.uid() IS NULL OR public.attendance_rule_key(_person) = 'driver'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.work_map_people('radar', dt)->'rows') r WHERE r->>'id' = _person::text) THEN
    RAISE EXCEPTION 'You cannot see this person''s location.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'duty', (SELECT jsonb_build_object('in_at', p.check_in_at, 'in_lat', p.check_in_lat, 'in_lng', p.check_in_lng, 'in_place', p.check_in_place, 'in_photo', p.check_in_photo_path,
        'out_at', p.check_out_at, 'out_lat', p.check_out_lat, 'out_lng', p.check_out_lng, 'out_place', p.check_out_place, 'out_photo', p.check_out_photo_path,
        'last_at', p.last_seen_at, 'last_lat', p.last_lat, 'last_lng', p.last_lng)
      FROM self_attendance_punches p WHERE p.candidate_id = _person AND p.punch_date = dt AND p.check_in_at IS NOT NULL),
    'cars', '[]'::jsonb,
    'points', (SELECT coalesce(jsonb_agg(jsonb_build_array(t.lat, t.lng, t.recorded_at) ORDER BY t.recorded_at), '[]'::jsonb)
      FROM (SELECT z.* FROM (SELECT lat, lng, recorded_at FROM driver_track_points WHERE driver_id = _person AND duty_date = dt
              UNION ALL SELECT lat, lng, recorded_at FROM field_track_points WHERE candidate_id = _person AND track_date = dt) z ORDER BY z.recorded_at DESC LIMIT 5000) t));
END $function$;

CREATE OR REPLACE FUNCTION public.transport_track_add(_points jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); n int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.transport_is_driver(me) THEN RAISE EXCEPTION 'Only drivers send a route.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(_points) IS DISTINCT FROM 'array' OR jsonb_array_length(_points) > 500 THEN RAISE EXCEPTION 'Send at most 500 points.'; END IF;
  INSERT INTO driver_track_points (driver_id, duty_date, recorded_at, lat, lng, accuracy)
  SELECT me, p.punch_date, x.at, round(x.lat, 6), round(x.lng, 6), round(x.accuracy, 1)
    FROM jsonb_to_recordset(_points) x(lat numeric, lng numeric, accuracy numeric, at timestamptz)
    JOIN self_attendance_punches p ON p.candidate_id = me AND p.check_in_at > now() - interval '3 days'
     AND x.at BETWEEN p.check_in_at - interval '1 minute' AND coalesce(p.check_out_at, now() + interval '1 minute')
   WHERE abs(x.lat) <= 90 AND abs(x.lng) <= 180 AND coalesce(x.accuracy, 999) <= 100
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public._driver_ride_moving(me);
  RETURN n;
END $function$

;

-- Guards: the live position, not only where they started duty.
CREATE OR REPLACE FUNCTION public.work_map_people(_mode text DEFAULT 'radar'::text, _date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH me AS MATERIALIZED (
 SELECT (select auth.uid()) uid,(select current_user_candidate_id()) cid,(select is_admin_user()) admin,
 (select current_user_module_access('field_sense','view')) radar,
 (select current_user_module_access('vehicles','view')) vehicles,
 (select current_user_explicit_permission('dashboard','w_driver_team','view')) driver_widget,
 (select current_user_explicit_permission('attendance','all_units','view')) all_units,
 (select current_user_unit_ids()) units,(select guard_absence_access_allowed()) active
), roster AS MATERIALIZED (
 SELECT c.id,c.full_name,c.employee_code,c.role_key,c.unit_id,
 CASE WHEN _mode='transport' THEN 'driver' WHEN c.role_key='field_officer' THEN 'field_officer' WHEN c.role_key IN ('guard','security_guard') OR nullif(trim(c.role_key),'') IS NULL THEN 'guard' ELSE 'staff' END kind
 FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id CROSS JOIN me
 LEFT JOIN attendance_location_overrides lo ON lo.candidate_id=c.id LEFT JOIN attendance_location_policies lp ON lp.role_key=CASE WHEN c.role_key='transport' AND lower(trim(d.name))='driver' THEN 'driver' ELSE c.role_key END
 WHERE me.uid IS NOT NULL AND me.active AND c.is_enabled AND c.status IN ('active','approved') AND (c.role_key='field_officer' OR (_mode='radar' AND nullif(trim(c.role_key),'') IS NOT NULL AND c.role_key NOT IN ('guard','security_guard')) OR EXISTS(SELECT 1 FROM units home WHERE home.id=c.unit_id AND home.status='active'))
 AND ((_mode='radar' AND (me.admin OR me.radar)
   -- Show on Radar (Attendance Location Rules): person exception > role switch > field officers & guards on
   AND coalesce(lo.radar_track, lp.radar_track, c.role_key IN ('field_officer','guard','security_guard') OR nullif(trim(c.role_key),'') IS NULL) AND
   (c.role_key='field_officer'
    OR (nullif(trim(c.role_key),'') IS NOT NULL AND c.role_key NOT IN ('field_officer','guard','security_guard') AND (me.admin OR me.all_units IS TRUE OR c.reports_to=me.cid OR EXISTS(SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id=c.id AND cm.manager_id=me.cid)))
    OR ((c.role_key IN ('guard','security_guard') OR (NOT c.non_billable AND c.role_key IS NULL)) AND
    (me.admin OR me.all_units IS TRUE OR c.reports_to=me.cid OR c.unit_id=ANY(me.units) OR EXISTS(SELECT 1 FROM candidate_units cu WHERE cu.candidate_id=c.id AND cu.unit_id=ANY(me.units)) OR EXISTS(SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id=c.id AND cm.manager_id=me.cid)))))
 OR (_mode='transport' AND (me.admin OR (me.vehicles AND me.driver_widget IS DISTINCT FROM false)) AND c.id IN (SELECT current_user_transport_team_ids())))
), marks AS (
 SELECT e.candidate_id,bool_or(coalesce(a.counts_as_present,false) OR e.ot_hours>0 OR e.code IN ('ED','OT')) present
 FROM attendance_entries e JOIN roster r ON r.id=e.candidate_id LEFT JOIN attendance_codes a ON a.code=e.code
 WHERE e.entry_date=_date GROUP BY e.candidate_id
), people AS MATERIALIZED (
 SELECT r.id,r.full_name,r.employee_code,r.kind,p.check_in_at,p.check_out_at,
 (p.check_in_at IS NOT NULL OR coalesce(m.present,false)) present,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lat ELSE p.last_lat END lat,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lng ELSE p.last_lng END lng,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_accuracy ELSE p.last_accuracy END accuracy,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_at ELSE p.last_seen_at END located_at,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN 'check_in' ELSE 'telemetry' END location_source,u.name unit_name,
 tr.trip_id,tr.trip_status,tr.trip_from,tr.trip_to,tr.trip_purpose,tr.trip_purpose_kind,tr.trip_start,tr.vehicle_number,tr.trip_assigned_at,tr.trip_accepted_at,tr.trip_started_at,tr.trip_completed_at,tr.trip_reason,CASE WHEN _mode='transport' THEN (SELECT mobile FROM candidates mc WHERE mc.id=r.id) END mobile
 FROM roster r LEFT JOIN marks m ON m.candidate_id=r.id LEFT JOIN self_attendance_punches p ON p.candidate_id=r.id AND p.punch_date=_date LEFT JOIN units u ON u.id=coalesce(p.unit_id,r.unit_id)
 LEFT JOIN LATERAL (SELECT t.id trip_id,t.status trip_status,t.from_location trip_from,t.to_location trip_to,t.purpose trip_purpose,t.purpose_kind trip_purpose_kind,t.start_time trip_start,v.vehicle_number,t.assigned_at trip_assigned_at,t.accepted_at trip_accepted_at,t.started_at trip_started_at,t.completed_at trip_completed_at,t.decline_reason trip_reason
   FROM driver_trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id
   WHERE _mode='transport' AND t.driver_id=r.id AND t.trip_date=_date AND t.status IN ('started','accepted','pending','declined','completed')
   ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END, CASE WHEN t.status IN ('declined','completed') THEN -extract(epoch FROM t.updated_at) END, t.start_time NULLS LAST, t.created_at LIMIT 1) tr ON true
)
SELECT jsonb_build_object('total',(SELECT count(*) FROM people),'present',(SELECT count(*) FROM people WHERE present),'onDuty',(SELECT count(*) FROM people WHERE check_in_at IS NOT NULL AND check_out_at IS NULL),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.full_name,p.id) FROM people p WHERE _mode='transport' OR p.check_in_at IS NOT NULL),'[]'::jsonb));
$function$

;

REVOKE ALL ON FUNCTION public.duty_track_kind(uuid), public.duty_track_pace(text), public._duty_points(jsonb, timestamptz, timestamptz), public.duty_track_start(), public._driver_ride_moving(uuid),
  public.duty_track_push(text, jsonb, jsonb, int, boolean, text), public.duty_day_route(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.duty_track_start(), public.duty_day_route(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.duty_track_kind(uuid), public.duty_track_pace(text), public._duty_points(jsonb, timestamptz, timestamptz), public.duty_track_start(), public._driver_ride_moving(uuid),
  public.duty_track_push(text, jsonb, jsonb, int, boolean, text), public.duty_day_route(uuid, date) TO service_role;
NOTIFY pgrst, 'reload schema';
