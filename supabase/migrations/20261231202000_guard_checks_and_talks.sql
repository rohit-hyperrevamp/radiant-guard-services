-- Owner 31-Dec: random checks that a guard cannot forget. Up to 6 checks a duty, checks in overtime and in OT duties,
-- none after End duty, a quick human look at the uniform photo, one list "Guards to talk to" for the field officer,
-- and a simple record per guard. Nothing existing is rewritten.

-- 1. Up to 6 checks a duty (was 3). The number itself stays a setting (default row + per site).
ALTER TABLE public.presence_check_settings DROP CONSTRAINT IF EXISTS presence_check_settings_checks_per_shift_check;
ALTER TABLE public.presence_check_settings ADD CONSTRAINT presence_check_settings_checks_per_shift_check CHECK (checks_per_shift BETWEEN 0 AND 6);

ALTER TABLE public.presence_checks
  ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'duty',
  ADD COLUMN IF NOT EXISTS ot_punch_id uuid REFERENCES public.ot_duty_punches(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS uniform_ok boolean,
  ADD COLUMN IF NOT EXISTS shaven_ok boolean,
  ADD COLUMN IF NOT EXISTS neat_ok boolean,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE public.presence_checks DROP CONSTRAINT IF EXISTS presence_checks_phase_check;
ALTER TABLE public.presence_checks ADD CONSTRAINT presence_checks_phase_check CHECK (phase IN ('duty', 'overtime'));
CREATE INDEX IF NOT EXISTS presence_checks_ot_punch_idx ON public.presence_checks (ot_punch_id) WHERE ot_punch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS self_attendance_punches_open_idx ON public.self_attendance_punches (check_in_at) WHERE check_out_at IS NULL;

-- 2. "Guards to talk to": one line per thing the field officer should speak to a guard about. Read and written only by the functions below.
CREATE TABLE IF NOT EXISTS public.guard_talks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('missed', 'outside', 'not_proper', 'moved_away')),
  check_id uuid REFERENCES public.presence_checks(id) ON DELETE CASCADE,
  punch_id uuid REFERENCES public.self_attendance_punches(id) ON DELETE CASCADE,
  happened_at timestamptz NOT NULL DEFAULT now(),
  detail text NOT NULL DEFAULT '',
  distance_m integer,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  done_by uuid, done_at timestamptz,
  nudged_by uuid, nudged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS guard_talks_check_kind ON public.guard_talks (check_id, kind) WHERE check_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guard_talks_open_idx ON public.guard_talks (happened_at DESC) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS guard_talks_person_idx ON public.guard_talks (candidate_id, happened_at DESC);
CREATE INDEX IF NOT EXISTS guard_talks_punch_idx ON public.guard_talks (punch_id, kind);
ALTER TABLE public.guard_talks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guard_talks FROM anon, authenticated;
DROP TRIGGER IF EXISTS zz_audit ON public.guard_talks;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.guard_talks FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Presence Checks');

-- Who may judge the photo, call, nudge and tick off: the guard's own field officer, and people who can both see the
-- check and change attendance or Radar day patrol (Access Control). Never the guard himself.
CREATE OR REPLACE FUNCTION public.guard_check_can_act(_candidate uuid, _unit uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
     AND NOT (_candidate IN (SELECT public.current_user_candidate_ids()))
     AND (public.current_user_candidate_id() IN (SELECT a.candidate_id FROM public._absence_officers(_candidate, _unit) a)
       OR (public.presence_check_can_view(_candidate, _unit)
           AND (public.current_user_writes_attendance() OR public.current_user_can_edit_presence_checks())));
$$;

-- One line for the officer(s) of the guard's site plus a notice. Never twice for the same check.
CREATE OR REPLACE FUNCTION public._guard_talk_add(_kind text, _candidate uuid, _unit uuid, _check uuid, _punch uuid, _at timestamptz, _detail text, _distance integer)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _id uuid;
BEGIN
  INSERT INTO public.guard_talks (kind, candidate_id, unit_id, check_id, punch_id, happened_at, detail, distance_m)
  VALUES (_kind, _candidate, _unit, _check, _punch, _at, coalesce(_detail, ''), _distance)
  ON CONFLICT (check_id, kind) WHERE check_id IS NOT NULL
  DO UPDATE SET detail = EXCLUDED.detail, status = 'open', done_by = NULL, done_at = NULL, updated_at = now()
  RETURNING id INTO _id;
  RETURN _id;
END $$;

-- 3. Notices about a check: also to the guard's own field officer(s) (same people as "I can't come today").
CREATE OR REPLACE FUNCTION public.presence_check_alert_supervisors(_check uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
         WHEN 'missed' THEN ' did not answer the ' || to_char(coalesce(r.sent_at, r.due_at) AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
                            || CASE WHEN r.phase = 'overtime' THEN ' overtime' ELSE '' END || ' presence check at ' || coalesce(r.unit_name, 'the site') || '.'
         ELSE ' answered from ' || coalesce(round(r.distance_from_site)::text || ' m', 'far') || ' away from '
              || coalesce(r.unit_name, 'the site') || coalesce(' (limit ' || r.radius_m || ' m)', '') || '.'
       END;
  _link := '/admin/field-sense/presence-checks?check=' || r.id;

  PERFORM public._guard_talk_add(r.status, r.candidate_id, r.unit_id, r.id, r.punch_id, coalesce(r.responded_at, r.sent_at, r.due_at),
    CASE WHEN r.phase = 'overtime' THEN 'Overtime' ELSE '' END, round(r.distance_from_site)::integer);

  WITH sup AS (
    SELECT r.reports_to AS cid WHERE r.reports_to IS NOT NULL
    UNION SELECT m.manager_id FROM public.candidate_reporting_managers m WHERE m.candidate_id = r.candidate_id
    UNION SELECT esa.candidate_id FROM public.employee_scope_assignments esa
           WHERE r.unit_id IS NOT NULL AND esa.scope_type = 'unit' AND esa.scope_id = r.unit_id::text
    UNION SELECT a.candidate_id FROM public._absence_officers(r.candidate_id, r.unit_id) a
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
END $function$;

CREATE OR REPLACE FUNCTION public.presence_check_alert_guard(_check uuid, _reminder boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  _title := CASE WHEN _reminder THEN 'Reminder: take your duty photo now' ELSE 'Presence check: take your duty photo now' END;
  _msg := 'Full uniform, cap to shoes, at ' || coalesce(c.unit_name, 'your site') || '. Answer before '
          || to_char(c.expires_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '. / अभी पूरी वर्दी में फोटो लें।';
  _link := '/admin/dashboard?presence=' || c.id;
  INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
  VALUES (_user, 'presence_check', _title, _msg, _link, 'presence_check', c.id::text);
  INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
  VALUES (_user, _title, _msg, _link, true);
END $function$;

-- 4. End duty: no ring after it. A check that was already ringing longer than the time to answer counts as missed.
CREATE OR REPLACE FUNCTION public._presence_checks_close(_punch uuid, _ot_punch uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT pc.id, pc.status, pc.sent_at, s.response_window_minutes AS win
      FROM public.presence_checks pc CROSS JOIN LATERAL public.presence_check_settings_for(pc.unit_id) s
     WHERE pc.status IN ('scheduled', 'pending')
       AND ((_punch IS NOT NULL AND pc.punch_id = _punch) OR (_ot_punch IS NOT NULL AND pc.ot_punch_id = _ot_punch))
  LOOP
    IF c.status = 'pending' AND c.sent_at < now() - make_interval(mins => c.win) THEN
      UPDATE public.presence_checks SET status = 'missed', next_reminder_at = NULL, updated_at = now() WHERE id = c.id;
      PERFORM public.presence_check_alert_supervisors(c.id);
    ELSE
      UPDATE public.presence_checks SET status = 'cancelled', next_reminder_at = NULL, updated_at = now() WHERE id = c.id;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.presence_checks_on_punch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.check_out_at IS NOT NULL THEN
    IF TG_OP = 'INSERT' OR OLD.check_out_at IS NULL THEN
      PERFORM public._presence_checks_close(NEW.id, NULL);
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
END $function$;

-- 5. An OT duty given by the officer has its own checks: as many per hour as a normal duty, at least one.
CREATE OR REPLACE FUNCTION public.presence_checks_on_ot_duty()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE s record; _h numeric; _n integer; _times timestamptz[]; i integer;
BEGIN
  IF NEW.out_at IS NOT NULL THEN
    PERFORM public._presence_checks_close(NULL, NEW.id);
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' OR now() - NEW.in_at > interval '2 hours' OR NOT public.presence_check_person_applies(NEW.candidate_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.presence_check_settings_for(NEW.unit_id);
  IF NOT coalesce(s.enabled, false) OR coalesce(s.checks_per_shift, 0) < 1 THEN RETURN NULL; END IF;
  SELECT d.ot_hours INTO _h FROM public.duty_assignments d WHERE d.id = NEW.assignment_id;
  _h := greatest(coalesce(_h, 4), 1);
  _n := least(s.checks_per_shift, greatest(1, round(s.checks_per_shift * _h / 8.0)::integer));
  _times := public.presence_check_pick_times(NEW.in_at, NEW.in_at + make_interval(mins => (_h * 60)::integer), _n,
                                             least(s.min_gap_minutes, (_h * 10)::integer));
  FOR i IN 1 .. coalesce(array_length(_times, 1), 0) LOOP
    INSERT INTO public.presence_checks (ot_punch_id, candidate_id, unit_id, check_date, seq, due_at, status, phase)
    VALUES (NEW.id, NEW.candidate_id, NEW.unit_id, NEW.punch_date, i, _times[i], 'scheduled', 'overtime');
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_presence_checks_ot_duty ON public.ot_duty_punches;
CREATE TRIGGER zz_presence_checks_ot_duty AFTER INSERT OR UPDATE OF out_at ON public.ot_duty_punches FOR EACH ROW EXECUTE FUNCTION public.presence_checks_on_ot_duty();

-- 6. Still on duty after the duty hours: one check at a time, at a random moment of the next stretch (same pace as in the
-- duty, 1 to 3 hours). Stops after 8 hours, and after two overtime checks in a row without an answer (he forgot to end duty).
-- Mirrored in src/lib/presence-check-schedule.ts (overtimeStretchMinutes).
CREATE OR REPLACE FUNCTION public._presence_checks_plan_overtime()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE p record; s record; _stretch integer; _n integer := 0;
BEGIN
  FOR p IN
    SELECT x.id, x.candidate_id, x.unit_id, x.punch_date, h.hours
      FROM public.self_attendance_punches x
      CROSS JOIN LATERAL (SELECT coalesce(public.self_punch_shift_hours(x.candidate_id, x.unit_id), 8) AS hours) h
     WHERE x.check_out_at IS NULL AND x.check_in_at BETWEEN now() - interval '32 hours' AND now() - interval '1 hour'
       AND now() >= x.check_in_at + make_interval(hours => h.hours) AND now() < x.check_in_at + make_interval(hours => h.hours + 8)
       AND NOT EXISTS (SELECT 1 FROM public.presence_checks k WHERE k.punch_id = x.id AND k.status IN ('scheduled', 'pending'))
       AND public.presence_check_person_applies(x.candidate_id)
     LIMIT 2000
  LOOP
    SELECT * INTO s FROM public.presence_check_settings_for(p.unit_id);
    CONTINUE WHEN NOT coalesce(s.enabled, false) OR coalesce(s.checks_per_shift, 0) < 1;
    CONTINUE WHEN (SELECT count(*) = 2 AND bool_and(k.status = 'missed') FROM (
      SELECT status FROM public.presence_checks WHERE punch_id = p.id AND phase = 'overtime' AND status <> 'cancelled' ORDER BY due_at DESC LIMIT 2) k);
    _stretch := least(180, greatest(60, round(p.hours * 60.0 / s.checks_per_shift)::integer));
    INSERT INTO public.presence_checks (punch_id, candidate_id, unit_id, check_date, seq, due_at, status, phase)
    SELECT p.id, p.candidate_id, p.unit_id, p.punch_date, coalesce(max(k.seq), 0) + 1,
           now() + make_interval(secs => _stretch * 60 * (0.15 + random() * 0.85)), 'scheduled', 'overtime'
      FROM public.presence_checks k WHERE k.punch_id = p.id;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

-- 7. Moved away: the recorded route (duty_track_*, no new tracking) stays outside the site's distance for 8 minutes or more.
-- One line per duty in 3 hours. Only where presence checks are on and the site has a saved position.
CREATE OR REPLACE FUNCTION public._guards_moved_away()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE g record; r record; _rad integer; _n integer := 0; _msg text; _talk uuid; _over boolean;
BEGIN
  FOR g IN
    SELECT p.id, p.candidate_id, p.unit_id, p.punch_date, p.check_in_at, u.name AS unit_name, u.latitude::float8 AS lat, u.longitude::float8 AS lng,
           c.full_name, c.employee_code
      FROM public.duty_track_sessions d
      JOIN public.self_attendance_punches p ON p.id = d.punch_id
      JOIN public.units u ON u.id = p.unit_id
      JOIN public.candidates c ON c.id = p.candidate_id
     WHERE d.kind = 'guard' AND p.check_out_at IS NULL AND p.check_in_at > now() - interval '24 hours'
       AND p.last_seen_at > now() - interval '12 minutes' AND p.last_lat IS NOT NULL AND u.latitude IS NOT NULL AND u.longitude IS NOT NULL
       AND public.geo_distance_m(p.last_lat::float8, p.last_lng::float8, u.latitude::float8, u.longitude::float8) > 100
       AND NOT EXISTS (SELECT 1 FROM public.guard_talks t WHERE t.punch_id = p.id AND t.kind = 'moved_away' AND t.created_at > now() - interval '3 hours')
  LOOP
    CONTINUE WHEN NOT public.presence_check_person_applies(g.candidate_id);
    CONTINUE WHEN NOT coalesce((SELECT s.enabled FROM public.presence_check_settings_for(g.unit_id) s), false);
    SELECT public.site_radius_m(g.unit_id, x.radius_m) INTO _rad FROM public.attendance_location_rule_for(g.candidate_id) x;
    SELECT count(*) AS n, min(t.recorded_at) AS first_at, max(t.recorded_at) AS last_at, bool_and(t.away) AS all_away,
           (array_agg(t.dist ORDER BY t.recorded_at DESC))[1] AS dist INTO r
      FROM (SELECT k.recorded_at, d.dist, d.dist > _rad + least(greatest(coalesce(k.accuracy, 0), 0), 150) AS away
              FROM public.driver_track_points k
              CROSS JOIN LATERAL (SELECT public.geo_distance_m(k.lat::float8, k.lng::float8, g.lat, g.lng) AS dist) d
             WHERE k.driver_id = g.candidate_id AND k.duty_date = g.punch_date AND k.recorded_at > now() - interval '20 minutes') t;
    CONTINUE WHEN r.n < 2 OR r.all_away IS NOT TRUE OR r.last_at - r.first_at < interval '8 minutes';
    _over := now() > g.check_in_at + make_interval(hours => coalesce(public.self_punch_shift_hours(g.candidate_id, g.unit_id), 8));
    _talk := public._guard_talk_add('moved_away', g.candidate_id, g.unit_id, NULL, g.id, r.first_at,
      CASE WHEN _over THEN 'Duty time is over: ask him or her to press End duty' ELSE '' END, round(r.dist)::integer);
    _msg := coalesce(g.full_name, 'A guard') || coalesce(' (' || g.employee_code || ')', '') || ' is '
      || CASE WHEN r.dist >= 1000 THEN round(r.dist::numeric / 1000, 1) || ' km' ELSE round(r.dist) || ' m' END
      || ' away from ' || g.unit_name || ' during duty, since about ' || to_char(r.first_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '.';
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT DISTINCT o.uid, 'presence_check_moved_away', 'Guard moved away from the site', _msg, CASE WHEN o.fo THEN '/admin/field-dashboard?talk=1' ELSE '/admin/dashboard?talk=1' END, 'guard_talk', _talk::text
      FROM (SELECT public.get_user_id_by_candidate(a.candidate_id) AS uid, x.role_key = 'field_officer' AS fo FROM public._absence_officers(g.candidate_id, g.unit_id) a JOIN public.candidates x ON x.id = a.candidate_id) o WHERE o.uid IS NOT NULL;
    INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
    SELECT n.user_id, n.title, n.message, n.link, false FROM public.notifications n WHERE n.entity_type = 'guard_talk' AND n.entity_id = _talk::text;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION public.presence_checks_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c record;
  s record;
  cfg record;
  _sent integer := 0;
  _reminded integer := 0;
  _missed integer := 0;
  _cancelled integer := 0;
  _planned integer := 0;
  _away integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(12122026, 232) THEN
    RETURN jsonb_build_object('skipped', true);
  END IF;

  -- Logged out before the time came (also catches rows left by an old schedule).
  UPDATE public.presence_checks pc SET status = 'cancelled', updated_at = now()
    FROM public.self_attendance_punches p
   WHERE pc.punch_id = p.id AND pc.status = 'scheduled' AND p.check_out_at IS NOT NULL;
  GET DIAGNOSTICS _cancelled = ROW_COUNT;

  -- Overtime and "moved away" are extras: if one of them fails, the checks themselves still ring.
  BEGIN _planned := public._presence_checks_plan_overtime(); EXCEPTION WHEN others THEN RAISE WARNING 'overtime checks: %', SQLERRM; END;
  BEGIN _away := public._guards_moved_away(); EXCEPTION WHEN others THEN RAISE WARNING 'moved away: %', SQLERRM; END;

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

  RETURN jsonb_build_object('sent', _sent, 'reminded', _reminded, 'missed', _missed, 'cancelled', _cancelled, 'overtime', _planned, 'moved_away', _away);
END $function$;

-- 8. A person looks at the photo: full uniform, clean shaven, neat. Yes / No each. Any No goes to "Guards to talk to".
CREATE OR REPLACE FUNCTION public.guard_check_review(_check uuid, _uniform boolean, _shaven boolean, _neat boolean, _note text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE c record; _why text; o record; _talk uuid;
BEGIN
  SELECT pc.*, p.full_name, p.employee_code, u.name AS unit_name INTO c
    FROM public.presence_checks pc JOIN public.candidates p ON p.id = pc.candidate_id LEFT JOIN public.units u ON u.id = pc.unit_id
   WHERE pc.id = _check FOR UPDATE OF pc;
  IF c.id IS NULL OR NOT public.guard_check_can_act(c.candidate_id, c.unit_id) THEN
    RAISE EXCEPTION 'You cannot check this guard''s photo.' USING ERRCODE = '42501';
  END IF;
  IF c.status NOT IN ('passed', 'outside') OR c.selfie_path IS NULL THEN RAISE EXCEPTION 'There is no photo to check.'; END IF;
  IF _uniform IS NULL OR _shaven IS NULL OR _neat IS NULL THEN RAISE EXCEPTION 'Answer all three: uniform, shaven, neat.'; END IF;
  UPDATE public.presence_checks SET uniform_ok = _uniform, shaven_ok = _shaven, neat_ok = _neat, review_note = nullif(left(trim(coalesce(_note, '')), 300), ''),
    reviewed_by = public.current_user_candidate_id(), reviewed_at = now(), updated_at = now() WHERE id = c.id;
  _why := concat_ws(', ', CASE WHEN NOT _uniform THEN 'Not in full uniform' END, CASE WHEN NOT _shaven THEN 'Not shaven' END, CASE WHEN NOT _neat THEN 'Not neat and tidy' END);
  IF _why = '' THEN
    UPDATE public.guard_talks SET status = 'done', done_by = public.current_user_candidate_id(), done_at = now(), updated_at = now()
     WHERE check_id = c.id AND kind = 'not_proper' AND status = 'open';
  ELSE
    _talk := public._guard_talk_add('not_proper', c.candidate_id, c.unit_id, c.id, c.punch_id, c.responded_at,
      _why || coalesce('. ' || nullif(left(trim(coalesce(_note, '')), 300), ''), ''), NULL);
    FOR o IN SELECT DISTINCT public.get_user_id_by_candidate(a.candidate_id) AS uid FROM public._absence_officers(c.candidate_id, c.unit_id) a LOOP
      PERFORM public.transport_notify(o.uid, 'presence_check_not_proper', 'Guard photo: talk to him or her',
        coalesce(c.full_name, 'A guard') || coalesce(' (' || c.employee_code || ')', '') || ' at ' || coalesce(c.unit_name, 'the site') || ': ' || _why || '.',
        '/admin/field-sense/presence-checks?check=' || c.id, 'presence_check', c.id::text);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('ok', true, 'talk', _talk);
END $$;

-- Photos of my guards nobody has looked at yet (last 3 days), newest first.
CREATE OR REPLACE FUNCTION public.guard_photos_to_check()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH me AS (SELECT public.current_user_candidate_id() AS cid, public.current_user_unit_ids() AS units),
  rows AS (
    SELECT pc.id, pc.candidate_id, c.full_name, c.employee_code, pc.unit_id, u.name AS unit_name, u.code AS unit_code, pc.selfie_path, pc.responded_at, pc.status, pc.distance_from_site
      FROM public.presence_checks pc JOIN public.candidates c ON c.id = pc.candidate_id LEFT JOIN public.units u ON u.id = pc.unit_id CROSS JOIN me
     WHERE auth.uid() IS NOT NULL AND pc.check_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 3
       AND pc.status IN ('passed', 'outside') AND pc.selfie_path IS NOT NULL AND pc.reviewed_at IS NULL
       AND (pc.unit_id = ANY (me.units) OR c.reports_to = me.cid)
       AND public.guard_check_can_act(pc.candidate_id, pc.unit_id)
     ORDER BY pc.responded_at DESC LIMIT 60)
  SELECT coalesce(jsonb_agg(to_jsonb(rows) ORDER BY rows.responded_at DESC), '[]'::jsonb) FROM rows;
$$;

CREATE OR REPLACE FUNCTION public.guard_talks_for_me()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH me AS (SELECT public.current_user_candidate_id() AS cid, public.current_user_unit_ids() AS units),
  rows AS (
    SELECT t.id, t.kind, t.happened_at, t.detail, t.distance_m, t.status, t.nudged_at, t.done_at, t.check_id, t.candidate_id,
           c.full_name, c.employee_code, c.mobile, t.unit_id, u.name AS unit_name, u.code AS unit_code, pc.selfie_path
      FROM public.guard_talks t JOIN public.candidates c ON c.id = t.candidate_id LEFT JOIN public.units u ON u.id = t.unit_id
      LEFT JOIN public.presence_checks pc ON pc.id = t.check_id CROSS JOIN me
     WHERE auth.uid() IS NOT NULL AND t.happened_at > now() - interval '7 days' AND t.status = 'open'
       AND (t.unit_id = ANY (me.units) OR c.reports_to = me.cid OR me.cid IN (SELECT a.candidate_id FROM public._absence_officers(t.candidate_id, t.unit_id) a))
       AND public.guard_check_can_act(t.candidate_id, t.unit_id)
     ORDER BY t.happened_at DESC LIMIT 100)
  SELECT coalesce(jsonb_agg(to_jsonb(rows) ORDER BY rows.happened_at DESC), '[]'::jsonb) FROM rows;
$$;

CREATE OR REPLACE FUNCTION public.guard_talk_done(_ids uuid[])
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.guard_talks t WHERE t.id = ANY (_ids) AND NOT public.guard_check_can_act(t.candidate_id, t.unit_id))
     OR NOT EXISTS (SELECT 1 FROM public.guard_talks t WHERE t.id = ANY (_ids)) THEN
    RAISE EXCEPTION 'Not one of your guards.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.guard_talks SET status = 'done', done_by = public.current_user_candidate_id(), done_at = now(), updated_at = now()
   WHERE id = ANY (_ids) AND status = 'open';
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- One tap: the guard gets a short notice in English and Hindi. At most once in 30 minutes for the same line.
CREATE OR REPLACE FUNCTION public.guard_talk_nudge(_id uuid)
 RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE t record; r record; _title text; _msg text; _by text; _user uuid;
BEGIN
  SELECT * INTO t FROM public.guard_talks WHERE id = _id FOR UPDATE;
  IF t.id IS NULL OR NOT public.guard_check_can_act(t.candidate_id, t.unit_id) THEN RAISE EXCEPTION 'Not one of your guards.' USING ERRCODE = '42501'; END IF;
  IF t.nudged_at > now() - interval '30 minutes' THEN RETURN t.nudged_at; END IF;
  _user := public.get_user_id_by_candidate(t.candidate_id);
  IF _user IS NULL THEN RAISE EXCEPTION 'This guard has not used the app yet. Please call.'; END IF;
  SELECT uniform_ok, shaven_ok, neat_ok INTO r FROM public.presence_checks WHERE id = t.check_id;
  SELECT full_name INTO _by FROM public.candidates WHERE id = public.current_user_candidate_id();
  _title := CASE t.kind
    WHEN 'missed' THEN 'Please answer every presence check / हर जाँच का जवाब दें'
    WHEN 'outside' THEN 'Please stay at your site / कृपया अपनी साइट पर रहें'
    WHEN 'moved_away' THEN 'Please go back to your site / कृपया साइट पर वापस जाएँ'
    ELSE CASE WHEN r.uniform_ok IS FALSE THEN 'Please wear full uniform / कृपया पूरी वर्दी पहनें'
              WHEN r.shaven_ok IS FALSE THEN 'Please come clean shaven / कृपया दाढ़ी बनाकर आएँ'
              ELSE 'Please be neat and tidy / कृपया साफ़-सुथरे रहें' END END;
  _msg := coalesce(_by, 'Your field officer') || CASE WHEN t.kind = 'not_proper' THEN ': ' || t.detail ELSE ': ' || CASE t.kind
    WHEN 'missed' THEN 'you did not answer the check at ' || to_char(t.happened_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
    ELSE 'you were ' || coalesce(t.distance_m::text || ' m', 'far') || ' away from the site at ' || to_char(t.happened_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') END || '.' END;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
  VALUES (_user, auth.uid(), 'presence_check_nudge', _title, _msg, '/admin/dashboard', 'guard_talk', t.id::text);
  INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm) VALUES (_user, _title, _msg, '/admin/dashboard', false);
  UPDATE public.guard_talks SET nudged_by = public.current_user_candidate_id(), nudged_at = now(), updated_at = now() WHERE id = t.id;
  RETURN now();
END $$;

-- 9. The record of a month. A check is good when it was answered at the site and nobody marked the photo "No". Score = good out of all finished.
CREATE OR REPLACE FUNCTION public.guard_check_scores(_month date DEFAULT NULL, _candidate uuid DEFAULT NULL)
 RETURNS TABLE(candidate_id uuid, full_name text, employee_code text, unit_name text, checks integer, answered integer, missed integer, outside integer,
   moved_away integer, looked_at integer, uniform_no integer, shaven_no integer, neat_no integer, good integer, score integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH me AS (SELECT public.current_user_candidate_id() AS cid, coalesce(public.is_admin_user(), false) AS admin,
      (public.current_user_module_access('attendance', 'view') OR public.current_user_has_permission('field_sense', 'day_patrol', 'view')) AS allowed,
      coalesce(public.current_user_explicit_permission('attendance', 'all_units', 'view'), false) AS all_units,
      public.current_user_unit_ids() AS units,
      date_trunc('month', coalesce(_month, (now() AT TIME ZONE 'Asia/Kolkata')::date))::date AS m1),
  own AS (SELECT x AS id FROM public.current_user_candidate_ids() x),
  k AS (
    SELECT pc.candidate_id AS cid, pc.unit_id, pc.due_at, pc.status, pc.reviewed_at, pc.uniform_ok, pc.shaven_ok, pc.neat_ok
      FROM public.presence_checks pc JOIN public.candidates c ON c.id = pc.candidate_id CROSS JOIN me
     WHERE auth.uid() IS NOT NULL AND pc.check_date >= me.m1 AND pc.check_date < me.m1 + interval '1 month' AND pc.status IN ('passed', 'outside', 'missed')
       AND (_candidate IS NULL OR pc.candidate_id = _candidate)
       AND ((_candidate IS NOT NULL AND pc.candidate_id IN (SELECT id FROM own)) OR me.admin
         OR (me.allowed AND (me.all_units OR pc.unit_id = ANY (me.units) OR c.reports_to = me.cid
             OR EXISTS (SELECT 1 FROM public.candidate_reporting_managers m WHERE m.candidate_id = pc.candidate_id AND m.manager_id = me.cid))))),
  g AS (
    SELECT k.cid, count(*)::int AS checks, count(*) FILTER (WHERE status <> 'missed')::int AS answered, count(*) FILTER (WHERE status = 'missed')::int AS missed,
           count(*) FILTER (WHERE status = 'outside')::int AS outside, count(reviewed_at)::int AS looked_at,
           count(*) FILTER (WHERE uniform_ok IS FALSE)::int AS uniform_no, count(*) FILTER (WHERE shaven_ok IS FALSE)::int AS shaven_no, count(*) FILTER (WHERE neat_ok IS FALSE)::int AS neat_no,
           count(*) FILTER (WHERE status = 'passed' AND uniform_ok IS NOT FALSE AND shaven_ok IS NOT FALSE AND neat_ok IS NOT FALSE)::int AS good,
           (array_agg(unit_id ORDER BY due_at DESC))[1] AS unit_id
      FROM k GROUP BY k.cid)
  SELECT g.cid, c.full_name, c.employee_code, u.name, g.checks, g.answered, g.missed, g.outside,
         (SELECT count(*)::int FROM public.guard_talks t CROSS JOIN me WHERE t.candidate_id = g.cid AND t.kind = 'moved_away' AND t.happened_at >= me.m1 AND t.happened_at < me.m1 + interval '1 month'),
         g.looked_at, g.uniform_no, g.shaven_no, g.neat_no, g.good, round(100.0 * g.good / g.checks)::int
    FROM g JOIN public.candidates c ON c.id = g.cid LEFT JOIN public.units u ON u.id = g.unit_id
   ORDER BY round(100.0 * g.good / g.checks), g.checks DESC, c.full_name
   LIMIT 5000;
$$;

-- 10. The register also carries the photo result and "overtime". (Same reach and filters as before.)
CREATE OR REPLACE FUNCTION public.presence_checks_list(_from date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date, _to date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date, _unit uuid DEFAULT NULL::uuid, _status text DEFAULT 'all'::text, _search text DEFAULT ''::text, _page integer DEFAULT 0, _check uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    OR (_status = 'to_look' AND s.status IN ('passed', 'outside') AND s.selfie_path IS NOT NULL AND s.reviewed_at IS NULL)
), page_rows AS (
  SELECT f.id, f.candidate_id, f.full_name, f.employee_code, f.unit_id, f.unit_name, f.unit_code, f.check_date, f.seq,
         f.due_at, f.sent_at, f.expires_at, f.responded_at, f.reminders_sent, f.status, f.selfie_path, f.place,
         f.lat, f.lng, f.accuracy, f.distance_from_site, f.radius_m, f.within_geofence, f.unit_lat, f.unit_lng,
         f.phase, f.uniform_ok, f.shaven_ok, f.neat_ok, f.review_note, f.reviewed_at,
         (SELECT r.full_name FROM public.candidates r WHERE r.id = f.reviewed_by) reviewed_by_name,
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
    'missed', (SELECT count(*) FROM scoped WHERE status = 'missed'),
    'to_look', (SELECT count(*) FROM scoped WHERE status IN ('passed', 'outside') AND selfie_path IS NOT NULL AND reviewed_at IS NULL)),
  'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('can_review', public.guard_check_can_act(p.candidate_id, p.unit_id)) ORDER BY p.due_at DESC, p.id) FROM page_rows p), '[]'::jsonb));
$function$;

REVOKE ALL ON FUNCTION public._guard_talk_add(text, uuid, uuid, uuid, uuid, timestamptz, text, integer), public._presence_checks_close(uuid, uuid),
  public._presence_checks_plan_overtime(), public._guards_moved_away(), public.presence_checks_on_ot_duty(), public.presence_checks_on_punch(),
  public.presence_checks_tick(), public.presence_check_alert_guard(uuid, boolean), public.presence_check_alert_supervisors(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_check_can_act(uuid, uuid), public.guard_check_review(uuid, boolean, boolean, boolean, text), public.guard_photos_to_check(),
  public.guard_talks_for_me(), public.guard_talk_done(uuid[]), public.guard_talk_nudge(uuid), public.guard_check_scores(date, uuid),
  public.presence_checks_list(date, date, uuid, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guard_check_can_act(uuid, uuid), public.guard_check_review(uuid, boolean, boolean, boolean, text), public.guard_photos_to_check(),
  public.guard_talks_for_me(), public.guard_talk_done(uuid[]), public.guard_talk_nudge(uuid), public.guard_check_scores(date, uuid),
  public.presence_checks_list(date, date, uuid, text, text, integer, uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
