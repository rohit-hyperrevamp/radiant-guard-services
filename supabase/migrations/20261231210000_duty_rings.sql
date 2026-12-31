-- Phones ring for duty and new work (owner 31-Dec): 10 minutes before the duty, at its start and at its end, and at
-- once when a trip, a duty or a task is given. One queue (presence_check_pushes), sent straight away.
BEGIN;

-- Today's start time of any person; my_shift_start_today() is the same thing for the signed-in person.
CREATE OR REPLACE FUNCTION public._shift_start_for(me uuid, today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; o record; mins numeric; n int; _unit uuid; _uname text; _notice record;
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
END $function$
;

CREATE OR REPLACE FUNCTION public.my_shift_start_today()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public._shift_start_for(public.current_user_candidate_id(), (now() AT TIME ZONE 'Asia/Kolkata')::date);
$function$;

-- One ring of each kind per duty, also when the job runs twice.
CREATE TABLE IF NOT EXISTS public.duty_ring_log (
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('soon', 'start', 'end')),
  due_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, kind, due_at)
);
ALTER TABLE public.duty_ring_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.duty_ring_log FROM PUBLIC, anon, authenticated;

-- Hands the queue to the app server now (the 2-minute job stays as the safety net). Once per transaction.
CREATE OR REPLACE FUNCTION public._presence_pushes_dispatch()
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE cfg record;
BEGIN
  IF current_setting('app.pushes_sent', true) = txid_current()::text THEN RETURN; END IF;
  PERFORM set_config('app.pushes_sent', txid_current()::text, true);
  SELECT * INTO cfg FROM public.presence_check_dispatch_config WHERE id;
  IF NOT coalesce(cfg.enabled, false) THEN RETURN; END IF;
  PERFORM net.http_post(
    url := rtrim(cfg.base_url, '/') || '/api/public/hooks/presence-checks',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-presence-key', cfg.hook_key),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
EXCEPTION WHEN others THEN RAISE WARNING 'push dispatch: %', SQLERRM; -- the 2-minute job sends it
END $function$;

CREATE OR REPLACE FUNCTION public._transport_ring(_user uuid, _title text, _body text, _link text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF _user IS NULL OR NOT EXISTS (SELECT 1 FROM device_push_tokens d WHERE d.user_id = _user) THEN RETURN; END IF;
  INSERT INTO presence_check_pushes (user_id, title, body, link, alarm) VALUES (_user, _title, _body, _link, true);
  PERFORM public._presence_pushes_dispatch();
END $function$;

-- A guard's usual start time is only a habit: no ring on a marked day off, on the weekday he never comes, or once he
-- has stopped logging in.
CREATE OR REPLACE FUNCTION public._duty_ring_day_off(_cid uuid, _role text, _day date, _source text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _source = 'duty' THEN false ELSE
    public.self_attendance_is_off_day(_role, _day)
    OR EXISTS (SELECT 1 FROM attendance_entries e WHERE e.candidate_id = _cid AND e.entry_date = _day AND e.code IN ('WO','W','L','CL','PH','A'))
    OR (_source = 'usual' AND (
      NOT EXISTS (SELECT 1 FROM self_attendance_punches p WHERE p.candidate_id = _cid AND p.punch_date BETWEEN _day - 3 AND _day - 1)
      OR ((SELECT count(DISTINCT p.punch_date) FROM self_attendance_punches p WHERE p.candidate_id = _cid AND p.punch_date BETWEEN _day - 14 AND _day - 1) >= 8
          AND NOT EXISTS (SELECT 1 FROM self_attendance_punches p WHERE p.candidate_id = _cid AND p.punch_date IN (_day - 7, _day - 14)))))
  END;
$function$;

CREATE OR REPLACE FUNCTION public.duty_rings_tick()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  c record; s jsonb; p record; day date; due timestamptz; k text; place text; clock text;
  ist timestamp := now() AT TIME ZONE 'Asia/Kolkata'; n int := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(31122026, 1) THEN RETURN jsonb_build_object('skipped', true); END IF;
  FOR c IN
    SELECT DISTINCT ca.id, ca.role_key, u.id AS user_id
      FROM device_push_tokens t JOIN auth.users u ON u.id = t.user_id
      JOIN candidates ca ON u.email = 'phone-' || ca.mobile || '@radiantguard.local'
     WHERE ca.is_enabled AND ca.status IN ('active', 'approved')
  LOOP
    BEGIN
      SELECT x.check_in_at, x.unit_id, un.name AS unit_name INTO p FROM self_attendance_punches x LEFT JOIN units un ON un.id = x.unit_id
       WHERE x.candidate_id = c.id AND x.check_in_at > now() - interval '30 hours' AND x.check_out_at IS NULL
       ORDER BY x.check_in_at DESC LIMIT 1;
      k := NULL;
      IF p.check_in_at IS NOT NULL THEN
        -- On duty: the office end time, else log in + the duty hours (the same end the app shows).
        SELECT coalesce((((p.check_in_at AT TIME ZONE 'Asia/Kolkata')::date + pol.shift_end) AT TIME ZONE 'Asia/Kolkata'), NULL) INTO due
          FROM attendance_location_policies pol WHERE pol.role_key = attendance_rule_key(c.id) AND pol.shift_end IS NOT NULL;
        due := coalesce(due, p.check_in_at + make_interval(hours => coalesce(self_punch_shift_hours(c.id, p.unit_id), 8)));
        IF due > p.check_in_at AND now() >= due AND now() < due + interval '10 minutes' THEN k := 'end'; place := p.unit_name; END IF;
      ELSE
        -- Close to midnight the next day's early duty counts too.
        FOREACH day IN ARRAY CASE WHEN ist::time >= '23:50' THEN ARRAY[ist::date, ist::date + 1] ELSE ARRAY[ist::date] END LOOP
          s := _shift_start_for(c.id, day);
          CONTINUE WHEN s->>'start' IS NULL OR ((s->>'cant_come')::boolean AND s->>'cant_come_outcome' IS DISTINCT FROM 'working');
          due := (day + (s->>'start')::time) AT TIME ZONE 'Asia/Kolkata';
          CONTINUE WHEN now() < due - interval '10 minutes' OR now() >= due + interval '10 minutes';
          CONTINUE WHEN EXISTS (SELECT 1 FROM self_attendance_punches x WHERE x.candidate_id = c.id AND x.check_in_at > due - interval '4 hours');
          CONTINUE WHEN _duty_ring_day_off(c.id, c.role_key, day, s->>'source');
          k := CASE WHEN now() < due THEN 'soon' ELSE 'start' END;
          place := s->>'unit_name';
          EXIT;
        END LOOP;
      END IF;
      CONTINUE WHEN k IS NULL;
      INSERT INTO duty_ring_log (candidate_id, kind, due_at) VALUES (c.id, k, date_trunc('minute', due)) ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;
      clock := to_char(due AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI AM');
      PERFORM _transport_ring(c.user_id,
        CASE k WHEN 'soon' THEN 'Your duty starts in ' || greatest(1, ceil(extract(epoch FROM due - now()) / 60))::int || ' minutes'
               WHEN 'start' THEN 'Duty time: press Start duty now' ELSE 'Your duty time is over: press End duty' END,
        concat_ws(' · ', clock, nullif(place, ''),
          CASE k WHEN 'soon' THEN 'ड्यूटी शुरू होने वाली है' WHEN 'start' THEN 'अभी ड्यूटी शुरू करें' ELSE 'अब ड्यूटी समाप्त करें' END),
        '/admin/dashboard?ring=' || k);
      n := n + 1;
    EXCEPTION WHEN others THEN RAISE WARNING 'duty ring %: %', c.id, SQLERRM; -- one person never stops the others
    END;
  END LOOP;
  DELETE FROM duty_ring_log WHERE created_at < now() - interval '7 days';
  RETURN jsonb_build_object('rang', n);
END $function$;

-- A duty or a task given by someone else rings at once.
CREATE OR REPLACE FUNCTION public.ring_new_work()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _user uuid; _who uuid := CASE WHEN TG_TABLE_NAME = 'tasks' THEN (to_jsonb(NEW)->>'assignee_id')::uuid ELSE (to_jsonb(NEW)->>'candidate_id')::uuid END;
BEGIN
  _user := public.get_user_id_by_candidate(_who);
  IF _user IS NULL OR _user = auth.uid() THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'tasks' THEN
    PERFORM public._transport_ring(_user, 'New task: ' || NEW.title,
      coalesce('Due ' || to_char(NEW.due_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon, FMHH12:MI AM') || ' · ', '') || 'Tap to confirm you have seen it / नया काम मिला है',
      '/admin/tasks?task=' || NEW.id);
  ELSE
    PERFORM public._transport_ring(_user, CASE WHEN NEW.is_ot THEN 'New OT duty: please accept' ELSE 'New duty: please accept' END,
      public._duty_text(NEW), '/admin/dashboard?duty=' || NEW.id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN RAISE WARNING 'ring new work: %', SQLERRM; RETURN NULL; -- never stops the work itself
END $function$;
DROP TRIGGER IF EXISTS zz_ring_new_duty ON public.duty_assignments;
CREATE TRIGGER zz_ring_new_duty AFTER INSERT ON public.duty_assignments FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.ring_new_work();
DROP TRIGGER IF EXISTS zz_ring_new_task ON public.tasks;
CREATE TRIGGER zz_ring_new_task AFTER INSERT ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.ring_new_work();
DROP TRIGGER IF EXISTS zz_ring_moved_task ON public.tasks;
CREATE TRIGGER zz_ring_moved_task AFTER UPDATE OF assignee_id ON public.tasks FOR EACH ROW WHEN (OLD.assignee_id IS DISTINCT FROM NEW.assignee_id) EXECUTE FUNCTION public.ring_new_work();

REVOKE ALL ON FUNCTION public._shift_start_for(uuid, date), public._presence_pushes_dispatch(), public._transport_ring(uuid, text, text, text),
  public._duty_ring_day_off(uuid, text, date, text), public.duty_rings_tick(), public.ring_new_work() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_shift_start_today() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_shift_start_today() TO authenticated;

DO $do$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('duty-rings-tick', '* * * * *', 'SELECT public.duty_rings_tick();');
  END IF;
END $do$;
COMMIT;
