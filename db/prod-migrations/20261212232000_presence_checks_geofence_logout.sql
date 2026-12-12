-- 20261212232000_presence_checks_geofence_logout.sql
--
-- A. Log out follows the same geofence as log in.
--    enforce_attendance_location_rule (20260925170000) gates check-in on the server: the
--    person's rule (attendance_location_rule_for: person override > role policy > default),
--    the allowed radius and "save new site locations". Check-out had no server check, so a
--    guard could log out from home. New BEFORE UPDATE OF check_out_at trigger applies the
--    same rule to the site of the punch: 'anywhere' (field officers / personal exemptions)
--    passes, sites without coordinates learn them when capture is on, otherwise the
--    check-out location must be inside the radius. Only self check-outs are gated (same
--    test as check-in: current_user_candidate_id() = candidate), so admin corrections and
--    server jobs (HR HO auto-checkout) are unchanged.
--
-- B. Random presence checks.
--    * presence_check_settings: one default row (unit_id NULL) + optional per-site rows,
--      edited from Radar > Attendance Rules through presence_check_save_settings (edit =
--      Access Control field_sense::day_patrol Edit, else field_sense module Edit).
--    * When a guard logs in, presence_checks_schedule picks N random times inside the
--      expected shift (log-in time .. log-in + self_punch_shift_hours), at least
--      min_gap_minutes after log-in and before shift end, one per equal slot with a 15%
--      margin each side (mirror of src/lib/presence-check-schedule.ts, unit-tested).
--      Applies to frontline people (not office roles) whose location rule is not 'anywhere'.
--    * pg_cron 'presence-checks-tick' (every 2 min): due -> pending + alert (notification +
--      ringing push), reminders every reminder_interval_minutes up to max_reminders, then
--      response_window_minutes after the last alert -> missed + reporting manager / site
--      supervisors notified. Pushes are queued in presence_check_pushes and delivered by
--      the app endpoint /api/public/hooks/presence-checks (called with net.http_post and a
--      key kept in presence_check_dispatch_config, same pattern as finance-refresh).
--    * Guards answer through presence_check_respond (selfie path + GPS); the server checks
--      ownership/open window and computes the distance from the site -> passed / outside
--      (outside also notifies supervisors). my_open_presence_checks() lists what a guard
--      must answer now (never future times). presence_checks_list() is the scoped
--      supervisor list (attendance view or Radar day patrol view, unit reach =
--      attendance::all_units, else mapped units / reporting line).
--
-- The feature ships switched OFF (default row enabled = false): turn it on in
-- Radar > Attendance Rules > Presence checks after the app release is live.
--
-- VERIFY AFTER APPLYING:
--   SELECT * FROM public.presence_check_settings;              -- one default row
--   SELECT jobname, schedule FROM cron.job WHERE jobname = 'presence-checks-tick';
--   SELECT public.presence_check_pick_times(now(), now() + interval '8 hours', 2, 60);
--   Guard logs out 2 km from site -> "You are 2000 m from <site>..." error.

BEGIN;

-- ---------------------------------------------------------------------------
-- A. Geofenced log out
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_attendance_checkout_location_rule()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  u record;
  _unit uuid;
  _dist double precision;
BEGIN
  IF NEW.check_out_at IS NULL OR NEW.check_out_at IS NOT DISTINCT FROM OLD.check_out_at THEN
    RETURN NEW;
  END IF;
  -- Only self check-outs are gated; admin corrections and server jobs pass through.
  IF public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id THEN
    RETURN NEW;
  END IF;

  SELECT * INTO r FROM public.attendance_location_rule_for(NEW.candidate_id);
  IF r.mode = 'anywhere' THEN
    RETURN NEW;
  END IF;

  IF NEW.check_out_lat IS NULL OR NEW.check_out_lng IS NULL THEN
    RAISE EXCEPTION 'Location is required to log out.' USING ERRCODE = 'P0001';
  END IF;

  _unit := NEW.unit_id;
  IF _unit IS NULL AND r.mode = 'home_unit' THEN
    SELECT c.unit_id INTO _unit FROM public.candidates c WHERE c.id = NEW.candidate_id;
  END IF;
  IF _unit IS NULL THEN
    RETURN NEW; -- old punch without a site: nothing to compare against
  END IF;

  SELECT x.id, x.name, x.latitude::double precision AS lat, x.longitude::double precision AS lng
    INTO u FROM public.units x WHERE x.id = _unit;
  IF u.id IS NULL THEN
    RETURN NEW;
  END IF;

  IF u.lat IS NULL OR u.lng IS NULL THEN
    IF r.capture_missing_coords THEN
      PERFORM public.capture_unit_coordinates(u.id, NEW.check_out_lat, NEW.check_out_lng, 'self_attendance', auth.uid());
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name USING ERRCODE = 'P0001';
  END IF;

  _dist := public.geo_distance_m(NEW.check_out_lat, NEW.check_out_lng, u.lat, u.lng);
  IF _dist > r.radius_m THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m of the site to log out.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_attendance_checkout_location_rule() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_attendance_checkout_location_trigger ON public.self_attendance_punches;
CREATE TRIGGER enforce_attendance_checkout_location_trigger
  BEFORE UPDATE OF check_out_at ON public.self_attendance_punches
  FOR EACH ROW EXECUTE FUNCTION public.enforce_attendance_checkout_location_rule();

-- ---------------------------------------------------------------------------
-- B1. Settings (default row + optional per-site rows)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.presence_check_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid UNIQUE REFERENCES public.units(id) ON DELETE CASCADE, -- NULL = default for every site
  enabled boolean NOT NULL DEFAULT false,
  checks_per_shift integer NOT NULL DEFAULT 2 CHECK (checks_per_shift BETWEEN 0 AND 3),
  min_gap_minutes integer NOT NULL DEFAULT 60 CHECK (min_gap_minutes BETWEEN 0 AND 360),
  response_window_minutes integer NOT NULL DEFAULT 15 CHECK (response_window_minutes BETWEEN 5 AND 120),
  reminder_interval_minutes integer NOT NULL DEFAULT 15 CHECK (reminder_interval_minutes BETWEEN 5 AND 120),
  max_reminders integer NOT NULL DEFAULT 2 CHECK (max_reminders BETWEEN 0 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS presence_check_settings_one_default
  ON public.presence_check_settings ((unit_id IS NULL)) WHERE unit_id IS NULL;
COMMENT ON TABLE public.presence_check_settings IS
  'Random presence checks (Radar > Attendance Rules). unit_id NULL = default; a site row overrides it completely.';

INSERT INTO public.presence_check_settings (unit_id, enabled)
SELECT NULL, false
WHERE NOT EXISTS (SELECT 1 FROM public.presence_check_settings WHERE unit_id IS NULL);

ALTER TABLE public.presence_check_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.presence_check_settings FROM anon, authenticated;
GRANT SELECT ON public.presence_check_settings TO authenticated;
GRANT ALL ON public.presence_check_settings TO service_role;
DROP POLICY IF EXISTS presence_check_settings_read ON public.presence_check_settings;
CREATE POLICY presence_check_settings_read ON public.presence_check_settings
  FOR SELECT TO authenticated USING (true);
-- Writes only through presence_check_save_settings / presence_check_delete_site_settings.

DROP TRIGGER IF EXISTS zz_audit ON public.presence_check_settings;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.presence_check_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Presence Checks');

-- Effective settings for a site: the site row, else the default row, else built-in defaults.
CREATE OR REPLACE FUNCTION public.presence_check_settings_for(_unit uuid)
RETURNS TABLE(enabled boolean, checks_per_shift integer, min_gap_minutes integer, response_window_minutes integer,
              reminder_interval_minutes integer, max_reminders integer, source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.enabled, x.checks_per_shift, x.min_gap_minutes, x.response_window_minutes,
         x.reminder_interval_minutes, x.max_reminders, x.source
  FROM (
    SELECT s.enabled, s.checks_per_shift, s.min_gap_minutes, s.response_window_minutes,
           s.reminder_interval_minutes, s.max_reminders, 'site'::text AS source, 1 AS rank
      FROM public.presence_check_settings s WHERE _unit IS NOT NULL AND s.unit_id = _unit
    UNION ALL
    SELECT s.enabled, s.checks_per_shift, s.min_gap_minutes, s.response_window_minutes,
           s.reminder_interval_minutes, s.max_reminders, 'default', 2
      FROM public.presence_check_settings s WHERE s.unit_id IS NULL
    UNION ALL
    SELECT false, 2, 60, 15, 15, 2, 'built_in', 3
  ) x
  ORDER BY x.rank
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.presence_check_settings_for(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_check_settings_for(uuid) TO authenticated, service_role;

-- Edit = Access Control field_sense::day_patrol Edit (explicit row wins), else field_sense module Edit.
CREATE OR REPLACE FUNCTION public.current_user_can_edit_presence_checks()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.is_admin_user(), false)
      OR coalesce(public.current_user_explicit_permission('field_sense', 'day_patrol', 'edit'),
                  public.current_user_explicit_permission('field_sense', '', 'edit'),
                  false);
$$;
REVOKE ALL ON FUNCTION public.current_user_can_edit_presence_checks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_edit_presence_checks() TO authenticated;

CREATE OR REPLACE FUNCTION public.presence_check_save_settings(
  _unit uuid,
  _enabled boolean,
  _checks_per_shift integer,
  _min_gap_minutes integer,
  _response_window_minutes integer,
  _reminder_interval_minutes integer,
  _max_reminders integer)
RETURNS public.presence_check_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _row public.presence_check_settings;
BEGIN
  IF NOT public.current_user_can_edit_presence_checks() THEN
    RAISE EXCEPTION 'You do not have permission to change presence check settings.' USING ERRCODE = '42501';
  END IF;
  IF _unit IS NULL THEN
    UPDATE public.presence_check_settings SET
      enabled = coalesce(_enabled, false), checks_per_shift = _checks_per_shift, min_gap_minutes = _min_gap_minutes,
      response_window_minutes = _response_window_minutes, reminder_interval_minutes = _reminder_interval_minutes,
      max_reminders = _max_reminders, updated_at = now(), updated_by = auth.uid()
    WHERE unit_id IS NULL RETURNING * INTO _row;
    IF _row.id IS NULL THEN
      INSERT INTO public.presence_check_settings (unit_id, enabled, checks_per_shift, min_gap_minutes,
        response_window_minutes, reminder_interval_minutes, max_reminders, updated_by)
      VALUES (NULL, coalesce(_enabled, false), _checks_per_shift, _min_gap_minutes, _response_window_minutes,
        _reminder_interval_minutes, _max_reminders, auth.uid())
      RETURNING * INTO _row;
    END IF;
  ELSE
    INSERT INTO public.presence_check_settings (unit_id, enabled, checks_per_shift, min_gap_minutes,
      response_window_minutes, reminder_interval_minutes, max_reminders, updated_by)
    VALUES (_unit, coalesce(_enabled, false), _checks_per_shift, _min_gap_minutes, _response_window_minutes,
      _reminder_interval_minutes, _max_reminders, auth.uid())
    ON CONFLICT (unit_id) DO UPDATE SET
      enabled = EXCLUDED.enabled, checks_per_shift = EXCLUDED.checks_per_shift, min_gap_minutes = EXCLUDED.min_gap_minutes,
      response_window_minutes = EXCLUDED.response_window_minutes, reminder_interval_minutes = EXCLUDED.reminder_interval_minutes,
      max_reminders = EXCLUDED.max_reminders, updated_at = now(), updated_by = auth.uid()
    RETURNING * INTO _row;
  END IF;
  RETURN _row;
END $$;
REVOKE ALL ON FUNCTION public.presence_check_save_settings(uuid, boolean, integer, integer, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_check_save_settings(uuid, boolean, integer, integer, integer, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.presence_check_delete_site_settings(_unit uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.current_user_can_edit_presence_checks() THEN
    RAISE EXCEPTION 'You do not have permission to change presence check settings.' USING ERRCODE = '42501';
  END IF;
  IF _unit IS NULL THEN
    RAISE EXCEPTION 'The default setting cannot be removed.' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.presence_check_settings WHERE unit_id = _unit;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.presence_check_delete_site_settings(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_check_delete_site_settings(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- B2. Checks, push queue, dispatch config
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.presence_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  punch_id uuid REFERENCES public.self_attendance_punches(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  check_date date NOT NULL,
  seq smallint NOT NULL DEFAULT 1,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'pending', 'passed', 'outside', 'missed', 'cancelled')),
  sent_at timestamptz,
  reminders_sent integer NOT NULL DEFAULT 0,
  next_reminder_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz,
  selfie_path text,
  place text,
  lat double precision,
  lng double precision,
  accuracy double precision,
  distance_from_site numeric,
  radius_m integer,
  within_geofence boolean,
  supervisors_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS presence_checks_open_idx ON public.presence_checks (status, due_at)
  WHERE status IN ('scheduled', 'pending');
CREATE INDEX IF NOT EXISTS presence_checks_candidate_date_idx ON public.presence_checks (candidate_id, check_date);
CREATE INDEX IF NOT EXISTS presence_checks_unit_date_idx ON public.presence_checks (unit_id, check_date);
CREATE INDEX IF NOT EXISTS presence_checks_date_idx ON public.presence_checks (check_date);
CREATE INDEX IF NOT EXISTS presence_checks_punch_idx ON public.presence_checks (punch_id);
CREATE INDEX IF NOT EXISTS presence_checks_selfie_idx ON public.presence_checks (selfie_path) WHERE selfie_path IS NOT NULL;

-- Who may see a person's checks: admin, or attendance view / Radar day patrol view with
-- unit reach (attendance::all_units, else mapped units / scope / reporting line).
CREATE OR REPLACE FUNCTION public.presence_check_can_view(_candidate uuid, _unit uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    coalesce(public.is_admin_user(), false)
    OR (
      (public.current_user_module_access('attendance', 'view')
        OR public.current_user_has_permission('field_sense', 'day_patrol', 'view'))
      AND (
        coalesce(public.current_user_explicit_permission('attendance', 'all_units', 'view'), false)
        OR _unit = ANY (public.current_user_unit_ids())
        OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.reports_to = public.current_user_candidate_id())
        OR EXISTS (SELECT 1 FROM public.candidate_reporting_managers m
                   WHERE m.candidate_id = _candidate AND m.manager_id = public.current_user_candidate_id())
      )
    )
  );
$$;
REVOKE ALL ON FUNCTION public.presence_check_can_view(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_check_can_view(uuid, uuid) TO authenticated;

ALTER TABLE public.presence_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.presence_checks FROM anon, authenticated;
GRANT SELECT ON public.presence_checks TO authenticated;
GRANT ALL ON public.presence_checks TO service_role;
DROP POLICY IF EXISTS presence_checks_read ON public.presence_checks;
-- A guard sees his own checks once they are due (never the future random times).
CREATE POLICY presence_checks_read ON public.presence_checks FOR SELECT TO authenticated
  USING ((candidate_id IN (SELECT public.current_user_candidate_ids()) AND status <> 'scheduled')
         OR public.presence_check_can_view(candidate_id, unit_id));
DROP POLICY IF EXISTS staff_data_gate ON public.presence_checks;
CREATE POLICY staff_data_gate ON public.presence_checks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_is_backoffice()));
-- Writes only through SECURITY DEFINER functions below.

-- Status changes are audited (inserts are the random schedule itself).
DROP TRIGGER IF EXISTS zz_audit ON public.presence_checks;
CREATE TRIGGER zz_audit AFTER UPDATE OR DELETE ON public.presence_checks
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Presence Checks');

CREATE TABLE IF NOT EXISTS public.presence_check_pushes (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  link text,
  alarm boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);
CREATE INDEX IF NOT EXISTS presence_check_pushes_unclaimed_idx ON public.presence_check_pushes (created_at) WHERE claimed_at IS NULL;
ALTER TABLE public.presence_check_pushes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.presence_check_pushes FROM anon, authenticated;
GRANT ALL ON public.presence_check_pushes TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.presence_check_pushes_id_seq TO service_role;

CREATE TABLE IF NOT EXISTS public.presence_check_dispatch_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  base_url text NOT NULL DEFAULT 'https://radiant.hyperrevamp.com',
  hook_key text NOT NULL DEFAULT (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  last_dispatched_at timestamptz
);
INSERT INTO public.presence_check_dispatch_config (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.presence_check_dispatch_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.presence_check_dispatch_config FROM anon, authenticated;
GRANT ALL ON public.presence_check_dispatch_config TO service_role;

-- ---------------------------------------------------------------------------
-- B3. Scheduling at log in
-- ---------------------------------------------------------------------------
-- Random times inside [start + gap, end - gap]: one per equal slot, 15% margin at each
-- slot edge (so two checks are never closer than 30% of a slot). Mirror of
-- pickPresenceCheckTimes in src/lib/presence-check-schedule.ts — keep both in step.
CREATE OR REPLACE FUNCTION public.presence_check_pick_times(_start timestamptz, _end timestamptz, _count integer, _gap_minutes integer)
RETURNS timestamptz[] LANGUAGE plpgsql VOLATILE SET search_path = public AS $$
DECLARE
  _lo double precision;
  _hi double precision;
  _slot double precision;
  _m double precision;
  _out timestamptz[] := ARRAY[]::timestamptz[];
  i integer;
BEGIN
  IF _start IS NULL OR _end IS NULL OR coalesce(_count, 0) < 1 THEN
    RETURN _out;
  END IF;
  _lo := extract(epoch FROM _start) + greatest(coalesce(_gap_minutes, 0), 0) * 60;
  _hi := extract(epoch FROM _end) - greatest(coalesce(_gap_minutes, 0), 0) * 60;
  IF _hi - _lo < 60 * _count THEN
    RETURN _out; -- shift too short for this many checks
  END IF;
  _slot := (_hi - _lo) / _count;
  _m := _slot * 0.15;
  FOR i IN 0 .. _count - 1 LOOP
    _out := _out || to_timestamp(_lo + i * _slot + _m + random() * (_slot - 2 * _m));
  END LOOP;
  RETURN _out;
END $$;
REVOKE ALL ON FUNCTION public.presence_check_pick_times(timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon, authenticated;

-- Frontline people only (office roles self-attend at desks), active, and not exempt from
-- location rules ('anywhere' = field officers by default or a personal exemption).
CREATE OR REPLACE FUNCTION public.presence_check_person_applies(_candidate uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.candidates c
    WHERE c.id = _candidate
      AND c.status IN ('active', 'approved') AND c.is_enabled IS TRUE
      AND NOT public.self_attendance_is_office_role(c.role_key)
      AND coalesce((SELECT r.mode FROM public.attendance_location_rule_for(c.id) r LIMIT 1), 'assigned_unit') <> 'anywhere');
$$;
REVOKE ALL ON FUNCTION public.presence_check_person_applies(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.presence_checks_schedule(_punch uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p record;
  s record;
  _shift integer;
  _done integer;
  _times timestamptz[];
  i integer;
BEGIN
  SELECT * INTO p FROM public.self_attendance_punches WHERE id = _punch;
  IF p.id IS NULL OR p.check_in_at IS NULL OR p.check_out_at IS NOT NULL THEN
    RETURN 0;
  END IF;
  -- A new log in time / site replaces the times not yet reached.
  DELETE FROM public.presence_checks WHERE punch_id = _punch AND status = 'scheduled';
  IF NOT public.presence_check_person_applies(p.candidate_id) THEN
    RETURN 0;
  END IF;
  SELECT * INTO s FROM public.presence_check_settings_for(p.unit_id);
  IF NOT coalesce(s.enabled, false) OR coalesce(s.checks_per_shift, 0) < 1 THEN
    RETURN 0;
  END IF;
  SELECT count(*) INTO _done FROM public.presence_checks WHERE punch_id = _punch AND status <> 'cancelled';
  IF _done >= s.checks_per_shift THEN
    RETURN 0;
  END IF;
  _shift := coalesce(public.self_punch_shift_hours(p.candidate_id, p.unit_id), 8);
  _times := public.presence_check_pick_times(
    greatest(p.check_in_at, now()), p.check_in_at + make_interval(hours => _shift),
    s.checks_per_shift - _done, s.min_gap_minutes);
  IF coalesce(array_length(_times, 1), 0) = 0 THEN
    RETURN 0;
  END IF;
  FOR i IN 1 .. array_length(_times, 1) LOOP
    INSERT INTO public.presence_checks (punch_id, candidate_id, unit_id, check_date, seq, due_at, status)
    VALUES (p.id, p.candidate_id, p.unit_id, p.punch_date, _done + i, _times[i], 'scheduled');
  END LOOP;
  RETURN array_length(_times, 1);
END $$;
REVOKE ALL ON FUNCTION public.presence_checks_schedule(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.presence_checks_on_punch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Logged out: times not yet reached are dropped (open alerts keep running until they expire).
  IF NEW.check_out_at IS NOT NULL THEN
    IF TG_OP = 'INSERT' OR OLD.check_out_at IS NULL THEN
      UPDATE public.presence_checks SET status = 'cancelled', updated_at = now()
       WHERE punch_id = NEW.id AND status = 'scheduled';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.check_in_at IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.check_in_at IS NOT DISTINCT FROM OLD.check_in_at
     AND NEW.unit_id IS NOT DISTINCT FROM OLD.unit_id AND OLD.check_out_at IS NULL THEN
    RETURN NULL;
  END IF;
  -- Live log ins only: backfills and old corrections never schedule checks.
  IF now() - NEW.check_in_at > interval '2 hours' THEN
    RETURN NULL;
  END IF;
  PERFORM public.presence_checks_schedule(NEW.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.presence_checks_on_punch() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_presence_checks_schedule ON public.self_attendance_punches;
CREATE TRIGGER zz_presence_checks_schedule
  AFTER INSERT OR UPDATE OF check_in_at, check_out_at, unit_id ON public.self_attendance_punches
  FOR EACH ROW EXECUTE FUNCTION public.presence_checks_on_punch();

-- ---------------------------------------------------------------------------
-- B4. Alerts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.presence_check_alert_guard(_check uuid, _reminder boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record;
  _user uuid;
  _title text;
  _msg text;
  _link text;
BEGIN
  SELECT pc.id, pc.candidate_id, pc.expires_at, u.name AS unit_name INTO c
    FROM public.presence_checks pc LEFT JOIN public.units u ON u.id = pc.unit_id WHERE pc.id = _check;
  IF c.id IS NULL THEN RETURN; END IF;
  _user := public.get_user_id_by_candidate(c.candidate_id);
  IF _user IS NULL THEN RETURN; END IF;
  _title := CASE WHEN _reminder THEN 'Reminder: presence check waiting' ELSE 'Presence check — take a selfie now' END;
  _msg := 'Open the app and take a selfie at ' || coalesce(c.unit_name, 'your site') || ' before '
          || to_char(c.expires_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '.';
  _link := '/admin/dashboard?presence=' || c.id;
  INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
  VALUES (_user, 'presence_check', _title, _msg, _link, 'presence_check', c.id::text);
  INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
  VALUES (_user, _title, _msg, _link, true);
END $$;
REVOKE ALL ON FUNCTION public.presence_check_alert_guard(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Missed / outside: the guard's reporting managers and the supervisors mapped to the site
-- (employee_scope_assignments unit scope, e.g. field officers) — data-driven, no role names.
CREATE OR REPLACE FUNCTION public.presence_check_alert_supervisors(_check uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  _title text;
  _msg text;
  _link text;
  _n integer := 0;
BEGIN
  SELECT pc.*, c.full_name, c.employee_code, c.reports_to, u.name AS unit_name INTO r
    FROM public.presence_checks pc
    JOIN public.candidates c ON c.id = pc.candidate_id
    LEFT JOIN public.units u ON u.id = pc.unit_id
   WHERE pc.id = _check;
  IF r.id IS NULL OR r.supervisors_notified_at IS NOT NULL OR r.status NOT IN ('missed', 'outside') THEN
    RETURN 0;
  END IF;
  _title := CASE r.status WHEN 'missed' THEN 'Presence check missed' ELSE 'Presence check outside the site' END;
  _msg := coalesce(r.full_name, 'A guard') || coalesce(' (' || r.employee_code || ')', '')
    || CASE r.status
         WHEN 'missed' THEN ' did not answer the ' || to_char(r.due_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
                            || ' presence check at ' || coalesce(r.unit_name, 'the site') || '.'
         ELSE ' answered from ' || coalesce(round(r.distance_from_site)::text || ' m', 'far') || ' away from '
              || coalesce(r.unit_name, 'the site') || coalesce(' (limit ' || r.radius_m || ' m)', '') || '.'
       END;
  _link := '/admin/field-sense/presence-checks?check=' || r.id;

  WITH sup AS (
    SELECT r.reports_to AS cid WHERE r.reports_to IS NOT NULL
    UNION SELECT m.manager_id FROM public.candidate_reporting_managers m WHERE m.candidate_id = r.candidate_id
    UNION SELECT esa.candidate_id FROM public.employee_scope_assignments esa
           WHERE r.unit_id IS NOT NULL AND esa.scope_type = 'unit' AND esa.scope_id = r.unit_id::text
  ),
  users AS (
    SELECT DISTINCT public.get_user_id_by_candidate(s.cid) AS uid
      FROM sup s JOIN public.candidates c ON c.id = s.cid
     WHERE s.cid <> r.candidate_id AND c.is_enabled IS TRUE AND c.status IN ('active', 'approved')
  ),
  ins AS (
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT uid, 'presence_check_' || r.status, _title, _msg, _link, 'presence_check', r.id::text
      FROM users WHERE uid IS NOT NULL
    RETURNING user_id
  ),
  q AS (
    INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
    SELECT user_id, _title, _msg, _link, false FROM ins
    RETURNING 1
  )
  SELECT count(*) INTO _n FROM q;

  UPDATE public.presence_checks SET supervisors_notified_at = now() WHERE id = r.id;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.presence_check_alert_supervisors(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- B5. The every-2-minutes job
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.presence_checks_tick()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record;
  s record;
  cfg record;
  _sent integer := 0;
  _reminded integer := 0;
  _missed integer := 0;
  _cancelled integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(12122026, 232) THEN
    RETURN jsonb_build_object('skipped', true);
  END IF;

  -- Logged out before the time came (also catches rows left by an old schedule).
  UPDATE public.presence_checks pc SET status = 'cancelled', updated_at = now()
    FROM public.self_attendance_punches p
   WHERE pc.punch_id = p.id AND pc.status = 'scheduled' AND p.check_out_at IS NOT NULL;
  GET DIAGNOSTICS _cancelled = ROW_COUNT;

  -- Due -> ring the guard.
  FOR c IN
    SELECT pc.id, pc.unit_id, pc.due_at FROM public.presence_checks pc
     WHERE pc.status = 'scheduled' AND pc.due_at <= now()
     ORDER BY pc.due_at LIMIT 2000 FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO s FROM public.presence_check_settings_for(c.unit_id);
    -- Switched off since log in, or the job was down: never ring late.
    IF NOT coalesce(s.enabled, false) OR c.due_at < now() - interval '30 minutes' THEN
      UPDATE public.presence_checks SET status = 'cancelled', updated_at = now() WHERE id = c.id;
      _cancelled := _cancelled + 1;
      CONTINUE;
    END IF;
    UPDATE public.presence_checks SET
      status = 'pending', sent_at = now(), reminders_sent = 0,
      next_reminder_at = CASE WHEN s.max_reminders > 0 THEN now() + make_interval(mins => s.reminder_interval_minutes) END,
      expires_at = now() + make_interval(mins => s.max_reminders * s.reminder_interval_minutes + s.response_window_minutes),
      updated_at = now()
    WHERE id = c.id;
    PERFORM public.presence_check_alert_guard(c.id, false);
    _sent := _sent + 1;
  END LOOP;

  -- Not answered yet -> ring again every reminder interval.
  FOR c IN
    SELECT pc.id, pc.unit_id, pc.reminders_sent, pc.next_reminder_at FROM public.presence_checks pc
     WHERE pc.status = 'pending' AND pc.next_reminder_at <= now() AND pc.expires_at > now()
     ORDER BY pc.next_reminder_at LIMIT 2000 FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO s FROM public.presence_check_settings_for(c.unit_id);
    UPDATE public.presence_checks SET
      reminders_sent = c.reminders_sent + 1,
      next_reminder_at = CASE WHEN c.reminders_sent + 1 < s.max_reminders
                              THEN c.next_reminder_at + make_interval(mins => s.reminder_interval_minutes) END,
      updated_at = now()
    WHERE id = c.id;
    PERFORM public.presence_check_alert_guard(c.id, true);
    _reminded := _reminded + 1;
  END LOOP;

  -- Time is up -> missed, tell the supervisors.
  FOR c IN
    SELECT pc.id FROM public.presence_checks pc
     WHERE pc.status = 'pending' AND pc.expires_at <= now()
     ORDER BY pc.expires_at LIMIT 2000 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.presence_checks SET status = 'missed', next_reminder_at = NULL, updated_at = now() WHERE id = c.id;
    PERFORM public.presence_check_alert_supervisors(c.id);
    _missed := _missed + 1;
  END LOOP;

  -- Hand the queued pushes to the app server (same pattern as dispatch_finance_refresh).
  DELETE FROM public.presence_check_pushes
   WHERE (claimed_at IS NOT NULL AND created_at < now() - interval '2 days')
      OR (claimed_at IS NULL AND created_at < now() - interval '30 minutes');
  IF EXISTS (SELECT 1 FROM public.presence_check_pushes WHERE claimed_at IS NULL) THEN
    SELECT * INTO cfg FROM public.presence_check_dispatch_config WHERE id;
    IF coalesce(cfg.enabled, false) THEN
      UPDATE public.presence_check_dispatch_config SET last_dispatched_at = now() WHERE id;
      PERFORM net.http_post(
        url := rtrim(cfg.base_url, '/') || '/api/public/hooks/presence-checks',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-presence-key', cfg.hook_key),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000);
    END IF;
  END IF;

  RETURN jsonb_build_object('sent', _sent, 'reminded', _reminded, 'missed', _missed, 'cancelled', _cancelled);
END $$;
REVOKE ALL ON FUNCTION public.presence_checks_tick() FROM PUBLIC, anon, authenticated;

-- Called by the app endpoint (service role) to take the queued pushes once.
CREATE OR REPLACE FUNCTION public.presence_check_claim_pushes(_limit integer DEFAULT 200)
RETURNS TABLE(id bigint, user_id uuid, title text, body text, link text, alarm boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH picked AS (
    SELECT q.id FROM public.presence_check_pushes q
     WHERE q.claimed_at IS NULL AND q.created_at > now() - interval '30 minutes'
     ORDER BY q.id LIMIT least(greatest(coalesce(_limit, 200), 1), 500)
     FOR UPDATE SKIP LOCKED)
  UPDATE public.presence_check_pushes q SET claimed_at = now()
    FROM picked WHERE q.id = picked.id
  RETURNING q.id, q.user_id, q.title, q.body, q.link, q.alarm;
$$;
REVOKE ALL ON FUNCTION public.presence_check_claim_pushes(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.presence_check_claim_pushes(integer) TO service_role;

-- ---------------------------------------------------------------------------
-- B6. Guard side
-- ---------------------------------------------------------------------------
-- What the signed-in person must answer right now (also feeds the dashboard "Pending").
CREATE OR REPLACE FUNCTION public.my_open_presence_checks()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', pc.id, 'seq', pc.seq, 'check_date', pc.check_date, 'due_at', pc.due_at, 'sent_at', pc.sent_at,
      'expires_at', coalesce(pc.expires_at, pc.due_at + make_interval(mins => s.max_reminders * s.reminder_interval_minutes + s.response_window_minutes)),
      'reminders_sent', pc.reminders_sent, 'unit_id', pc.unit_id, 'unit_name', u.name,
      'require_selfie', coalesce(r.require_selfie, true)) ORDER BY pc.due_at), '[]'::jsonb)
  FROM public.presence_checks pc
  LEFT JOIN public.units u ON u.id = pc.unit_id
  CROSS JOIN LATERAL public.presence_check_settings_for(pc.unit_id) s
  LEFT JOIN LATERAL public.attendance_location_rule_for(pc.candidate_id) r ON true
  WHERE auth.uid() IS NOT NULL
    AND pc.candidate_id IN (SELECT public.current_user_candidate_ids())
    AND ((pc.status = 'pending' AND pc.expires_at > now())
      OR (pc.status = 'scheduled' AND pc.due_at <= now() AND pc.due_at > now() - interval '30 minutes'));
$$;
REVOKE ALL ON FUNCTION public.my_open_presence_checks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_open_presence_checks() TO authenticated;

CREATE OR REPLACE FUNCTION public.presence_check_respond(
  _check uuid,
  _lat double precision,
  _lng double precision,
  _accuracy double precision DEFAULT NULL,
  _photo_path text DEFAULT NULL,
  _place text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record;
  r record;
  u record;
  _dist double precision;
  _within boolean;
  _status text;
  _photo text := nullif(trim(coalesce(_photo_path, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.presence_checks WHERE id = _check FOR UPDATE;
  IF c.id IS NULL OR NOT (c.candidate_id IN (SELECT public.current_user_candidate_ids())) THEN
    RAISE EXCEPTION 'This presence check is not yours.' USING ERRCODE = '42501';
  END IF;
  IF c.status IN ('passed', 'outside') THEN
    RAISE EXCEPTION 'This presence check is already done.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((c.status = 'pending' AND c.expires_at > now())
          OR (c.status = 'scheduled' AND c.due_at <= now() AND c.due_at > now() - interval '30 minutes')) THEN
    RAISE EXCEPTION 'This presence check is closed. Your supervisor has been told.' USING ERRCODE = 'P0001';
  END IF;
  IF _lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Location is required for the presence check. Turn on GPS and try again.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO r FROM public.attendance_location_rule_for(c.candidate_id);
  IF coalesce(r.require_selfie, true) AND _photo IS NULL THEN
    RAISE EXCEPTION 'A selfie is required for the presence check.' USING ERRCODE = 'P0001';
  END IF;
  IF _photo IS NOT NULL THEN
    IF split_part(_photo, '/', 1) <> c.candidate_id::text THEN
      RAISE EXCEPTION 'This photo does not belong to you.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'attendance-selfies' AND o.name = _photo) THEN
      RAISE EXCEPTION 'The selfie did not upload. Try again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT x.id, x.name, x.latitude::double precision AS lat, x.longitude::double precision AS lng
    INTO u FROM public.units x WHERE x.id = c.unit_id;
  IF u.lat IS NOT NULL AND u.lng IS NOT NULL THEN
    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);
    _within := _dist <= r.radius_m;
  END IF;
  _status := CASE WHEN _within IS FALSE THEN 'outside' ELSE 'passed' END;

  UPDATE public.presence_checks SET
    status = _status, responded_at = now(), sent_at = coalesce(sent_at, now()),
    lat = _lat, lng = _lng, accuracy = _accuracy, selfie_path = _photo, place = left(_place, 300),
    distance_from_site = round(_dist::numeric, 1), radius_m = r.radius_m, within_geofence = _within,
    next_reminder_at = NULL, updated_at = now()
  WHERE id = c.id;

  IF _status = 'outside' THEN
    PERFORM public.presence_check_alert_supervisors(c.id);
  END IF;

  RETURN jsonb_build_object('id', c.id, 'status', _status, 'distance_m', round(_dist), 'radius_m', r.radius_m,
                            'within_geofence', _within, 'unit_name', u.name);
END $$;
REVOKE ALL ON FUNCTION public.presence_check_respond(uuid, double precision, double precision, double precision, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_check_respond(uuid, double precision, double precision, double precision, text, text) TO authenticated;

-- Supervisors may open the selfie of a check they can see (short signed links from the app).
DROP POLICY IF EXISTS "presence selfie read by reach" ON storage.objects;
CREATE POLICY "presence selfie read by reach" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'attendance-selfies' AND EXISTS (
  SELECT 1 FROM public.presence_checks pc
   WHERE pc.selfie_path = objects.name
     AND public.presence_check_can_view(pc.candidate_id, pc.unit_id)));

-- ---------------------------------------------------------------------------
-- B7. Supervisor list (Radar > Presence checks)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.presence_checks_list(
  _from date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'))::date,
  _to date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'))::date,
  _unit uuid DEFAULT NULL,
  _status text DEFAULT 'all',
  _search text DEFAULT '',
  _page integer DEFAULT 0,
  _check uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
WITH me AS (
  SELECT (select auth.uid()) uid, (select public.current_user_candidate_id()) cid, coalesce((select public.is_admin_user()), false) admin,
    ((select public.current_user_module_access('attendance', 'view'))
      OR (select public.current_user_has_permission('field_sense', 'day_patrol', 'view'))) allowed,
    coalesce((select public.current_user_explicit_permission('attendance', 'all_units', 'view')), false) all_units,
    (select public.current_user_unit_ids()) units
), scoped AS MATERIALIZED (
  SELECT pc.*, c.full_name, c.employee_code, u.name unit_name, u.code unit_code,
         u.latitude::double precision unit_lat, u.longitude::double precision unit_lng
  FROM public.presence_checks pc
  JOIN public.candidates c ON c.id = pc.candidate_id
  LEFT JOIN public.units u ON u.id = pc.unit_id
  CROSS JOIN me
  WHERE me.uid IS NOT NULL AND (me.admin OR me.allowed)
    AND pc.status <> 'cancelled'
    AND (CASE WHEN _check IS NOT NULL THEN pc.id = _check
              ELSE pc.check_date BETWEEN coalesce(_from, _to) AND coalesce(_to, _from) END)
    AND (_unit IS NULL OR pc.unit_id = _unit)
    AND (me.admin OR me.all_units OR pc.unit_id = ANY (me.units) OR c.reports_to = me.cid
      OR EXISTS (SELECT 1 FROM public.candidate_reporting_managers m WHERE m.candidate_id = pc.candidate_id AND m.manager_id = me.cid))
    AND NOT EXISTS (SELECT 1 FROM regexp_split_to_table(trim(coalesce(_search, '')), '\s+') w
                    WHERE w <> '' AND concat_ws(' ', c.full_name, c.employee_code, u.name, u.code) NOT ILIKE '%' || w || '%')
), filtered AS MATERIALIZED (
  SELECT * FROM scoped s
  WHERE coalesce(_status, 'all') = 'all' OR s.status = _status
), page_rows AS (
  SELECT f.id, f.candidate_id, f.full_name, f.employee_code, f.unit_id, f.unit_name, f.unit_code, f.check_date, f.seq,
         f.due_at, f.sent_at, f.expires_at, f.responded_at, f.reminders_sent, f.status, f.selfie_path, f.place,
         f.lat, f.lng, f.accuracy, f.distance_from_site, f.radius_m, f.within_geofence, f.unit_lat, f.unit_lng,
         CASE WHEN f.responded_at IS NOT NULL AND f.sent_at IS NOT NULL
              THEN round(extract(epoch FROM (f.responded_at - f.sent_at)) / 60.0, 1) END minutes_to_respond
  FROM filtered f
  ORDER BY f.due_at DESC, f.id
  LIMIT 50 OFFSET greatest(0, least(coalesce(_page, 0), 10000)) * 50
)
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM scoped),
  'filteredTotal', (SELECT count(*) FROM filtered),
  'counts', jsonb_build_object(
    'scheduled', (SELECT count(*) FROM scoped WHERE status = 'scheduled'),
    'pending', (SELECT count(*) FROM scoped WHERE status = 'pending'),
    'passed', (SELECT count(*) FROM scoped WHERE status = 'passed'),
    'outside', (SELECT count(*) FROM scoped WHERE status = 'outside'),
    'missed', (SELECT count(*) FROM scoped WHERE status = 'missed')),
  'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.due_at DESC, p.id) FROM page_rows p), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION public.presence_checks_list(date, date, uuid, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.presence_checks_list(date, date, uuid, text, text, integer, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- B8. Schedule the job
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  PERFORM cron.unschedule('presence-checks-tick') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'presence-checks-tick');
  PERFORM cron.schedule('presence-checks-tick', '*/2 * * * *', 'SELECT public.presence_checks_tick();');
END $$;

COMMIT;

-- ======================================================================
-- ROLLBACK (run manually)
-- ======================================================================
-- BEGIN;
-- SELECT cron.unschedule('presence-checks-tick');
-- DROP TRIGGER IF EXISTS enforce_attendance_checkout_location_trigger ON public.self_attendance_punches;
-- DROP TRIGGER IF EXISTS zz_presence_checks_schedule ON public.self_attendance_punches;
-- DROP POLICY IF EXISTS "presence selfie read by reach" ON storage.objects;
-- DROP TABLE IF EXISTS public.presence_checks, public.presence_check_pushes,
--   public.presence_check_dispatch_config, public.presence_check_settings;
-- DROP FUNCTION IF EXISTS public.enforce_attendance_checkout_location_rule(), public.presence_checks_on_punch(),
--   public.presence_checks_schedule(uuid), public.presence_checks_tick(), public.presence_check_claim_pushes(integer),
--   public.my_open_presence_checks(), public.presence_check_respond(uuid, double precision, double precision, double precision, text, text),
--   public.presence_checks_list(date, date, uuid, text, text, integer, uuid), public.presence_check_can_view(uuid, uuid),
--   public.presence_check_alert_guard(uuid, boolean), public.presence_check_alert_supervisors(uuid),
--   public.presence_check_pick_times(timestamptz, timestamptz, integer, integer), public.presence_check_person_applies(uuid),
--   public.presence_check_settings_for(uuid), public.presence_check_save_settings(uuid, boolean, integer, integer, integer, integer, integer),
--   public.presence_check_delete_site_settings(uuid), public.current_user_can_edit_presence_checks();
-- COMMIT;
