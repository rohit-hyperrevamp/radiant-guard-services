-- Drivers' duty and live route (owner 31-Dec-2026): a driver starts duty from anywhere with a face photo,
-- the transport manager gives the car (a trip) and the driver accepts, drives and completes it; the route is saved for the transport manager only.

-- 1. Drivers get their own line in Attendance Location Rules (before: the Transport office rule).
CREATE TABLE IF NOT EXISTS public._bak_driver_rule_20261231 AS SELECT * FROM public.attendance_location_policies WHERE role_key IN ('transport', 'driver');
INSERT INTO public.attendance_location_policies (role_key, mode, radius_m, capture_missing_coords, require_selfie, radar_track, shift_start, late_after, shift_end)
SELECT 'driver', 'anywhere', p.radius_m, false, true, false, p.shift_start, p.late_after, p.shift_end
  FROM public.attendance_location_policies p WHERE p.role_key = 'transport'
ON CONFLICT (role_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.attendance_rule_key(_candidate_id uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE WHEN c.role_key = 'transport' AND lower(trim(d.name)) = 'driver'
                   AND EXISTS (SELECT 1 FROM public.attendance_location_policies p WHERE p.role_key = 'driver') THEN 'driver'
              ELSE coalesce(nullif(btrim(c.role_key), ''), 'guard') END
    FROM public.candidates c LEFT JOIN public.designations d ON d.id = c.designation_id WHERE c.id = _candidate_id;
$function$;

CREATE OR REPLACE FUNCTION public.attendance_location_rule_for(_candidate_id uuid)
 RETURNS TABLE(mode text, radius_m integer, capture_missing_coords boolean, require_selfie boolean, source text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH c AS (SELECT _candidate_id AS id, public.attendance_rule_key(_candidate_id) AS role_key),
  p AS (SELECT p.* FROM public.attendance_location_policies p JOIN c ON p.role_key = c.role_key),
  o AS (SELECT o.* FROM public.attendance_location_overrides o WHERE o.candidate_id = _candidate_id)
  SELECT
    coalesce((SELECT o.mode FROM o), (SELECT p.mode FROM p),
      CASE WHEN (SELECT role_key FROM c) = 'field_officer' THEN 'anywhere'
           WHEN (SELECT role_key FROM c) = 'guard' OR (SELECT role_key FROM c) IS NULL THEN 'assigned_unit'
           ELSE 'home_unit' END),
    coalesce((SELECT p.radius_m FROM p), 300),
    coalesce((SELECT p.capture_missing_coords FROM p), true),
    coalesce((SELECT o.require_selfie FROM o), (SELECT p.require_selfie FROM p),
      CASE WHEN (SELECT role_key FROM c) IN ('field_officer', 'guard') OR (SELECT role_key FROM c) IS NULL THEN true ELSE false END),
    CASE WHEN EXISTS (SELECT 1 FROM o) THEN 'person' WHEN EXISTS (SELECT 1 FROM p) THEN 'role' ELSE 'default' END;
$function$;

CREATE OR REPLACE FUNCTION public.my_attendance_location_rule()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _cid uuid := public.current_user_candidate_id();
  r record;
  p public.attendance_location_policies;
BEGIN
  IF _cid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.attendance_location_rule_for(_cid);
  SELECT * INTO p FROM public.attendance_location_policies x WHERE x.role_key = public.attendance_rule_key(_cid);
  RETURN jsonb_build_object(
    'mode', r.mode, 'radius_m', r.radius_m, 'capture_missing_coords', r.capture_missing_coords,
    'require_selfie', r.require_selfie, 'source', r.source,
    'visit_photo_required', coalesce(p.visit_photo_required, true),
    'visit_checkout_at_site', coalesce(p.visit_checkout_at_site, true),
    'shift_start', to_char(p.shift_start, 'HH24:MI'),
    'shift_end', to_char(p.shift_end, 'HH24:MI'),
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'latitude', x.latitude,
                        'longitude', x.longitude, 'isPrimary', x.is_primary, 'radiusM', public.site_radius_m(x.id, r.radius_m),
                        'onOfficeNetwork', (public.office_network_person(_cid) AND coalesce(public.ip_on_office_network(public.request_client_ip(), x.id), false))))
                       FROM public.attendance_location_units_for(_cid, r.mode) x), '[]'::jsonb));
END $function$;

-- 2. The route driven during a duty. Written and read only through the functions below.
CREATE TABLE IF NOT EXISTS public.driver_track_points (
  driver_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  duty_date date NOT NULL,
  recorded_at timestamptz NOT NULL,
  lat numeric NOT NULL, lng numeric NOT NULL, accuracy numeric,
  PRIMARY KEY (driver_id, duty_date, recorded_at)
);
ALTER TABLE public.driver_track_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_track_points FROM anon, authenticated;

-- 3. The car is given by the transport manager (a trip); the driver answers. When it was given, and who was told that nobody answered.
ALTER TABLE public.driver_trips ADD COLUMN IF NOT EXISTS assigned_at timestamptz, ADD COLUMN IF NOT EXISTS reminded_at timestamptz, ADD COLUMN IF NOT EXISTS unanswered_told_at timestamptz;
CREATE OR REPLACE FUNCTION public.driver_trips_assigned_stamp()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending' OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id) THEN
    NEW.assigned_at := now(); NEW.reminded_at := NULL; NEW.unanswered_told_at := NULL; NEW.acknowledged_at := NULL;
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS b_driver_trips_assigned_stamp ON public.driver_trips;
CREATE TRIGGER b_driver_trips_assigned_stamp BEFORE INSERT OR UPDATE ON public.driver_trips FOR EACH ROW EXECUTE FUNCTION public.driver_trips_assigned_stamp();

-- A ringing message on the driver's phone (only where the app is installed).
CREATE OR REPLACE FUNCTION public._transport_ring(_user uuid, _title text, _body text, _link text)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $function$
  INSERT INTO presence_check_pushes (user_id, title, body, link, alarm)
  SELECT _user, _title, _body, _link, true WHERE EXISTS (SELECT 1 FROM device_push_tokens d WHERE d.user_id = _user);
$function$;

CREATE OR REPLACE FUNCTION public.transport_trip_remind(_trip uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t record; u uuid; b text;
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles', 'trips', 'edit')) THEN
    RAISE EXCEPTION 'You cannot remind drivers' USING ERRCODE = '42501'; END IF;
  SELECT x.*, v.vehicle_number INTO t FROM driver_trips x LEFT JOIN vehicles v ON v.id = x.vehicle_id WHERE x.id = _trip FOR UPDATE OF x;
  IF t.id IS NULL OR t.status <> 'pending' THEN RAISE EXCEPTION 'The driver has already answered.'; END IF;
  IF t.reminded_at > now() - interval '2 minutes' THEN RAISE EXCEPTION 'A reminder was just sent. Call the driver, or wait 2 minutes.'; END IF;
  u := public.get_user_id_by_candidate(t.driver_id);
  IF u IS NULL THEN RAISE EXCEPTION 'This driver has never signed in to the app. Please call.'; END IF;
  PERFORM set_config('app.transport_self_service', 'on', true);
  UPDATE driver_trips SET reminded_at = now() WHERE id = _trip;
  PERFORM set_config('app.transport_self_service', 'off', true);
  b := concat_ws(' · ', t.vehicle_number, nullif(t.to_location, ''), to_char(t.start_time, 'HH12:MI AM'));
  PERFORM public.transport_notify(u, 'driver_trip', 'Reminder: please accept your duty', b, '/admin/dashboard?trip=' || _trip, 'driver_trip', _trip::text);
  PERFORM public._transport_ring(u, 'Please accept your duty', b, '/admin/dashboard?trip=' || _trip);
END $function$;

-- Every 5 minutes: a duty of today without an answer for 10 minutes is told to the transport manager once, and the driver's phone rings again.
CREATE OR REPLACE FUNCTION public.transport_trips_unanswered_tick()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t record; u uuid; n int := 0; b text; ist timestamp := now() AT TIME ZONE 'Asia/Kolkata';
BEGIN
  FOR t IN SELECT x.*, v.vehicle_number, c.full_name, c.mobile FROM driver_trips x JOIN candidates c ON c.id = x.driver_id LEFT JOIN vehicles v ON v.id = x.vehicle_id
            WHERE x.status = 'pending' AND x.trip_date = ist::date AND x.unanswered_told_at IS NULL AND x.assigned_at < now() - interval '10 minutes'
              AND (ist::time BETWEEN '06:00' AND '22:00' OR x.start_time <= (ist + interval '2 hours')::time)
            FOR UPDATE OF x SKIP LOCKED LOOP
    UPDATE driver_trips SET unanswered_told_at = now() WHERE id = t.id;
    b := concat_ws(' · ', t.full_name, t.vehicle_number, nullif(t.to_location, ''), to_char(t.start_time, 'HH12:MI AM'));
    FOR u IN SELECT DISTINCT x FROM (SELECT t.created_by x UNION SELECT public.transport_manager_user_ids(t.driver_id)) s WHERE x IS NOT NULL LOOP
      PERFORM public.transport_notify(u, 'vehicles_trip_unanswered', 'Driver has not accepted yet: please call', b, '/admin/vehicles/drivers', 'driver_trip', t.id::text);
    END LOOP;
    PERFORM public._transport_ring(public.get_user_id_by_candidate(t.driver_id), 'Please accept your duty', b, '/admin/dashboard?trip=' || t.id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

-- Points from the driver's own phone (kept on the phone and sent later when there was no network).
CREATE OR REPLACE FUNCTION public.transport_track_add(_points jsonb)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE me uuid := public.current_user_candidate_id(); n int; trip uuid;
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
  -- The driver accepted a car and has now moved 300 m or more: the ride is in transit, without pressing anything.
  IF NOT EXISTS (SELECT 1 FROM driver_trips t WHERE t.driver_id = me AND t.status = 'started') THEN
    SELECT t.id INTO trip FROM driver_trips t
     CROSS JOIN LATERAL (SELECT greatest(t.accepted_at, ((t.trip_date + coalesce(t.start_time, time '00:00')) AT TIME ZONE 'Asia/Kolkata') - interval '30 minutes') since) s
     CROSS JOIN LATERAL (SELECT k.lat, k.lng FROM driver_track_points k WHERE k.driver_id = me AND k.duty_date >= t.trip_date - 1 AND k.recorded_at >= s.since ORDER BY k.recorded_at LIMIT 1) a
     WHERE t.driver_id = me AND t.status = 'accepted' AND t.trip_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND s.since <= now()
       AND EXISTS (SELECT 1 FROM driver_track_points k WHERE k.driver_id = me AND k.duty_date >= t.trip_date - 1 AND k.recorded_at >= s.since
                    AND 111320 * sqrt(power(k.lat - a.lat, 2) + power((k.lng - a.lng) * cos(radians(a.lat)), 2)) >= 300)
     ORDER BY t.start_time NULLS LAST, t.created_at LIMIT 1;
    IF trip IS NOT NULL THEN
      BEGIN PERFORM public.transport_trip_action(trip, 'start');
      EXCEPTION WHEN others THEN NULL; -- the route itself must always be saved
      END;
    END IF;
  END IF;
  RETURN n;
END $function$;

-- One driver's day for the transport manager: duty, cars, route. Same reach as the driver map.
CREATE OR REPLACE FUNCTION public.transport_driver_day(_driver uuid, _date date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE dt date := coalesce(_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.current_user_transport_team_ids() t(id) WHERE t.id = _driver)
     OR (NOT public.is_admin_user() AND (public.current_user_module_access('vehicles', 'view') IS NOT TRUE
         OR public.current_user_explicit_permission('dashboard', 'w_driver_team', 'view') IS FALSE)) THEN
    RAISE EXCEPTION 'This driver is not in your team.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'duty', (SELECT jsonb_build_object('in_at', p.check_in_at, 'in_lat', p.check_in_lat, 'in_lng', p.check_in_lng, 'in_place', p.check_in_place, 'in_photo', p.check_in_photo_path,
        'out_at', p.check_out_at, 'out_lat', p.check_out_lat, 'out_lng', p.check_out_lng, 'out_place', p.check_out_place, 'out_photo', p.check_out_photo_path,
        'last_at', p.last_seen_at, 'last_lat', p.last_lat, 'last_lng', p.last_lng)
      FROM self_attendance_punches p WHERE p.candidate_id = _driver AND p.punch_date = dt AND p.check_in_at IS NOT NULL),
    'cars', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', coalesce(v.vehicle_number, 'No car'), 'name', coalesce(v.name, ''), 'to_place', t.to_location, 'status', t.status,
        'from', coalesce(t.started_at, t.accepted_at), 'to', t.completed_at) ORDER BY coalesce(t.started_at, t.accepted_at)), '[]'::jsonb)
      FROM driver_trips t LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE t.driver_id = _driver AND t.trip_date = dt AND t.status IN ('accepted', 'started', 'completed')),
    'points', (SELECT coalesce(jsonb_agg(jsonb_build_array(t.lat, t.lng, t.recorded_at) ORDER BY t.recorded_at), '[]'::jsonb)
      FROM (SELECT * FROM driver_track_points t WHERE t.driver_id = _driver AND t.duty_date = dt ORDER BY t.recorded_at DESC LIMIT 5000) t));
END $function$;

-- The transport manager may open the start / end duty photos of the drivers in the team.
DROP POLICY IF EXISTS "selfie read driver team" ON storage.objects;
CREATE POLICY "selfie read driver team" ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id = 'attendance-selfies' AND (storage.foldername(name))[1] IN (SELECT t.id::text FROM public.current_user_transport_team_ids() t(id)));


CREATE OR REPLACE FUNCTION public.attendance_person_month(_candidate uuid DEFAULT NULL::uuid, _month date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cid uuid := coalesce(_candidate, public.current_user_candidate_id());
  _first date := date_trunc('month', coalesce(_month, (now() AT TIME ZONE 'Asia/Kolkata')::date))::date;
  _last date := (date_trunc('month', coalesce(_month, (now() AT TIME ZONE 'Asia/Kolkata')::date)) + interval '1 month - 1 day')::date;
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  c record;
  _late time;
  _end time;
  _days jsonb;
BEGIN
  IF auth.uid() IS NULL OR _cid IS NULL THEN RETURN NULL; END IF;
  IF NOT public.staff_attendance_can_view(_cid) THEN
    RAISE EXCEPTION 'You cannot view this person''s attendance.' USING ERRCODE = '42501';
  END IF;
  SELECT x.id, x.full_name, x.employee_code, x.role_key, d.name department, g.name designation
    INTO c FROM public.candidates x LEFT JOIN public.departments d ON d.id = x.department_id
    LEFT JOIN public.designations g ON g.id = x.designation_id WHERE x.id = _cid;
  SELECT p.late_after, p.shift_end INTO _late, _end FROM public.attendance_location_policies p WHERE p.role_key = public.attendance_rule_key(c.id);

  WITH days AS (SELECT gs::date d FROM generate_series(_first, _last, interval '1 day') gs),
  ent AS (
    SELECT e.entry_date d,
      bool_or(coalesce(ac.counts_as_present, false)) present,
      bool_or(e.code = 'HD') half,
      bool_or(coalesce(ac.is_leave, false)) leave,
      bool_or(e.code IN ('A', 'LWP')) absent,
      bool_or(e.code IN ('WO', 'W', 'PH', 'PH_1.5')) off,
      sum(coalesce(e.ot_hours, 0)) ot_days,
      string_agg(DISTINCT e.code, '/') FILTER (WHERE coalesce(e.code, '') <> '') codes,
      string_agg(DISTINCT coalesce(ac.label, e.code), ' / ') FILTER (WHERE coalesce(e.code, '') <> '') labels
    FROM public.attendance_entries e LEFT JOIN public.attendance_codes ac ON ac.code = e.code
    WHERE e.candidate_id = _cid AND e.entry_date BETWEEN _first AND _last
    GROUP BY e.entry_date
  ),
  drows AS (
    SELECT dd.d, p.*, pu.name unit_name, ent.present, ent.half, ent.leave, ent.absent, ent.off, ent.ot_days, ent.codes, ent.labels,
      (p.check_in_at IS NOT NULL AND p.check_out_at IS NULL AND now() - p.check_in_at <= interval '16 hours') is_on_duty,
      CASE WHEN p.check_in_at IS NULL THEN NULL ELSE coalesce(public.self_punch_shift_hours(_cid, p.unit_id), 8) END shift,
      public.self_attendance_is_off_day(c.role_key, dd.d) off_day
    FROM days dd
    LEFT JOIN public.self_attendance_punches p ON p.candidate_id = _cid AND p.punch_date = dd.d
    LEFT JOIN public.units pu ON pu.id = p.unit_id
    LEFT JOIN ent ON ent.d = dd.d
  ),
  shaped AS (
    SELECT r.*,
      round((extract(epoch FROM (coalesce(r.check_out_at, CASE WHEN r.is_on_duty THEN now() END) - r.check_in_at)) / 3600)::numeric, 2) hours,
      CASE
        WHEN r.d > _today THEN 'upcoming'
        WHEN r.is_on_duty THEN 'on_duty'
        WHEN r.codes IS NOT NULL THEN CASE
          WHEN coalesce(r.present, false) AND coalesce(r.half, false) AND NOT r.codes ~ '(^|/)P(/|$)' THEN 'half_day'
          WHEN coalesce(r.present, false) THEN 'present'
          WHEN coalesce(r.leave, false) THEN 'leave'
          WHEN coalesce(r.off, false) AND NOT coalesce(r.absent, false) THEN 'off'
          ELSE 'absent' END
        WHEN coalesce(r.ot_days, 0) > 0 THEN 'present'
        WHEN r.check_in_at IS NOT NULL AND r.check_out_at IS NOT NULL THEN CASE
          WHEN extract(epoch FROM (r.check_out_at - r.check_in_at)) / 3600 >= r.shift THEN 'present'
          WHEN extract(epoch FROM (r.check_out_at - r.check_in_at)) / 3600 >= r.shift / 2.0 THEN 'half_day'
          ELSE 'absent' END
        WHEN r.check_in_at IS NOT NULL THEN 'absent'
        WHEN r.off_day THEN 'off'
        WHEN r.d = _today THEN 'not_marked'
        ELSE 'absent' END status,
      (r.check_in_at IS NOT NULL AND _late IS NOT NULL AND (r.check_in_at AT TIME ZONE 'Asia/Kolkata')::time > _late) late,
      (r.check_in_at IS NOT NULL AND r.check_out_at IS NULL AND NOT r.is_on_duty) missed_logout
    FROM drows r
  )
  SELECT jsonb_agg(jsonb_build_object(
      'date', s.d, 'status', s.status, 'codes', s.codes, 'labels', s.labels, 'late', s.late, 'missed_logout', s.missed_logout,
      'check_in_at', s.check_in_at, 'check_out_at', s.check_out_at, 'hours', s.hours, 'shift_hours', s.shift,
      'ot_hours', CASE WHEN s.hours IS NULL THEN NULL
        WHEN _end IS NOT NULL THEN round(greatest(0, extract(epoch FROM (coalesce(s.check_out_at, CASE WHEN s.is_on_duty THEN now() END)
             - greatest(s.check_in_at, (s.d + _end) AT TIME ZONE 'Asia/Kolkata'))) / 3600)::numeric, 2)
        ELSE round(greatest(0, s.hours - s.shift), 2) END,
      'ot_days', s.ot_days, 'unit_name', s.unit_name,
      'check_in_lat', s.check_in_lat, 'check_in_lng', s.check_in_lng, 'check_in_accuracy', s.check_in_accuracy, 'check_in_place', s.check_in_place,
      'check_in_photo_path', s.check_in_photo_path, 'check_in_face_verified', s.check_in_face_verified,
      'check_out_lat', s.check_out_lat, 'check_out_lng', s.check_out_lng, 'check_out_accuracy', s.check_out_accuracy, 'check_out_place', s.check_out_place,
      'check_out_photo_path', s.check_out_photo_path, 'check_out_face_verified', s.check_out_face_verified,
      'notes', s.notes) ORDER BY s.d)
    INTO _days FROM shaped s;

  RETURN jsonb_build_object(
    'person', jsonb_build_object('id', c.id, 'full_name', c.full_name, 'employee_code', c.employee_code,
                                 'department', c.department, 'designation', c.designation, 'role_key', c.role_key),
    'month', _first,
    'late_after', _late,
    'days', coalesce(_days, '[]'::jsonb),
    'summary', (SELECT jsonb_build_object(
        'present', coalesce(sum(CASE x->>'status' WHEN 'present' THEN 1 WHEN 'half_day' THEN 0.5 WHEN 'on_duty' THEN 1 ELSE 0 END), 0),
        'absent', count(*) FILTER (WHERE x->>'status' = 'absent'),
        'leave', count(*) FILTER (WHERE x->>'status' = 'leave'),
        'off', count(*) FILTER (WHERE x->>'status' = 'off'),
        'late', count(*) FILTER (WHERE (x->>'late')::boolean),
        'hours', round(coalesce(sum((x->>'hours')::numeric), 0), 2),
        'ot_hours', round(coalesce(sum((x->>'ot_hours')::numeric), 0), 2))
      FROM jsonb_array_elements(coalesce(_days, '[]'::jsonb)) x));
END $function$;

CREATE OR REPLACE FUNCTION public.my_shift_start_today()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
        d record; o record; mins numeric; n int; _unit uuid; _uname text; _notice record;
BEGIN
  IF me IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO _notice FROM public.shift_absence_notices WHERE candidate_id = me AND notice_date = today AND status <> 'withdrawn';
  SELECT da.start_time, da.unit_id, u.name INTO d FROM public.duty_assignments da JOIN public.units u ON u.id = da.unit_id
   WHERE da.candidate_id = me AND NOT da.is_ot AND da.status IN ('accepted','pending') AND today BETWEEN da.duty_date AND da.end_date
   ORDER BY da.start_time LIMIT 1;
  IF d.start_time IS NOT NULL THEN
    RETURN jsonb_build_object('start', to_char(d.start_time, 'HH24:MI'), 'source', 'duty', 'unit_id', d.unit_id, 'unit_name', d.name,
      'cant_come', _notice.id IS NOT NULL, 'cant_come_outcome', _notice.outcome);
  END IF;
  -- Office staff (owner 21-Dec): fixed office hours from Attendance Location Rules.
  SELECT p.shift_start, p.shift_end, p.late_after, c.unit_id, u.name INTO o
    FROM public.candidates c JOIN public.attendance_location_policies p ON p.role_key = public.attendance_rule_key(c.id)
    LEFT JOIN public.units u ON u.id = c.unit_id
   WHERE c.id = me AND p.shift_start IS NOT NULL;
  IF o.shift_start IS NOT NULL THEN
    RETURN jsonb_build_object('start', to_char(o.shift_start, 'HH24:MI'), 'end', to_char(o.shift_end, 'HH24:MI'),
      'late_after', to_char(o.late_after, 'HH24:MI'), 'source', 'office', 'unit_id', o.unit_id, 'unit_name', o.name,
      'cant_come', _notice.id IS NOT NULL, 'cant_come_outcome', _notice.outcome);
  END IF;
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(hour FROM t) * 60 + extract(minute FROM t)), count(*)
    INTO mins, n
    FROM (SELECT (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::time AS t FROM public.self_attendance_punches p
           WHERE p.candidate_id = me AND p.check_in_at IS NOT NULL AND p.punch_date >= today - 30 AND p.punch_date < today
           ORDER BY p.punch_date DESC LIMIT 20) x;
  IF n IS NULL OR n < 3 THEN
    RETURN jsonb_build_object('start', NULL, 'cant_come', _notice.id IS NOT NULL, 'cant_come_outcome', _notice.outcome);
  END IF;
  mins := round(mins / 15) * 15;
  SELECT c.unit_id, u.name INTO _unit, _uname FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id WHERE c.id = me;
  RETURN jsonb_build_object('start', to_char(make_time((mins / 60)::int % 24, (mins % 60)::int, 0), 'HH24:MI'), 'source', 'usual',
    'unit_id', _unit, 'unit_name', _uname, 'cant_come', _notice.id IS NOT NULL, 'cant_come_outcome', _notice.outcome);
END $function$;

CREATE OR REPLACE FUNCTION public.my_workday()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cid uuid := public.current_user_candidate_id();
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  c record;
  r record;
  _office boolean;
  _eligible boolean;
  _units jsonb;
BEGIN
  IF auth.uid() IS NULL OR _cid IS NULL THEN
    RETURN jsonb_build_object('eligible', false, 'server_now', now(), 'today', _today);
  END IF;
  SELECT id, full_name, role_key, unit_id, status, is_enabled INTO c FROM public.candidates WHERE id = _cid;
  SELECT * INTO r FROM public.attendance_location_rule_for(_cid);
  _office := public.self_attendance_is_office_role(c.role_key);
  _eligible := c.status IN ('active', 'approved') AND c.is_enabled IS TRUE
    AND public.current_user_module_access('my_attendance', 'view')
    AND CASE WHEN _office THEN (r.mode <> 'home_unit' OR c.unit_id IS NOT NULL)
             ELSE EXISTS (SELECT 1 FROM public.self_attendance_punches p
                          WHERE p.candidate_id = _cid AND p.punch_date >= _today - 30) END;
  SELECT coalesce(jsonb_object_agg(u.unit_id, public.self_punch_shift_hours(_cid, u.unit_id)), '{}'::jsonb) INTO _units
    FROM (SELECT DISTINCT cu.unit_id FROM public.candidate_units cu WHERE cu.candidate_id = _cid AND cu.unit_id IS NOT NULL
          UNION SELECT c.unit_id WHERE c.unit_id IS NOT NULL) u;
  RETURN jsonb_build_object(
    'candidate_id', _cid,
    'full_name', c.full_name,
    'role_key', c.role_key,
    'is_office', _office,
    'eligible', coalesce(_eligible, false),
    'workday', NOT public.self_attendance_is_off_day(c.role_key, _today),
    'shift_hours', coalesce(public.self_punch_shift_hours(_cid, c.unit_id), 8),
    'shift_by_unit', _units,
    'late_after', (SELECT p.late_after FROM public.attendance_location_policies p WHERE p.role_key = public.attendance_rule_key(_cid)),
    'today', _today,
    'server_now', now());
END $function$;

CREATE OR REPLACE FUNCTION public.staff_attendance_day(_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date, _group text DEFAULT 'staff'::text, _department uuid DEFAULT NULL::uuid, _search text DEFAULT ''::text, _filter text DEFAULT 'all'::text, _page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH me AS (
  SELECT (select auth.uid()) uid, (select current_user_candidate_id()) cid, (select is_admin_user()) admin,
    ARRAY(SELECT unnest((select current_user_unit_ids())) UNION SELECT u.id FROM employee_scope_assignments esa JOIN units u ON u.id::text = esa.scope_id
          WHERE esa.candidate_id = (select current_user_candidate_id()) AND esa.scope_type = 'unit' AND u.status = 'active') units,
    (select current_user_explicit_permission('attendance', 'all_units', 'view')) all_units,
    (select current_user_module_access('dashboard', 'view')) allowed,
    (select current_user_explicit_permission('dashboard', 'w_attendance_today', 'view')) widget,
    (now() AT TIME ZONE 'Asia/Kolkata')::date today
), own_units AS MATERIALIZED (
  -- Radiant's own offices: never billed.
  SELECT id FROM units WHERE is_billable = false AND status = 'active'
), roster AS MATERIALIZED (
  SELECT c.id, c.full_name, c.employee_code, c.role_key, c.department_id, d.name department, g.name designation, u.name unit_name,
         (self_attendance_is_office_role(c.role_key) OR c.unit_id IN (SELECT id FROM own_units)
         OR (c.id IN (SELECT cu.candidate_id FROM candidate_units cu WHERE cu.unit_id IN (SELECT id FROM own_units)) AND c.id IN (SELECT w.candidate_id FROM employee_wages w))) office,
         (self_attendance_is_off_day(c.role_key, _date) OR (c.unit_id IN (SELECT id FROM own_units) AND extract(dow FROM _date) = 0)) off_day
  FROM candidates c LEFT JOIN departments d ON d.id = c.department_id LEFT JOIN designations g ON g.id = c.designation_id
  LEFT JOIN units u ON u.id = c.unit_id CROSS JOIN me
  WHERE me.uid IS NOT NULL AND (me.admin OR (me.allowed AND me.widget IS DISTINCT FROM false))
    AND c.status IN ('active', 'approved') AND c.is_enabled IS TRUE
    AND CASE coalesce(_group, 'staff') WHEN 'staff' THEN (self_attendance_is_office_role(c.role_key) OR c.unit_id IN (SELECT id FROM own_units)
         OR (c.id IN (SELECT cu.candidate_id FROM candidate_units cu WHERE cu.unit_id IN (SELECT id FROM own_units)) AND c.id IN (SELECT w.candidate_id FROM employee_wages w)))
          WHEN 'guards' THEN NOT (self_attendance_is_office_role(c.role_key) OR c.unit_id IN (SELECT id FROM own_units)
         OR (c.id IN (SELECT cu.candidate_id FROM candidate_units cu WHERE cu.unit_id IN (SELECT id FROM own_units)) AND c.id IN (SELECT w.candidate_id FROM employee_wages w))) ELSE true END
    AND (me.admin OR me.all_units IS TRUE OR c.id = me.cid OR c.reports_to = me.cid
      OR EXISTS (SELECT 1 FROM candidate_reporting_managers r WHERE r.candidate_id = c.id AND r.manager_id = me.cid)
      OR ((c.unit_id = ANY (me.units) OR EXISTS (SELECT 1 FROM candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = ANY (me.units))) AND u.status = 'active'))
), marks AS (
  SELECT e.candidate_id,
    bool_or(coalesce(ac.counts_as_present, false) OR e.ot_hours > 0 OR e.code IN ('ED', 'OT')) present,
    bool_or(coalesce(ac.is_leave, false)) leave,
    string_agg(DISTINCT e.code, '/') FILTER (WHERE coalesce(e.code, '') <> '') codes
  FROM attendance_entries e JOIN roster r ON r.id = e.candidate_id CROSS JOIN me
  LEFT JOIN attendance_codes ac ON ac.code = e.code
  WHERE e.entry_date = _date AND (me.admin OR me.all_units IS TRUE OR e.unit_id = ANY (me.units) OR r.id = me.cid
    OR EXISTS (SELECT 1 FROM candidates c WHERE c.id = r.id AND c.reports_to = me.cid)
    OR EXISTS (SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id = r.id AND cm.manager_id = me.cid))
  GROUP BY e.candidate_id
), joined AS MATERIALIZED (
  SELECT r.*, p.unit_id punch_unit_id, p.check_in_at, p.check_out_at, p.check_in_lat, p.check_in_lng, p.check_in_accuracy, p.check_in_place,
    coalesce(pu.name, r.unit_name) check_in_unit, m.present marked_present, m.leave marked_leave, m.codes,
    (p.check_in_at IS NOT NULL AND p.check_out_at IS NULL AND now() - p.check_in_at <= interval '16 hours') on_duty,
    CASE WHEN p.check_in_at IS NULL THEN NULL WHEN r.office THEN 8 ELSE coalesce(self_punch_shift_hours(r.id, p.unit_id), 8) END shift_hours,
    (p.check_in_at IS NOT NULL AND pol.late_after IS NOT NULL AND (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::time > pol.late_after) late,
    pol.shift_end,
    (p.check_out_at IS NOT NULL AND pol.shift_end IS NOT NULL AND (p.check_out_at AT TIME ZONE 'Asia/Kolkata') < (_date + pol.shift_end)) early
  FROM roster r CROSS JOIN me
  LEFT JOIN marks m ON m.candidate_id = r.id
  LEFT JOIN self_attendance_punches p ON p.candidate_id = r.id AND p.punch_date = _date
    AND (me.admin OR me.all_units IS TRUE OR p.unit_id = ANY (me.units) OR r.id = me.cid
      OR EXISTS (SELECT 1 FROM candidates c WHERE c.id = r.id AND c.reports_to = me.cid)
      OR EXISTS (SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id = r.id AND cm.manager_id = me.cid))
  LEFT JOIN units pu ON pu.id = p.unit_id
  LEFT JOIN attendance_location_policies pol ON pol.role_key = CASE WHEN r.role_key = 'transport' THEN public.attendance_rule_key(r.id) ELSE r.role_key END
), people AS MATERIALIZED (
  SELECT j.*,
    CASE WHEN j.check_in_at IS NOT NULL OR coalesce(j.marked_present, false) THEN 'present'
         WHEN coalesce(j.marked_leave, false) THEN 'leave'
         WHEN j.codes IS NOT NULL AND j.codes ~ '(^|/)(A|LWP)(/|$)' THEN 'absent'
         WHEN j.off_day OR (j.codes IS NOT NULL AND j.codes ~ '(^|/)(WO|W|PH)') THEN 'off'
         WHEN _date >= (SELECT today FROM me) THEN 'not_marked'
         ELSE 'absent' END status,
    round((extract(epoch FROM (coalesce(j.check_out_at, CASE WHEN j.on_duty THEN now() END) - j.check_in_at)) / 3600)::numeric, 2) hours
  FROM joined j
), dept AS (
  SELECT department_id id, coalesce(department, 'No department') name, count(*) n FROM people GROUP BY 1, 2
), scoped AS MATERIALIZED (
  -- Office hours set (owner 21-Dec): overtime = time worked after the office end time; else hours beyond the shift.
  SELECT p.*, CASE WHEN p.hours IS NULL THEN NULL
    WHEN p.shift_end IS NOT NULL THEN round(greatest(0, extract(epoch FROM (coalesce(p.check_out_at, CASE WHEN p.on_duty THEN now() END)
         - greatest(p.check_in_at, (_date + p.shift_end) AT TIME ZONE 'Asia/Kolkata'))) / 3600)::numeric, 2)
    ELSE round(greatest(0, p.hours - p.shift_hours), 2) END ot_hours
  FROM people p WHERE _department IS NULL OR p.department_id = _department
), filtered AS MATERIALIZED (
  SELECT * FROM scoped
  WHERE NOT EXISTS (SELECT 1 FROM regexp_split_to_table(trim(coalesce(_search, '')), '\s+') w
                    WHERE w <> '' AND concat_ws(' ', full_name, employee_code, department, designation, unit_name, check_in_unit) NOT ILIKE '%' || w || '%')
    AND CASE coalesce(_filter, 'all') WHEN 'present' THEN status = 'present' WHEN 'late' THEN late WHEN 'early' THEN early
          WHEN 'absent' THEN status = 'absent' WHEN 'leave' THEN status = 'leave' WHEN 'not_marked' THEN status = 'not_marked'
          WHEN 'off' THEN status = 'off' WHEN 'on_duty' THEN on_duty ELSE true END
), page_rows AS (
  SELECT id, full_name, employee_code, role_key, department_id, department, designation, unit_name, check_in_unit,
         check_in_at, check_out_at, check_in_lat, check_in_lng, check_in_accuracy, check_in_place,
         status, late, early, on_duty, hours, ot_hours, shift_hours, codes
  FROM filtered ORDER BY full_name, id LIMIT 50 OFFSET greatest(0, least(coalesce(_page, 0), 10000)) * 50
)
SELECT jsonb_build_object(
  'date', _date,
  'total', (SELECT count(*) FROM scoped),
  'present', (SELECT count(*) FROM scoped WHERE status = 'present'),
  'late', (SELECT count(*) FROM scoped WHERE late),
  'early', (SELECT count(*) FROM scoped WHERE early),
  'absent', (SELECT count(*) FROM scoped WHERE status = 'absent'),
  'leave', (SELECT count(*) FROM scoped WHERE status = 'leave'),
  'notMarked', (SELECT count(*) FROM scoped WHERE status = 'not_marked'),
  'off', (SELECT count(*) FROM scoped WHERE status = 'off'),
  'onDuty', (SELECT count(*) FROM scoped WHERE on_duty),
  'departments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', n) ORDER BY name) FROM dept), '[]'::jsonb),
  'filteredTotal', (SELECT count(*) FROM filtered),
  'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.full_name, p.id) FROM page_rows p), '[]'::jsonb));
$function$;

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
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lat ELSE p.last_lat END lat,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lng ELSE p.last_lng END lng,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_accuracy ELSE p.last_accuracy END accuracy,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_at ELSE p.last_seen_at END located_at,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN 'check_in' ELSE 'telemetry' END location_source,u.name unit_name,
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

CREATE OR REPLACE FUNCTION public.notify_driver_trip_assigned()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _user uuid; _vehicle text; _msg text;
BEGIN
 _user := public.get_user_id_by_candidate(NEW.driver_id);
 IF _user IS NULL THEN RETURN NEW; END IF;
 SELECT coalesce(vehicle_number,'') INTO _vehicle FROM vehicles WHERE id=NEW.vehicle_id;
 _msg := concat_ws(' · ',
   public.transport_purpose_label(NEW.purpose_kind),
   CASE WHEN nullif(NEW.to_location,'') IS NOT NULL THEN coalesce(nullif(NEW.from_location,''),'Office') || ' → ' || NEW.to_location END,
   nullif(_vehicle,''),
   to_char(NEW.trip_date,'DD Mon') || coalesce(' ' || to_char(NEW.start_time,'HH12:MI AM'),''));
 IF TG_OP='INSERT' AND NEW.status='pending' THEN
  PERFORM public.transport_notify(_user,'driver_trip','New duty: please accept',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
  PERFORM public._transport_ring(_user,'New duty: please accept',_msg,'/admin/dashboard?trip=' || NEW.id);
 ELSIF TG_OP='UPDATE' AND NEW.status='cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
  PERFORM public.transport_notify(_user,'driver_trip_cancelled','Trip cancelled',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
 ELSIF TG_OP='UPDATE' AND NEW.status='pending' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id OR OLD.status IS DISTINCT FROM 'pending') THEN
  PERFORM public.transport_notify(_user,'driver_trip','New duty: please accept',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
  PERFORM public._transport_ring(_user,'New duty: please accept',_msg,'/admin/dashboard?trip=' || NEW.id);
 END IF;
 RETURN NEW;
END $function$

;

CREATE OR REPLACE FUNCTION public.transport_trip_action(_trip uuid, _action text, _reason text DEFAULT ''::text, _km integer DEFAULT NULL::integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); t record; who text; vnum text; nxt text; u uuid; msg text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM driver_trips WHERE id=_trip FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Trip not found'; END IF;
 IF _action='cancel' THEN
  IF NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','trips','edit')) THEN RAISE EXCEPTION 'You cannot cancel trips' USING ERRCODE='42501'; END IF;
  IF t.status NOT IN ('pending','accepted','started') THEN RAISE EXCEPTION 'This trip is already %', t.status; END IF;
  UPDATE driver_trips SET status='cancelled', cancelled_at=now(), notes=CASE WHEN trim(coalesce(_reason,''))<>'' THEN trim(notes || E'\nCancelled: ' || trim(_reason)) ELSE notes END WHERE id=_trip;
  RETURN 'cancelled';
 END IF;
 IF t.driver_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'This trip is not assigned to you' USING ERRCODE='42501'; END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 IF _action='accept' AND t.status='pending' THEN
  UPDATE driver_trips SET status='accepted', accepted_at=now(), acknowledged_at=now() WHERE id=_trip; nxt := 'accepted';
 ELSIF _action='decline' AND t.status IN ('pending','accepted') THEN
  IF length(trim(coalesce(_reason,''))) < 3 THEN RAISE EXCEPTION 'Tell your manager why you cannot take this trip'; END IF;
  UPDATE driver_trips SET status='declined', declined_at=now(), decline_reason=left(trim(_reason),300) WHERE id=_trip; nxt := 'declined';
 ELSIF _action='start' AND t.status IN ('pending','accepted') THEN
  IF _km IS NOT NULL AND _km <= 0 THEN RAISE EXCEPTION 'Enter the odometer km'; END IF;
  UPDATE driver_trips SET status='started', started_at=now(), start_km=_km, accepted_at=coalesce(accepted_at,now()), acknowledged_at=coalesce(acknowledged_at,now()) WHERE id=_trip; nxt := 'started';
 ELSIF _action='complete' AND t.status IN ('accepted','started') THEN
  IF _km IS NOT NULL AND (_km <= 0 OR (t.start_km IS NOT NULL AND _km < t.start_km)) THEN
   RAISE EXCEPTION 'End km cannot be less than start km (%)', t.start_km;
  END IF;
  UPDATE driver_trips SET status='completed', completed_at=now(), end_km=_km WHERE id=_trip; nxt := 'completed';
 ELSE
  RAISE EXCEPTION 'This trip is %; you cannot % it now', t.status, _action;
 END IF;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=t.vehicle_id;
 msg := concat_ws(' · ', coalesce(who,'Driver'), coalesce(nullif(t.to_location,''),'trip'), vnum, to_char(t.trip_date,'DD Mon'))
   || CASE WHEN nxt='declined' THEN ' — ' || trim(_reason) ELSE '' END;
 FOR u IN SELECT DISTINCT x FROM (SELECT t.created_by x UNION SELECT public.transport_manager_user_ids(me)) s WHERE x IS NOT NULL AND x <> auth.uid() LOOP
  PERFORM public.transport_notify(u, 'vehicles_trip_' || nxt,
   CASE nxt WHEN 'accepted' THEN 'Driver accepted the duty' WHEN 'declined' THEN 'Driver cannot go: give the car to another driver' WHEN 'started' THEN 'Driver is in transit' ELSE 'Ride completed' END,
   msg, '/admin/vehicles/trips?trip=' || _trip, 'driver_trip', _trip::text);
 END LOOP;
 RETURN nxt;
END $function$

;


DROP TRIGGER IF EXISTS driver_trips_notify ON public.driver_trips;
CREATE TRIGGER driver_trips_notify AFTER INSERT OR UPDATE OF status, driver_id, vehicle_id ON public.driver_trips FOR EACH ROW EXECUTE FUNCTION public.notify_driver_trip_assigned();

REVOKE ALL ON FUNCTION public.attendance_rule_key(uuid), public._transport_ring(uuid, text, text, text), public.transport_trip_remind(uuid), public.transport_trips_unanswered_tick(),
  public.transport_track_add(jsonb), public.transport_driver_day(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transport_trip_remind(uuid), public.transport_track_add(jsonb), public.transport_driver_day(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attendance_rule_key(uuid), public._transport_ring(uuid, text, text, text), public.transport_trip_remind(uuid), public.transport_trips_unanswered_tick(),
  public.transport_track_add(jsonb), public.transport_driver_day(uuid, date) TO service_role;
DO $cron$ BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN PERFORM cron.schedule('transport-trips-unanswered', '*/5 * * * *', 'SELECT public.transport_trips_unanswered_tick()'); END IF;
END $cron$;
NOTIFY pgrst, 'reload schema';
