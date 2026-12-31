-- Flexible duty (owner 31-Dec) for NON-BILLABLE field officers, operations managers and drivers only:
-- start at any time, several parts in one day (their hours add up to the 8 regular hours), then "end or continue?".
-- OT counts only when the person said continue; no answer (4 rings, 15 minutes apart) closes the duty. 11:59 PM at the latest.
-- Also: a vehicle given to a driver for good (accept / reject), preselected in the forms.
-- Nothing already recorded changes: only a duty started after this migration gets a self_duty_days row, and only
-- those rows follow the new rules. Guards, office staff and old days keep the old calculation.

CREATE TABLE IF NOT EXISTS public.self_duty_days (
  punch_id uuid PRIMARY KEY REFERENCES public.self_attendance_punches(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  punch_date date NOT NULL,
  regular_end_at timestamptz,          -- when the regular duty is over (expected while still on duty)
  ot_from timestamptz,                 -- OT counts from here; empty = nobody said "continue"
  ot_confirmed_at timestamptz,         -- the last "yes, continuing"
  asks integer NOT NULL DEFAULT 0,     -- how often this question was asked
  last_ask_at timestamptz,
  closed_reason text,                  -- set when the system ended the duty: no_answer | midnight
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS self_duty_days_person_idx ON public.self_duty_days (candidate_id, punch_date DESC);
CREATE TABLE IF NOT EXISTS public.self_duty_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  punch_id uuid NOT NULL REFERENCES public.self_attendance_punches(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  punch_date date NOT NULL,
  start_at timestamptz NOT NULL, start_lat numeric, start_lng numeric, start_accuracy numeric, start_place text, start_photo_path text,
  end_at timestamptz, end_lat numeric, end_lng numeric, end_accuracy numeric, end_place text, end_photo_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at IS NULL OR end_at >= start_at)
);
CREATE INDEX IF NOT EXISTS self_duty_parts_punch_idx ON public.self_duty_parts (punch_id, start_at);
CREATE UNIQUE INDEX IF NOT EXISTS self_duty_parts_one_open ON public.self_duty_parts (punch_id) WHERE end_at IS NULL;
ALTER TABLE public.self_duty_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.self_duty_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.self_duty_days, public.self_duty_parts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.self_duty_days, public.self_duty_parts TO authenticated;
DROP POLICY IF EXISTS self_duty_days_read ON public.self_duty_days;
CREATE POLICY self_duty_days_read ON public.self_duty_days FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.id = punch_id AND public.current_user_can_view_self_attendance(p.candidate_id, p.unit_id)));
DROP POLICY IF EXISTS self_duty_parts_read ON public.self_duty_parts;
CREATE POLICY self_duty_parts_read ON public.self_duty_parts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.id = punch_id AND public.current_user_can_view_self_attendance(p.candidate_id, p.unit_id)));

CREATE OR REPLACE FUNCTION public._flex_person(_cid uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM candidates c WHERE c.id = _cid AND coalesce(c.non_billable, false) AND coalesce(c.is_enabled, true)
    AND c.status IN ('active', 'approved')
    AND (c.role_key IN ('field_officer', 'operations_manager') OR (c.role_key = 'transport' AND public.transport_is_driver(c.id))));
$function$;

-- The moment the regular duty is over: 8 hours of all parts together; on a normal office-hours day not before the office end.
CREATE OR REPLACE FUNCTION public._flex_regular_end(_punch uuid)
 RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r record; pol record; first_ timestamptz; day date; done interval := '0'; e timestamptz; shift_end_ timestamptz; shift_start_ timestamptz;
BEGIN
  FOR r IN SELECT * FROM self_duty_parts WHERE punch_id = _punch ORDER BY start_at LOOP
    first_ := coalesce(first_, r.start_at); day := r.punch_date;
    IF e IS NULL THEN
      IF r.end_at IS NULL OR done + (r.end_at - r.start_at) >= interval '8 hours' THEN e := r.start_at + (interval '8 hours' - done);
      ELSE done := done + (r.end_at - r.start_at); END IF;
    END IF;
  END LOOP;
  IF e IS NULL THEN RETURN NULL; END IF;
  SELECT p.shift_start, p.shift_end INTO pol FROM attendance_location_policies p
   WHERE p.role_key = (SELECT attendance_rule_key(d.candidate_id) FROM self_attendance_punches d WHERE d.id = _punch);
  IF pol.shift_start IS NOT NULL AND pol.shift_end IS NOT NULL THEN
    shift_start_ := (day + pol.shift_start) AT TIME ZONE 'Asia/Kolkata';
    shift_end_ := (day + pol.shift_end) AT TIME ZONE 'Asia/Kolkata';
    IF first_ BETWEEN shift_start_ - interval '1 hour' AND shift_start_ + interval '1 hour' THEN e := greatest(e, shift_end_); END IF;
  END IF;
  RETURN e;
END $function$;

-- Hours of a flexible day: worked = regular + ot + time after the regular end that nobody confirmed. No row = not a flexible day.
CREATE OR REPLACE FUNCTION public._flex_totals(_punch uuid, _now timestamptz DEFAULT now())
 RETURNS TABLE(worked numeric, regular numeric, ot numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT x.w / 3600, (x.w - x.after_) / 3600, x.o / 3600
    FROM self_duty_days d CROSS JOIN LATERAL (
      SELECT coalesce(sum(extract(epoch FROM q.e - q.s)), 0)::numeric w,
             coalesce(sum(CASE WHEN d.regular_end_at IS NULL THEN 0 ELSE greatest(0, extract(epoch FROM q.e - greatest(q.s, d.regular_end_at))) END), 0)::numeric after_,
             coalesce(sum(CASE WHEN d.ot_from IS NULL THEN 0 ELSE greatest(0, extract(epoch FROM q.e - greatest(q.s, d.ot_from))) END), 0)::numeric o
        FROM (SELECT p.start_at s, greatest(p.start_at, coalesce(p.end_at, _now)) e FROM self_duty_parts p WHERE p.punch_id = d.punch_id) q) x
   WHERE d.punch_id = _punch;
$function$;
-- When the running part of a duty began (a second part in the evening is not a 16-hour-old duty).
CREATE OR REPLACE FUNCTION public._duty_since(_punch uuid, _check_in timestamptz)
 RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT coalesce((SELECT p.start_at FROM self_duty_parts p WHERE p.punch_id = _punch AND p.end_at IS NULL), _check_in) $function$;

-- Turns a saved punch into a flexible day (first part = the punch itself).
CREATE OR REPLACE FUNCTION public._flex_duty_open(_punch uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE p self_attendance_punches; e timestamptz;
BEGIN
  SELECT * INTO p FROM self_attendance_punches WHERE id = _punch;
  IF p.check_in_at IS NULL OR EXISTS (SELECT 1 FROM self_duty_days d WHERE d.punch_id = _punch) THEN RETURN; END IF;
  INSERT INTO self_duty_days (punch_id, candidate_id, punch_date) VALUES (p.id, p.candidate_id, p.punch_date);
  INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, start_lat, start_lng, start_accuracy, start_place, start_photo_path,
                               end_at, end_lat, end_lng, end_accuracy, end_place, end_photo_path)
  VALUES (p.id, p.candidate_id, p.punch_date, p.check_in_at, p.check_in_lat, p.check_in_lng, p.check_in_accuracy, p.check_in_place, p.check_in_photo_path,
          greatest(p.check_in_at, p.check_out_at), p.check_out_lat, p.check_out_lng, p.check_out_accuracy, p.check_out_place, p.check_out_photo_path);
  e := _flex_regular_end(_punch);
  -- Ended before under the old rules: its hours after the regular end were already OT.
  UPDATE self_duty_days SET regular_end_at = e, ot_from = CASE WHEN p.check_out_at > e THEN e END,
         ot_confirmed_at = CASE WHEN p.check_out_at > e THEN p.check_out_at END WHERE punch_id = _punch;
END $function$;

-- Keeps the parts in step with the punch. Runs before the attendance sync (triggers fire in name order).
CREATE OR REPLACE FUNCTION public.flex_duty_on_punch()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  e timestamptz; last_ self_duty_parts;
  system_ boolean := coalesce(current_setting('app.flex_duty', true), '') = 'on';
  manager_ boolean := auth.uid() IS NOT NULL AND current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM self_duty_days d WHERE d.punch_id = NEW.id) THEN
    -- A live start only: imports, old days and corrections stay as they are.
    IF NEW.check_in_at IS NOT NULL AND NEW.check_out_at IS NULL AND (TG_OP = 'INSERT' OR OLD.check_in_at IS NULL)
       AND NEW.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND NEW.check_in_at BETWEEN now() - interval '10 minutes' AND now() + interval '1 minute'
       AND _flex_person(NEW.candidate_id) THEN PERFORM _flex_duty_open(NEW.id); END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NULL; END IF;
  IF NEW.check_in_at IS NULL THEN
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id; DELETE FROM self_duty_days WHERE punch_id = NEW.id; RETURN NULL;
  END IF;
  IF OLD.check_in_at IS DISTINCT FROM NEW.check_in_at THEN -- a manager corrected the start
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id AND end_at <= NEW.check_in_at;
    IF NOT EXISTS (SELECT 1 FROM self_duty_parts WHERE punch_id = NEW.id) THEN
      INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, end_at) VALUES (NEW.id, NEW.candidate_id, NEW.punch_date, NEW.check_in_at, greatest(NEW.check_in_at, NEW.check_out_at));
    END IF;
    UPDATE self_duty_parts SET start_at = NEW.check_in_at WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at LIMIT 1);
  END IF;
  IF OLD.check_out_at IS DISTINCT FROM NEW.check_out_at THEN
    IF NEW.check_out_at IS NOT NULL THEN
      DELETE FROM self_duty_parts x WHERE x.punch_id = NEW.id AND x.start_at >= NEW.check_out_at
         AND EXISTS (SELECT 1 FROM self_duty_parts y WHERE y.punch_id = NEW.id AND y.start_at < x.start_at);
      SELECT * INTO last_ FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1;
      UPDATE self_duty_parts SET end_at = greatest(start_at, NEW.check_out_at), end_lat = NEW.check_out_lat, end_lng = NEW.check_out_lng,
             end_accuracy = NEW.check_out_accuracy, end_place = NEW.check_out_place, end_photo_path = NEW.check_out_photo_path WHERE id = last_.id;
    ELSIF NOT system_ THEN -- a manager opened the day again
      UPDATE self_duty_parts SET end_at = NULL WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1);
    END IF;
  END IF;
  e := _flex_regular_end(NEW.id);
  UPDATE self_duty_days d SET regular_end_at = e, asks = 0, last_ask_at = NULL, updated_at = now(),
         closed_reason = CASE WHEN system_ THEN d.closed_reason END,
         -- A time a manager wrote is confirmed; otherwise OT stays only where the person confirmed it.
         ot_from = CASE WHEN e IS NULL THEN NULL WHEN manager_ AND NEW.check_out_at > e THEN e WHEN d.ot_from IS NULL THEN NULL ELSE greatest(d.ot_from, e) END,
         ot_confirmed_at = CASE WHEN manager_ AND NEW.check_out_at > e THEN NEW.check_out_at ELSE d.ot_confirmed_at END
   WHERE d.punch_id = NEW.id;
  RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS a_flex_duty_parts ON public.self_attendance_punches;
CREATE TRIGGER a_flex_duty_parts AFTER INSERT OR UPDATE OF check_in_at, check_out_at ON public.self_attendance_punches
  FOR EACH ROW EXECUTE FUNCTION public.flex_duty_on_punch();

-- When the next question is due: the regular end, then one hour after the last "continue".
CREATE OR REPLACE FUNCTION public._flex_ask_due(d public.self_duty_days)
 RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$ SELECT CASE WHEN d.ot_from IS NULL THEN d.regular_end_at ELSE d.ot_confirmed_at + interval '1 hour' END $function$;

CREATE OR REPLACE FUNCTION public.flex_duty_tick(_now timestamptz DEFAULT now())
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE d self_duty_days; due timestamptz; last_minute timestamptz; close_at timestamptz; why text; who uuid; asked int := 0; closed int := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(31122026, 2) THEN RETURN jsonb_build_object('skipped', true); END IF;
  FOR d IN SELECT x.* FROM self_duty_days x JOIN self_attendance_punches p ON p.id = x.punch_id
            WHERE p.check_out_at IS NULL AND x.punch_date >= (_now AT TIME ZONE 'Asia/Kolkata')::date - 7 LOOP
    BEGIN
      due := _flex_ask_due(d);
      last_minute := (d.punch_date + time '23:59') AT TIME ZONE 'Asia/Kolkata';
      close_at := NULL;
      IF _now >= last_minute THEN
        why := 'midnight';
        close_at := CASE WHEN d.ot_from IS NULL THEN least(coalesce(d.regular_end_at, last_minute), last_minute)
                         WHEN d.asks > 0 THEN least(d.ot_confirmed_at, last_minute) ELSE last_minute END;
      ELSIF d.asks >= 4 AND _now >= d.last_ask_at + interval '14 minutes 50 seconds' THEN
        why := 'no_answer';
        close_at := CASE WHEN d.ot_from IS NULL THEN d.regular_end_at ELSE d.ot_confirmed_at END;
      END IF;
      who := get_user_id_by_candidate(d.candidate_id);
      IF close_at IS NOT NULL THEN
        PERFORM set_config('app.flex_duty', 'on', true);
        UPDATE self_duty_days SET closed_reason = why WHERE punch_id = d.punch_id;
        UPDATE self_attendance_punches SET check_out_at = greatest(close_at, _duty_since(id, check_in_at)),
               check_out_lat = NULL, check_out_lng = NULL, check_out_accuracy = NULL, check_out_place = NULL, check_out_photo_path = NULL
         WHERE id = d.punch_id AND check_out_at IS NULL;
        PERFORM set_config('app.flex_duty', '', true);
        PERFORM transport_notify(who, 'own_duty_closed', 'Your duty was closed',
          'Duty ended at ' || to_char(close_at AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI AM')
            || CASE WHEN why = 'midnight' THEN ' (the day is over).' ELSE ' because there was no answer. Time after it is not counted.' END
            || ' / आपकी ड्यूटी बंद कर दी गई है', '/admin/my-attendance', 'self_attendance_punches', d.punch_id::text);
        closed := closed + 1;
      ELSIF _now >= due AND d.asks < 4 AND (d.last_ask_at IS NULL OR _now >= d.last_ask_at + interval '14 minutes 50 seconds') THEN
        UPDATE self_duty_days SET asks = asks + 1, last_ask_at = _now, updated_at = now() WHERE punch_id = d.punch_id;
        PERFORM _transport_ring(who, CASE WHEN d.ot_from IS NULL THEN 'Duty time is over: end or continue?' ELSE 'Still on overtime?' END,
          CASE WHEN d.ot_from IS NULL THEN 'No answer = duty ends without OT' ELSE 'No answer = OT stops at ' || to_char(d.ot_confirmed_at AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI AM') END
            || ' · ड्यूटी खत्म करें या जारी रखें?', '/admin/dashboard?ring=end');
        asked := asked + 1;
      END IF;
    EXCEPTION WHEN others THEN
      PERFORM set_config('app.flex_duty', '', true);
      -- one person never stops the others
      RAISE WARNING 'flexible duty %: %', d.punch_id, SQLERRM; END;
  END LOOP;
  RETURN jsonb_build_object('asked', asked, 'closed', closed);
END $function$;

-- What the app shows. NULL = not a flexible person (or an old-style day): the app keeps its old behaviour.
CREATE OR REPLACE FUNCTION public.my_flex_duty()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); p self_attendance_punches; d self_duty_days; t record; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF me IS NULL OR NOT _flex_person(me) THEN RETURN NULL; END IF;
  SELECT * INTO p FROM self_attendance_punches x WHERE x.candidate_id = me AND x.punch_date = today AND x.check_in_at IS NOT NULL;
  SELECT * INTO d FROM self_duty_days x WHERE x.punch_id = p.id;
  SELECT * INTO t FROM _flex_totals(p.id);
  RETURN jsonb_build_object('punch_id', p.id, 'tracked', d.punch_id IS NOT NULL, 'can_start_again', p.id IS NOT NULL AND p.check_out_at IS NOT NULL,
    'on_duty', p.id IS NOT NULL AND p.check_out_at IS NULL,
    'done_ms', (SELECT coalesce(sum(extract(epoch FROM x.end_at - x.start_at)) * 1000, 0)::bigint FROM self_duty_parts x WHERE x.punch_id = p.id AND x.end_at IS NOT NULL),
    'part_start', (SELECT x.start_at FROM self_duty_parts x WHERE x.punch_id = p.id AND x.end_at IS NULL),
    'regular_end_at', d.regular_end_at, 'ot_from', d.ot_from, 'ot_confirmed_at', d.ot_confirmed_at,
    'ask_due_at', CASE WHEN p.check_out_at IS NULL THEN _flex_ask_due(d) END, 'asks', d.asks, 'closed_reason', d.closed_reason,
    'ot_ms', (coalesce(t.ot, 0) * 3600000)::bigint,
    'parts', coalesce((SELECT jsonb_agg(jsonb_build_object('start', x.start_at, 'end', x.end_at) ORDER BY x.start_at) FROM self_duty_parts x WHERE x.punch_id = p.id), '[]'));
END $function$;

CREATE OR REPLACE FUNCTION public._flex_continue(_punch uuid, _now timestamptz)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE d self_duty_days;
BEGIN
  SELECT x.* INTO d FROM self_duty_days x JOIN self_attendance_punches p ON p.id = x.punch_id AND p.check_out_at IS NULL WHERE x.punch_id = _punch FOR UPDATE OF x;
  IF d.punch_id IS NULL THEN RAISE EXCEPTION 'Your duty is already closed. Press Start again to work more.' USING ERRCODE = 'P0001'; END IF;
  IF d.regular_end_at IS NULL OR _now < d.regular_end_at THEN RETURN; END IF; -- nothing to confirm yet
  UPDATE self_duty_days SET ot_from = coalesce(ot_from, regular_end_at), ot_confirmed_at = _now, asks = 0, last_ask_at = NULL, updated_at = now() WHERE punch_id = _punch;
END $function$;
CREATE OR REPLACE FUNCTION public.flex_duty_continue()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); id_ uuid;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  SELECT id INTO id_ FROM self_attendance_punches WHERE candidate_id = me AND punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date;
  PERFORM _flex_continue(id_, now());
  RETURN my_flex_duty();
END $function$;

CREATE OR REPLACE FUNCTION public.duty_start_again(_lat numeric DEFAULT NULL, _lng numeric DEFAULT NULL, _accuracy numeric DEFAULT NULL, _photo text DEFAULT NULL, _place text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); p self_attendance_punches; r record; u record; d self_duty_days; e timestamptz; w numeric;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  IF NOT _flex_person(me) THEN RAISE EXCEPTION 'Your duty today is already completed.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO p FROM self_attendance_punches WHERE candidate_id = me AND punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date FOR UPDATE;
  IF p.check_in_at IS NULL THEN RAISE EXCEPTION 'Press Start duty first.' USING ERRCODE = 'P0001'; END IF;
  IF p.check_out_at IS NULL THEN RETURN my_flex_duty(); END IF; -- a second tap
  IF (now() AT TIME ZONE 'Asia/Kolkata')::time >= '23:59' THEN RAISE EXCEPTION 'The day is over. Start your duty after midnight.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM attendance_sheets s WHERE s.unit_id = p.unit_id AND p.punch_date BETWEEN s.period_start AND s.period_end
              AND s.status = 'approved' AND coalesce(s.amendment_status, 'none') <> 'open') THEN
    RAISE EXCEPTION 'Today''s attendance is already approved. Please call your manager.' USING ERRCODE = 'P0001'; END IF;
  -- Same proof as Start duty: the photo and the place.
  SELECT * INTO r FROM attendance_location_rule_for(me);
  IF coalesce(r.require_selfie, true) AND NOT own_photo_exists('attendance-selfies', _photo, me) THEN
    RAISE EXCEPTION 'A face photo is required to start duty. Take the photo and try again.' USING ERRCODE = 'P0001'; END IF;
  IF r.mode <> 'anywhere' AND p.unit_id IS NOT NULL
     AND NOT (office_network_person(me) AND request_client_ip() IS NOT NULL AND ip_on_office_network(request_client_ip(), p.unit_id)) THEN
    IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required to mark attendance.' USING ERRCODE = 'P0001'; END IF;
    SELECT x.name, x.latitude::double precision lat, x.longitude::double precision lng INTO u FROM units x WHERE x.id = p.unit_id;
    IF u.lat IS NOT NULL AND u.lng IS NOT NULL AND geo_distance_m(_lat, _lng, u.lat, u.lng) > site_radius_m(p.unit_id, r.radius_m) THEN
      RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(geo_distance_m(_lat, _lng, u.lat, u.lng)), u.name, site_radius_m(p.unit_id, r.radius_m) USING ERRCODE = 'P0001';
    END IF;
  END IF;

  PERFORM _flex_duty_open(p.id); -- the first part was still an old-style day
  e := _flex_regular_end(p.id);
  SELECT t.worked INTO w FROM _flex_totals(p.id) t;
  INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, start_lat, start_lng, start_accuracy, start_place, start_photo_path)
  VALUES (p.id, me, p.punch_date, now(), _lat, _lng, _accuracy, left(_place, 300), _photo);
  -- The 8 hours are done: starting again is itself the "yes" to overtime.
  IF w >= 8 AND e IS NOT NULL THEN
    UPDATE self_duty_days SET ot_from = coalesce(ot_from, greatest(now(), e)), ot_confirmed_at = greatest(now(), e) WHERE punch_id = p.id;
  END IF;
  PERFORM set_config('app.flex_duty', 'on', true);
  UPDATE self_attendance_punches SET check_out_at = NULL, check_out_lat = NULL, check_out_lng = NULL, check_out_accuracy = NULL, check_out_place = NULL,
         check_out_photo_path = NULL, check_out_face_verified = false, check_out_via_network = false, check_out_ip = NULL WHERE id = p.id;
  UPDATE self_duty_days SET closed_reason = NULL WHERE punch_id = p.id;
  PERFORM set_config('app.flex_duty', '', true);
  UPDATE attendance_entries SET code = 'P', updated_at = now()
   WHERE candidate_id = me AND unit_id = p.unit_id AND entry_date = p.punch_date AND code IN ('A', 'HD'); -- on duty again; the real mark is written at the end
  RETURN my_flex_duty();
END $function$;

-- ------------------------------------------------------------ A vehicle given to a driver for good
CREATE TABLE IF NOT EXISTS public.driver_vehicle_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  vehicle_number text NOT NULL, vehicle_name text, -- as given: a driver cannot read the vehicle list before accepting
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  reason text, assigned_by uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(), answered_at timestamptz, ended_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS driver_vehicle_one_per_driver ON public.driver_vehicle_assignments (driver_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS driver_vehicle_one_driver ON public.driver_vehicle_assignments (vehicle_id) WHERE ended_at IS NULL AND status <> 'declined';
ALTER TABLE public.driver_vehicle_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_vehicle_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.driver_vehicle_assignments TO authenticated;
DROP POLICY IF EXISTS driver_vehicle_read ON public.driver_vehicle_assignments;
CREATE POLICY driver_vehicle_read ON public.driver_vehicle_assignments FOR SELECT TO authenticated
  USING (driver_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_module_access('vehicles', 'view')));

CREATE OR REPLACE FUNCTION public.driver_vehicle_assign(_driver uuid, _vehicle uuid DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE cur driver_vehicle_assignments; other text; plate text; name_ text; id_ uuid; who uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin_user() OR current_user_has_permission('vehicles', 'trips', 'edit')) THEN
    RAISE EXCEPTION 'You cannot assign vehicles.' USING ERRCODE = '42501'; END IF;
  IF _vehicle IS NOT NULL AND NOT transport_is_driver(_driver) THEN RAISE EXCEPTION 'Choose an active driver.' USING ERRCODE = 'P0001'; END IF;
  who := get_user_id_by_candidate(_driver);
  SELECT * INTO cur FROM driver_vehicle_assignments WHERE driver_id = _driver AND ended_at IS NULL FOR UPDATE;
  IF cur.vehicle_id = _vehicle AND cur.status <> 'declined' THEN RETURN cur.id; END IF;
  IF _vehicle IS NOT NULL THEN
    SELECT vehicle_number, name INTO plate, name_ FROM vehicles WHERE id = _vehicle AND enabled IS NOT FALSE;
    IF plate IS NULL THEN RAISE EXCEPTION 'This vehicle is not in use.' USING ERRCODE = 'P0001'; END IF;
    SELECT c.full_name INTO other FROM driver_vehicle_assignments a JOIN candidates c ON c.id = a.driver_id
     WHERE a.vehicle_id = _vehicle AND a.ended_at IS NULL AND a.status <> 'declined' AND a.driver_id <> _driver;
    IF other IS NOT NULL THEN RAISE EXCEPTION '% is already given to %. Remove it there first.', plate, other USING ERRCODE = 'P0001'; END IF;
  END IF;
  UPDATE driver_vehicle_assignments SET ended_at = now() WHERE id = cur.id;
  IF _vehicle IS NULL THEN
    IF cur.id IS NOT NULL AND cur.status <> 'declined' THEN
      PERFORM transport_notify(who, 'own_vehicle', 'Vehicle taken back', (SELECT vehicle_number FROM vehicles WHERE id = cur.vehicle_id) || ' is no longer your vehicle / यह गाड़ी अब आपके पास नहीं है', '/admin/dashboard', 'driver_vehicle_assignments', cur.id::text);
    END IF;
    RETURN NULL;
  END IF;
  INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, vehicle_number, vehicle_name, assigned_by) VALUES (_driver, _vehicle, plate, name_, current_user_candidate_id()) RETURNING id INTO id_;
  PERFORM transport_notify(who, 'own_vehicle', 'New vehicle for you: ' || plate, 'Please accept or reject / कृपया स्वीकार या मना करें', '/admin/dashboard', 'driver_vehicle_assignments', id_::text);
  PERFORM _transport_ring(who, 'New vehicle for you: ' || plate, 'Please accept or reject / कृपया स्वीकार या मना करें', '/admin/dashboard?duty=' || id_);
  RETURN id_;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_vehicle_answer(_id uuid, _accept boolean, _reason text DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE a driver_vehicle_assignments; me uuid := current_user_candidate_id(); plate text; name_ text; u uuid;
BEGIN
  SELECT * INTO a FROM driver_vehicle_assignments WHERE id = _id AND driver_id = me AND ended_at IS NULL FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'This vehicle is no longer given to you.' USING ERRCODE = 'P0001'; END IF;
  IF a.status <> 'pending' THEN RETURN; END IF;
  IF NOT _accept AND btrim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Please say why.' USING ERRCODE = 'P0001'; END IF;
  UPDATE driver_vehicle_assignments SET status = CASE WHEN _accept THEN 'accepted' ELSE 'declined' END, answered_at = now(),
         reason = CASE WHEN _accept THEN NULL ELSE left(btrim(_reason), 300) END WHERE id = _id;
  SELECT vehicle_number INTO plate FROM vehicles WHERE id = a.vehicle_id;
  SELECT full_name INTO name_ FROM candidates WHERE id = me;
  FOR u IN SELECT transport_manager_user_ids(me) UNION SELECT get_user_id_by_candidate(a.assigned_by) LOOP
    PERFORM transport_notify(u, 'vehicles_assignment', name_ || CASE WHEN _accept THEN ' accepted ' ELSE ' rejected ' END || plate,
      CASE WHEN _accept THEN 'The vehicle is now with the driver.' ELSE left(btrim(_reason), 300) END, '/admin/vehicles/drivers', 'driver_vehicle_assignments', _id::text);
  END LOOP;
END $function$;

-- ------------------------------------------------------------ Small changes inside existing functions.
-- Edited in place so that nothing else in them changes; stops the migration when the expected text is not there.
CREATE FUNCTION pg_temp.swap(_fn text, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE src text := pg_get_functiondef(_fn::regproc);
BEGIN
  IF position(_new IN src) > 0 THEN RETURN; END IF;
  IF position(_old IN src) = 0 THEN RAISE EXCEPTION 'flexible duty: % has changed, expected: %', _fn, _old; END IF;
  EXECUTE replace(src, _old, _new);
END $$;

-- Attendance: the parts decide the hours of a flexible day. Regular 8 h = P, 4 h = HD, else A; ot_hours stays OT days in half steps.
SELECT pg_temp.swap('public.sync_self_punch_to_attendance_entry',
$a$    IF _hours >= _shift THEN
      _code := 'P';$a$,
$b$    IF EXISTS (SELECT 1 FROM public.self_duty_days f WHERE f.punch_id = NEW.id) THEN
      -- Flexible duty: all parts together; OT only where the person said "continue".
      _shift := 8;
      SELECT CASE WHEN f.regular + 1.0 / 60 >= 8 THEN 8 + f.ot ELSE f.regular + 1.0 / 60 END INTO _hours FROM public._flex_totals(NEW.id) f;
    END IF;
    IF _hours >= _shift THEN
      _code := 'P';$b$);
SELECT pg_temp.swap('public.self_punch_proof_rules',
$a$BEGIN
  IF public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id$a$,
$b$BEGIN
  IF current_setting('app.flex_duty', true) = 'on' THEN RETURN NEW; END IF; -- duty_start_again checked its own proof
  IF public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id$b$);
SELECT pg_temp.swap('public._regular_duty_open', $a$p.check_in_at > now() - interval '18 hours'$a$, $b$public._duty_since(p.id, p.check_in_at) > now() - interval '18 hours'$b$);
SELECT pg_temp.swap('public._control_room_duties', $a$now() - p.check_in_at <= interval '16 hours'$a$, $b$now() - public._duty_since(p.id, p.check_in_at) <= interval '16 hours'$b$);
SELECT pg_temp.swap('public.attendance_person_month', $a$now() - p.check_in_at <= interval '16 hours'$a$, $b$now() - public._duty_since(p.id, p.check_in_at) <= interval '16 hours'$b$);
SELECT pg_temp.swap('public.attendance_person_month', $a$      round((extract(epoch FROM (coalesce(r.check_out_at, CASE WHEN r.is_on_duty THEN now() END) - r.check_in_at)) / 3600)::numeric, 2) hours,$a$,
$b$      coalesce((SELECT round(f.worked, 2) FROM public._flex_totals(r.id) f), round((extract(epoch FROM (coalesce(r.check_out_at, CASE WHEN r.is_on_duty THEN now() END) - r.check_in_at)) / 3600)::numeric, 2)) hours,$b$);
SELECT pg_temp.swap('public.attendance_person_month', $a$      'ot_hours', CASE WHEN s.hours IS NULL THEN NULL$a$,
$b$      'ot_hours', CASE WHEN s.hours IS NULL THEN NULL
        WHEN EXISTS (SELECT 1 FROM public.self_duty_days f WHERE f.punch_id = s.id) THEN (SELECT round(f.ot, 2) FROM public._flex_totals(s.id) f)$b$);
SELECT pg_temp.swap('public.attendance_person_month', $a$      'ot_days', s.ot_days, $a$,
$b$      'parts', (SELECT jsonb_agg(jsonb_build_object('start', x.start_at, 'end', x.end_at) ORDER BY x.start_at) FROM public.self_duty_parts x WHERE x.punch_id = s.id HAVING count(*) > 1),
      'ot_days', s.ot_days, $b$);
SELECT pg_temp.swap('public.staff_attendance_day', $a$now() - p.check_in_at <= interval '16 hours'$a$, $b$now() - public._duty_since(p.id, p.check_in_at) <= interval '16 hours'$b$);
SELECT pg_temp.swap('public.staff_attendance_day', $a$  SELECT r.*, p.unit_id punch_unit_id,$a$, $b$  SELECT r.*, p.id punch_id, p.unit_id punch_unit_id,$b$);
SELECT pg_temp.swap('public.staff_attendance_day', $a$    round((extract(epoch FROM (coalesce(j.check_out_at, CASE WHEN j.on_duty THEN now() END) - j.check_in_at)) / 3600)::numeric, 2) hours$a$,
$b$    coalesce((SELECT round(f.worked, 2) FROM public._flex_totals(j.punch_id) f), round((extract(epoch FROM (coalesce(j.check_out_at, CASE WHEN j.on_duty THEN now() END) - j.check_in_at)) / 3600)::numeric, 2)) hours$b$);
SELECT pg_temp.swap('public.staff_attendance_day', $a$  SELECT p.*, CASE WHEN p.hours IS NULL THEN NULL$a$,
$b$  SELECT p.*, CASE WHEN p.hours IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.self_duty_days f WHERE f.punch_id = p.punch_id) THEN (SELECT round(f.ot, 2) FROM public._flex_totals(p.punch_id) f)$b$);
SELECT pg_temp.swap('public.duty_track_start', $a$AND check_in_at > now() - interval '16 hours'$a$, $b$AND public._duty_since(id, check_in_at) > now() - interval '16 hours'$b$);
SELECT pg_temp.swap('public.duty_track_start', $a$p.check_in_at + interval '16 hours')::bigint$a$, $b$public._duty_since(p.id, p.check_in_at) + interval '16 hours')::bigint$b$);
SELECT pg_temp.swap('public.duty_track_push', $a$s.check_in_at + interval '16 hours'$a$, $b$public._duty_since(s.punch_id, s.check_in_at) + interval '16 hours'$b$);
-- A flexible day has its own questions (flex_duty_tick); nobody who already worked today is called to "start duty".
SELECT pg_temp.swap('public.duty_rings_tick', $a$        IF due > p.check_in_at AND now() >= due$a$,
$b$        IF EXISTS (SELECT 1 FROM self_duty_days f WHERE f.candidate_id = c.id AND f.punch_date = (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::date) THEN due := NULL; END IF;
        IF due > p.check_in_at AND now() >= due$b$);
SELECT pg_temp.swap('public.duty_rings_tick', $a$          CONTINUE WHEN _duty_ring_day_off($a$,
$b$          CONTINUE WHEN EXISTS (SELECT 1 FROM self_duty_days f WHERE f.candidate_id = c.id AND f.punch_date = day);
          CONTINUE WHEN _duty_ring_day_off($b$);
SELECT pg_temp.swap('public.transport_driver_vehicle_ok', $a$  OR EXISTS (SELECT 1 FROM driver_trips t$a$,
$b$  OR EXISTS (SELECT 1 FROM driver_vehicle_assignments a WHERE a.driver_id = _cid AND a.vehicle_id = _vehicle AND a.ended_at IS NULL AND a.status = 'accepted')
  OR EXISTS (SELECT 1 FROM driver_trips t$b$);
SELECT pg_temp.swap('public.transport_my_vehicles', $a$   'on_my_trip', m.vehicle_id IS NOT NULL,$a$,
$b$   'on_my_trip', m.vehicle_id IS NOT NULL,
   'is_mine', EXISTS (SELECT 1 FROM driver_vehicle_assignments a, me WHERE a.driver_id = me.cid AND a.vehicle_id = v.id AND a.ended_at IS NULL AND a.status = 'accepted'),$b$);

REVOKE ALL ON FUNCTION public._flex_person(uuid), public._flex_regular_end(uuid), public._flex_totals(uuid, timestamptz), public._duty_since(uuid, timestamptz), public._flex_duty_open(uuid),
  public.flex_duty_on_punch(), public._flex_ask_due(public.self_duty_days), public.flex_duty_tick(timestamptz), public._flex_continue(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_flex_duty(), public.flex_duty_continue(), public.duty_start_again(numeric, numeric, numeric, text, text),
  public.driver_vehicle_assign(uuid, uuid), public.driver_vehicle_answer(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_flex_duty(), public.flex_duty_continue(), public.duty_start_again(numeric, numeric, numeric, text, text),
  public.driver_vehicle_assign(uuid, uuid), public.driver_vehicle_answer(uuid, boolean, text) TO authenticated;

DO $do$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('flex-duty-tick', '* * * * *', 'SELECT public.flex_duty_tick();');
  END IF;
END $do$;
