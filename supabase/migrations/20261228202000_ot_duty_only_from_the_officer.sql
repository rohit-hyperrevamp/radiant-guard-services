-- Owner 28-Dec: a guard never does OT on his own. The field officer sends an OT duty (site, role, start, hours); the
-- guard accepts it, ends his normal duty, then starts and ends the OT duty with photo and place like any duty. Only
-- that writes OT on the sheet, at the site of the OT duty. A late log out of the normal duty no longer adds OT.
ALTER TABLE public.duty_assignments ADD COLUMN IF NOT EXISTS is_ot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ot_hours integer;
ALTER TABLE public.duty_assignments DROP CONSTRAINT IF EXISTS duty_assignments_ot_hours_check;
ALTER TABLE public.duty_assignments ADD CONSTRAINT duty_assignments_ot_hours_check
  CHECK ((is_ot AND ot_hours BETWEEN 1 AND 24) OR (NOT is_ot AND ot_hours IS NULL));

CREATE TABLE IF NOT EXISTS public.ot_duty_punches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.duty_assignments(id),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id),
  unit_id uuid NOT NULL REFERENCES public.units(id),
  punch_date date NOT NULL,
  in_at timestamptz NOT NULL DEFAULT now(), in_lat double precision, in_lng double precision, in_accuracy double precision, in_photo text,
  out_at timestamptz, out_lat double precision, out_lng double precision, out_accuracy double precision, out_photo text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, punch_date)
);
CREATE INDEX IF NOT EXISTS ot_duty_punches_person ON public.ot_duty_punches (candidate_id, punch_date DESC);
ALTER TABLE public.ot_duty_punches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ot_duty_punches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ot_duty_punches TO authenticated;
DROP POLICY IF EXISTS ot_duty_punches_read ON public.ot_duty_punches;
CREATE POLICY ot_duty_punches_read ON public.ot_duty_punches FOR SELECT TO authenticated USING (
  candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.is_admin_user())
  OR EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.id = assignment_id AND d.assigned_by = (SELECT public.current_user_candidate_id())));
DROP TRIGGER IF EXISTS zz_audit ON public.ot_duty_punches;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.ot_duty_punches FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('attendance');

CREATE OR REPLACE FUNCTION public._is_guard_person(_candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT coalesce(nullif(btrim(role_key), ''), 'guard') IN ('guard', 'security_guard') FROM public.candidates WHERE id = _candidate), false);
$$;
REVOKE ALL ON FUNCTION public._is_guard_person(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._duty_text(d duty_assignments)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT concat_ws(' · ',
    CASE WHEN d.end_date > d.duty_date THEN to_char(d.duty_date, 'DD Mon') || ' – ' || to_char(d.end_date, 'DD Mon')
                                             || ' (' || (d.end_date - d.duty_date + 1) || ' days)'
         ELSE to_char(d.duty_date, 'Dy DD Mon') END,
    CASE WHEN d.is_ot THEN 'OT duty from ' ELSE initcap(d.shift) || ' shift from ' END || to_char(d.start_time, 'HH12:MI AM'),
    CASE WHEN d.is_ot THEN d.ot_hours || ' hours OT' ELSE d.duty_hours || '-hour duty' END,
    (SELECT g.name FROM public.designations g WHERE g.id = d.designation_id),
    (SELECT u.code || ' ' || u.name FROM public.units u WHERE u.id = d.unit_id));
$function$;
CREATE OR REPLACE FUNCTION public.duty_assignments_daily()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; r record; n int := 0;
BEGIN
  FOR r IN SELECT d.*, p.full_name AS pname, hu.code AS hcode, hu.name AS hname
             FROM public.duty_assignments d JOIN public.candidates p ON p.id = d.candidate_id
             LEFT JOIN public.units hu ON hu.id = p.unit_id
            WHERE d.status = 'accepted' AND d.end_date = today AND d.last_day_notified_at IS NULL LOOP
    IF r.assigned_by IS DISTINCT FROM r.candidate_id AND NOT r.is_ot THEN
      PERFORM public.transport_notify(public.get_user_id_by_candidate_id(r.assigned_by), 'duty_last_day',
        'Last duty day today — ' || coalesce(r.pname,'employee'),
        public._duty_text((SELECT d2 FROM public.duty_assignments d2 WHERE d2.id = r.id))
          || ' · Reassign for tomorrow or send back to ' || coalesce(r.hcode || ' ' || r.hname, 'their own site'),
        '/admin/field-dashboard?duties=1', 'duty_assignment', r.id::text);
    END IF;
    UPDATE public.duty_assignments SET last_day_notified_at = now() WHERE id = r.id; n := n + 1;
  END LOOP;
  FOR r IN SELECT d.*, hu.code AS hcode, hu.name AS hname, u.code AS ucode, u.name AS uname, p.full_name AS pname
             FROM public.duty_assignments d JOIN public.candidates p ON p.id = d.candidate_id
             JOIN public.units u ON u.id = d.unit_id LEFT JOIN public.units hu ON hu.id = p.unit_id
            WHERE d.status = 'accepted' AND d.end_date < today AND d.ended_notified_at IS NULL LOOP
    UPDATE public.duty_assignments SET status = 'completed', ended_notified_at = now() WHERE id = r.id;
    IF NOT r.is_ot AND NOT EXISTS (SELECT 1 FROM public.duty_assignments x WHERE x.candidate_id = r.candidate_id AND NOT x.is_ot
                    AND x.status IN ('pending','accepted') AND x.duty_date <= today AND x.end_date >= today) THEN
      PERFORM public.transport_notify(public.get_user_id_by_candidate_id(r.candidate_id), 'duty_finished',
        'Duty at ' || r.ucode || ' finished',
        'From today go back to your regular duty' || coalesce(' at ' || r.hcode || ' ' || r.hname, '') || '.',
        '/admin/employee-dashboard', 'duty_assignment', r.id::text);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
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
    FROM public.candidates c JOIN public.attendance_location_policies p ON p.role_key = c.role_key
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
CREATE OR REPLACE FUNCTION public.self_punch_shift_hours(_candidate uuid, _unit uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.self_attendance_is_office_role(c.role_key) THEN 8 ELSE coalesce(
    (SELECT cu.shift_hours::int FROM public.candidate_units cu
      WHERE cu.candidate_id = c.id AND cu.unit_id = coalesce(_unit, c.unit_id) AND cu.shift_hours BETWEEN 1 AND 24
      ORDER BY cu.is_primary DESC NULLS LAST, cu.is_reliever ASC NULLS FIRST, cu.sort_order NULLS LAST LIMIT 1),
    -- Sent there by "Assign duty": the hours of that duty.
    (SELECT d.duty_hours FROM public.duty_assignments d
      WHERE d.candidate_id = c.id AND d.unit_id = coalesce(_unit, c.unit_id) AND NOT d.is_ot AND d.status IN ('accepted', 'completed')
        AND d.duty_hours BETWEEN 1 AND 24
      ORDER BY abs(d.duty_date - (now() AT TIME ZONE 'Asia/Kolkata')::date), d.duty_date DESC LIMIT 1),
    (SELECT cr.shift_hours FROM public.client_contracts cc
       JOIN public.contract_resources cr ON cr.contract_id = cc.id
      WHERE cc.unit_id = coalesce(_unit, c.unit_id) AND cc.status = 'active'
        AND cr.designation_id = c.designation_id AND cr.shift_hours BETWEEN 1 AND 24
      ORDER BY cr.shift_hours LIMIT 1),
    8) END
  FROM public.candidates c WHERE c.id = _candidate;
$function$;
CREATE OR REPLACE FUNCTION public._self_punch_line(_candidate uuid, _unit uuid, _date date)
 RETURNS TABLE(designation_id uuid, shift_hours integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT x.designation_id, x.shift_hours FROM (
    SELECT 1 AS o, d.designation_id, d.duty_hours AS shift_hours, d.responded_at AS t
      FROM public.duty_assignments d
     WHERE d.candidate_id = _candidate AND d.unit_id = _unit AND NOT d.is_ot AND d.status IN ('accepted', 'completed')
       AND d.designation_id IS NOT NULL AND _date BETWEEN d.duty_date AND d.end_date
    UNION ALL
    SELECT 2, coalesce(l.designation_id, c.designation_id), l.shift_hours::int, NULL::timestamptz
      FROM public.candidates c
      LEFT JOIN LATERAL (
        SELECT cu.designation_id, cu.shift_hours FROM public.candidate_units cu
         WHERE cu.candidate_id = c.id AND cu.unit_id = _unit
         ORDER BY (cu.designation_id IS NOT DISTINCT FROM c.designation_id OR cu.designation_id IS NULL) DESC,
                  cu.is_primary DESC NULLS LAST, cu.is_reliever ASC NULLS FIRST, cu.sort_order NULLS LAST
         LIMIT 1) l ON true
     WHERE c.id = _candidate
  ) x ORDER BY x.o, x.t DESC NULLS LAST LIMIT 1;
$function$;
CREATE OR REPLACE FUNCTION public.sync_self_punch_to_attendance_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _designation_id uuid;
  _line_shift int;
  _duty int;
  _entry uuid;
  _hours numeric := 0;
  _shift numeric := 8;
  _code text;
  _ot_days numeric := 0;
  _guard boolean;
BEGIN
  IF NEW.unit_id IS NULL OR NEW.candidate_id IS NULL OR NEW.check_in_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.check_out_at IS NULL THEN
    -- Log in: P now (regular duty, no OT). Only on the log in itself.
    IF TG_OP = 'UPDATE' AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at
       AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id AND OLD.check_out_at IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.check_out_at IS NOT DISTINCT FROM NEW.check_out_at
     AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id THEN
    -- Log out: only when log in / log out times change.
    RETURN NEW;
  END IF;

  -- An approved sheet is closed: the duty is kept as a punch, the approved marks stay as they are.
  IF EXISTS (SELECT 1 FROM public.attendance_sheets s
              WHERE s.unit_id = NEW.unit_id AND NEW.punch_date BETWEEN s.period_start AND s.period_end
                AND s.status = 'approved' AND coalesce(s.amendment_status, 'none') <> 'open') THEN
    RETURN NEW;
  END IF;

  SELECT l.designation_id, l.shift_hours INTO _designation_id, _line_shift
    FROM public._self_punch_line(NEW.candidate_id, NEW.unit_id, NEW.punch_date) l;

  -- The line this day already has at this site (the officer's mark, or this punch's own P) is the one to use.
  SELECT e.id INTO _entry FROM public.attendance_entries e
   WHERE e.unit_id = NEW.unit_id AND e.candidate_id = NEW.candidate_id AND e.entry_date = NEW.punch_date
   ORDER BY (e.designation_id IS NOT DISTINCT FROM _designation_id) DESC, e.is_reliever,
            (e.shift_hours = coalesce(_line_shift, 0)) DESC, e.created_at, e.id
   LIMIT 1;

  IF NEW.check_out_at IS NULL THEN
    IF _entry IS NOT NULL THEN RETURN NEW; END IF;
    _code := 'P';
  ELSE
    SELECT d.duty_hours INTO _duty FROM public.duty_assignments d
     WHERE d.candidate_id = NEW.candidate_id AND d.unit_id = NEW.unit_id AND NOT d.is_ot AND d.status IN ('accepted', 'completed')
       AND NEW.punch_date BETWEEN d.duty_date AND d.end_date AND d.duty_hours BETWEEN 1 AND 24
     ORDER BY d.responded_at DESC NULLS LAST LIMIT 1;
    _guard := public._is_guard_person(NEW.candidate_id);
    _hours := GREATEST(0, EXTRACT(EPOCH FROM (NEW.check_out_at - NEW.check_in_at))::numeric / 3600);
    _shift := coalesce(_duty, public.self_punch_shift_hours(NEW.candidate_id, NEW.unit_id), 8);
    IF _hours >= _shift THEN
      _code := 'P';
      -- attendance_entries.ot_hours stores OT DAYS (half-day steps): hours beyond the shift / shift.
      -- A guard's own late log out is never OT (owner 28-Dec): OT comes only from an OT duty the officer assigned.
      IF NOT _guard THEN _ot_days := ROUND(((GREATEST(0, _hours - _shift) / _shift) * 2)) / 2; END IF;
    ELSIF _hours >= _shift / 2 THEN
      _code := 'HD';
    ELSE
      _code := 'A';
    END IF;
    IF _entry IS NOT NULL THEN
      UPDATE public.attendance_entries SET code = _code, ot_hours = CASE WHEN _guard THEN ot_hours ELSE _ot_days END, updated_at = now() WHERE id = _entry;
      RETURN NEW;
    END IF;
  END IF;

  -- The duty length is written only where the contract has this role with more than one length (0 = the only one).
  IF _line_shift IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.client_contracts cc JOIN public.contract_resources r ON r.contract_id = cc.id
        WHERE cc.unit_id = NEW.unit_id AND cc.status = 'active' AND r.designation_id = _designation_id
       HAVING count(DISTINCT r.shift_hours) > 1 AND bool_or(r.shift_hours = _line_shift)) THEN
    _line_shift := NULL;
  END IF;

  INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, shift_hours, entry_date, code, ot_hours)
  VALUES (NEW.unit_id, NEW.candidate_id, _designation_id, coalesce(_line_shift, 0), NEW.punch_date, _code, _ot_days)
  ON CONFLICT ON CONSTRAINT attendance_entries_unit_cand_desig_date_unique
  DO UPDATE SET code = EXCLUDED.code, ot_hours = CASE WHEN _guard THEN attendance_entries.ot_hours ELSE EXCLUDED.ot_hours END, updated_at = now()
    WHERE NEW.check_out_at IS NOT NULL;
  RETURN NEW;
END;
$function$;
DROP FUNCTION IF EXISTS public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date, integer);
DROP FUNCTION IF EXISTS public.duty_assignments_list(text);
CREATE OR REPLACE FUNCTION public.duty_assign(_candidate uuid, _unit uuid, _date date, _shift text, _start time without time zone, _designation uuid, _note text DEFAULT NULL::text, _replaces uuid DEFAULT NULL::uuid, _end date DEFAULT NULL::date, _duty_hours integer DEFAULT NULL::integer, _is_ot boolean DEFAULT false, _ot_hours integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); _hours int; _length int; _row public.duty_assignments; _by text;
        _to date := coalesce(_end, _date); _self boolean := (_candidate = me);
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RAISE EXCEPTION 'You can send duties only to your own sites'; END IF;
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Pick today or a later date'; END IF;
  IF _to < _date THEN RAISE EXCEPTION 'The last day cannot be before the first day'; END IF;
  IF _to > _date + 62 THEN RAISE EXCEPTION 'A duty can run for at most two months'; END IF;
  IF _designation IS NULL THEN RAISE EXCEPTION 'Choose the role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.status = 'active' AND coalesce(c.is_enabled, true)) THEN
    RAISE EXCEPTION 'This employee is not active';
  END IF;
  -- The same role can be on the contract with two duty lengths: the chosen one, else (older app) the first.
  SELECT r.shift_hours INTO _hours FROM public.duty_assign_site_roles(_unit) r
   WHERE r.designation_id = _designation AND (_duty_hours IS NULL OR r.shift_hours = _duty_hours) LIMIT 1;
  IF _hours IS NULL THEN RAISE EXCEPTION 'This role is not on the site''s contract'; END IF;
  IF coalesce(_is_ot, false) AND (_ot_hours IS NULL OR _ot_hours < 1 OR _ot_hours > _hours) THEN
    RAISE EXCEPTION 'Choose how many hours of OT, from 1 to %', _hours;
  END IF;
  _length := CASE WHEN _is_ot THEN _ot_hours ELSE _hours END;
  IF EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = _candidate
              AND d.status IN ('pending','accepted') AND d.id IS DISTINCT FROM _replaces
              AND d.duty_date <= _to + 1 AND d.end_date >= _date - 1
              AND public.duty_times_clash(_date, _to, _start, _length, d.duty_date, d.end_date, d.start_time, coalesce(d.ot_hours, d.duty_hours))) THEN
    RAISE EXCEPTION 'This person already has a duty at that time. One person can be at one place at a time - choose a start time after that duty ends.';
  END IF;
  IF _replaces IS NOT NULL THEN
    UPDATE public.duty_assignments SET followed_up_at = coalesce(followed_up_at, now()),
      status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
     WHERE id = _replaces AND (assigned_by = me OR public.is_admin_user());
  END IF;
  INSERT INTO public.duty_assignments (candidate_id, unit_id, duty_date, end_date, shift, start_time, duty_hours, designation_id, note, assigned_by, replaces_id, is_ot, ot_hours)
  VALUES (_candidate, _unit, _date, _to, _shift, _start, _hours, _designation, nullif(trim(_note),''), me, _replaces, coalesce(_is_ot, false), CASE WHEN _is_ot THEN _ot_hours END)
  RETURNING * INTO _row;
  IF _self THEN
    PERFORM public._duty_accept_posting(_row);
    UPDATE public.duty_assignments SET status = 'accepted', responded_at = now() WHERE id = _row.id;
  ELSE
    SELECT full_name INTO _by FROM public.candidates WHERE id = me;
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_candidate), 'duty_assigned',
      CASE WHEN _is_ot THEN 'OT duty from ' ELSE 'New duty from ' END || coalesce(_by, 'your field officer'), public._duty_text(_row),
      '/admin/employee-dashboard', 'duty_assignment', _row.id::text);
  END IF;
  RETURN _row.id;
END $function$;
CREATE OR REPLACE FUNCTION public.duty_assignments_list(_mode text)
 RETURNS TABLE(id uuid, status text, duty_date date, end_date date, shift text, start_time time without time zone, duty_hours integer, role text, unit_code text, unit_name text, address text, person text, person_code text, assigned_by_name text, decline_reason text, decline_note text, created_at timestamp with time zone, responded_at timestamp with time zone, followed_up boolean, candidate_id uuid, unit_id uuid, designation_id uuid, note text, home_unit_id uuid, home_code text, home_name text, last_day boolean, person_mobile text, is_ot boolean, ot_hours integer, ot_started_at timestamp with time zone, ot_ended_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  RETURN QUERY
  SELECT d.id, d.status, d.duty_date, d.end_date, d.shift, d.start_time, d.duty_hours, g.name::text,
         u.code, u.name, concat_ws(', ', nullif(u.client_address,''), nullif(u.client_city,'')),
         p.full_name, p.employee_code, b.full_name, d.decline_reason, d.decline_note, d.created_at, d.responded_at,
         d.followed_up_at IS NOT NULL, d.candidate_id, d.unit_id, d.designation_id, d.note,
         p.unit_id, hu.code, hu.name, (d.status = 'accepted' AND d.end_date = today AND NOT d.is_ot),
         CASE WHEN _mode = 'sent' THEN p.mobile END, d.is_ot, d.ot_hours, op.in_at, op.out_at
    FROM public.duty_assignments d
    JOIN public.units u ON u.id = d.unit_id
    JOIN public.candidates p ON p.id = d.candidate_id
    LEFT JOIN public.units hu ON hu.id = p.unit_id
    LEFT JOIN public.candidates b ON b.id = d.assigned_by
    LEFT JOIN public.designations g ON g.id = d.designation_id
    LEFT JOIN LATERAL (SELECT x.in_at, x.out_at FROM public.ot_duty_punches x WHERE x.assignment_id = d.id ORDER BY x.punch_date DESC LIMIT 1) op ON true
   WHERE CASE WHEN _mode = 'sent' THEN d.assigned_by = me AND (d.created_at > now() - interval '45 days' OR d.end_date >= today)
              ELSE d.candidate_id = me AND d.end_date >= today - 1 AND d.status IN ('pending','accepted') END
   ORDER BY CASE WHEN _mode = 'sent' THEN ((d.status = 'declined' AND d.followed_up_at IS NULL) OR (d.status = 'accepted' AND d.end_date = today AND NOT d.is_ot AND d.followed_up_at IS NULL))::int
                 ELSE (d.status = 'pending')::int END DESC,
            d.duty_date, d.start_time
   LIMIT 100;
END $function$;

-- The normal duty is still running: today's punch, or a night duty started yesterday (an old forgotten one never blocks).
CREATE OR REPLACE FUNCTION public._regular_duty_open(_candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate
    AND p.check_in_at IS NOT NULL AND p.check_out_at IS NULL AND p.check_in_at > now() - interval '18 hours');
$$;
REVOKE ALL ON FUNCTION public._regular_duty_open(uuid) FROM PUBLIC, anon, authenticated;

-- The guard's OT duty to show now: the running one, else the next one that is not over, else today's finished one.
CREATE OR REPLACE FUNCTION public.my_ot_duty() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; r record;
BEGIN
  IF me IS NULL THEN RETURN NULL; END IF;
  SELECT d.id, d.unit_id, u.code, u.name, u.client_address, g.name AS role, d.ot_hours, day.d AS punch_date,
         (day.d + d.start_time) AT TIME ZONE 'Asia/Kolkata' AS starts, p.in_at, p.out_at
    INTO r
    FROM public.duty_assignments d
    JOIN public.units u ON u.id = d.unit_id
    LEFT JOIN public.designations g ON g.id = d.designation_id
    CROSS JOIN LATERAL (SELECT x::date AS d FROM generate_series(greatest(d.duty_date, today - 1), least(d.end_date, today), interval '1 day') x) day
    LEFT JOIN public.ot_duty_punches p ON p.assignment_id = d.id AND p.punch_date = day.d
   WHERE d.candidate_id = me AND d.is_ot AND d.status IN ('accepted', 'completed')
     AND ((p.in_at IS NOT NULL AND (p.out_at IS NULL OR day.d = today OR p.out_at > now() - interval '3 hours'))
       OR (p.in_at IS NULL AND d.status = 'accepted' AND now() < (day.d + d.start_time) AT TIME ZONE 'Asia/Kolkata' + make_interval(hours => d.ot_hours)))
   ORDER BY (p.in_at IS NOT NULL AND p.out_at IS NULL) DESC, (p.out_at IS NOT NULL), starts
   LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'unit_id', r.unit_id, 'unit_code', r.code, 'unit_name', r.name, 'address', r.client_address, 'role', r.role,
    'ot_hours', r.ot_hours, 'date', r.punch_date, 'starts_at', r.starts, 'opens_at', r.starts - interval '30 minutes',
    'ends_at', r.starts + make_interval(hours => r.ot_hours), 'in_at', r.in_at, 'out_at', r.out_at,
    'regular_open', public._regular_duty_open(me),
    'require_selfie', (SELECT x.require_selfie FROM public.attendance_location_rule_for(me) x));
END $$;

-- Photo and place, the same rule as the normal duty (Attendance Location Rules).
CREATE OR REPLACE FUNCTION public._ot_duty_check_place(_me uuid, _unit uuid, _lat double precision, _lng double precision, _acc double precision, _photo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record; u record; m double precision; lim int;
BEGIN
  SELECT * INTO r FROM public.attendance_location_rule_for(_me);
  IF r.require_selfie AND NOT public.own_photo_exists('attendance-selfies', _photo, _me) THEN RAISE EXCEPTION 'A photo is required. Please take it again.'; END IF;
  IF r.mode = 'anywhere' THEN RETURN; END IF;
  IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required to mark attendance.'; END IF;
  SELECT x.name, x.latitude, x.longitude INTO u FROM public.units x WHERE x.id = _unit;
  IF u.latitude IS NULL OR u.longitude IS NULL THEN
    IF NOT r.capture_missing_coords THEN RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name; END IF;
    IF _acc <= 100 THEN PERFORM public.capture_unit_coordinates(_unit, _lat, _lng, 'self_attendance'::text, auth.uid()); END IF;
    RETURN;
  END IF;
  lim := public.site_radius_m(_unit, r.radius_m);
  m := public.geo_distance_m(_lat, _lng, u.latitude, u.longitude);
  IF m > lim THEN RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(m), u.name, lim; END IF;
END $$;
REVOKE ALL ON FUNCTION public._ot_duty_check_place(uuid, uuid, double precision, double precision, double precision, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ot_duty_start(_id uuid, _lat double precision DEFAULT NULL, _lng double precision DEFAULT NULL, _accuracy double precision DEFAULT NULL, _photo text DEFAULT NULL)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); d public.duty_assignments; day date; starts timestamptz; done timestamptz;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Profile not ready.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ot-duty:' || me::text, 0));
  SELECT * INTO d FROM public.duty_assignments WHERE id = _id;
  IF d.id IS NULL OR d.candidate_id IS DISTINCT FROM me OR NOT d.is_ot THEN RAISE EXCEPTION 'This OT duty is not yours'; END IF;
  IF d.status <> 'accepted' THEN RAISE EXCEPTION 'Accept the OT duty first'; END IF;
  SELECT x::date, (x::date + d.start_time) AT TIME ZONE 'Asia/Kolkata' INTO day, starts
    FROM generate_series(d.duty_date, d.end_date, interval '1 day') x
   WHERE now() >= (x::date + d.start_time) AT TIME ZONE 'Asia/Kolkata' - interval '30 minutes'
     AND now() < (x::date + d.start_time) AT TIME ZONE 'Asia/Kolkata' + make_interval(hours => d.ot_hours)
   ORDER BY x DESC LIMIT 1;
  IF day IS NULL THEN RAISE EXCEPTION 'You can start this OT duty from 30 minutes before its time until its time is over'; END IF;
  IF public._regular_duty_open(me) THEN RAISE EXCEPTION 'End your normal duty first, then start the OT duty'; END IF;
  SELECT in_at INTO done FROM public.ot_duty_punches WHERE assignment_id = _id AND punch_date = day;
  IF done IS NOT NULL THEN RETURN done; END IF;
  -- An OT duty started long ago and never ended does not lock the person out; without an end it never counted.
  IF EXISTS (SELECT 1 FROM public.ot_duty_punches WHERE candidate_id = me AND out_at IS NULL AND in_at > now() - interval '18 hours') THEN RAISE EXCEPTION 'End your other OT duty first'; END IF;
  PERFORM public._ot_duty_check_place(me, d.unit_id, _lat, _lng, _accuracy, _photo);
  INSERT INTO public.ot_duty_punches (assignment_id, candidate_id, unit_id, punch_date, in_lat, in_lng, in_accuracy, in_photo)
  VALUES (_id, me, d.unit_id, day, _lat, _lng, _accuracy, _photo) RETURNING in_at INTO done;
  RETURN done;
END $$;

CREATE OR REPLACE FUNCTION public.ot_duty_end(_id uuid, _lat double precision DEFAULT NULL, _lng double precision DEFAULT NULL, _accuracy double precision DEFAULT NULL, _photo text DEFAULT NULL)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); p public.ot_duty_punches;
BEGIN
  SELECT * INTO p FROM public.ot_duty_punches WHERE assignment_id = _id AND candidate_id = me AND out_at IS NULL FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'This OT duty is not running'; END IF;
  PERFORM public._ot_duty_check_place(me, p.unit_id, _lat, _lng, _accuracy, _photo);
  UPDATE public.ot_duty_punches SET out_at = now(), out_lat = _lat, out_lng = _lng, out_accuracy = _accuracy, out_photo = _photo
   WHERE id = p.id RETURNING out_at INTO p.out_at;
  RETURN p.out_at;
END $$;

-- A finished OT duty becomes OT on the sheet: hours worked, never more than assigned, in half duties. Approved sheets stay as they are.
CREATE OR REPLACE FUNCTION public.ot_duty_to_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.duty_assignments; _ot numeric; _line int; _entry uuid;
BEGIN
  IF OLD.out_at IS NOT NULL OR NEW.out_at IS NULL OR public.attendance_day_closed(NEW.unit_id, NEW.punch_date) THEN RETURN NEW; END IF;
  SELECT * INTO d FROM public.duty_assignments WHERE id = NEW.assignment_id;
  _ot := round(least(extract(epoch FROM (NEW.out_at - NEW.in_at))::numeric / 3600, d.ot_hours) / d.duty_hours * 2) / 2;
  IF _ot <= 0 THEN RETURN NEW; END IF;
  SELECT e.id INTO _entry FROM public.attendance_entries e
   WHERE e.unit_id = NEW.unit_id AND e.candidate_id = NEW.candidate_id AND e.entry_date = NEW.punch_date AND e.designation_id = d.designation_id
   ORDER BY (e.shift_hours = d.duty_hours) DESC, (e.code <> '') DESC, e.created_at, e.id LIMIT 1;
  IF _entry IS NOT NULL THEN
    UPDATE public.attendance_entries SET ot_hours = coalesce(ot_hours, 0) + _ot, updated_at = now() WHERE id = _entry;
    RETURN NEW;
  END IF;
  -- The duty length is written only where the contract has this role with more than one length (0 = the only one).
  SELECT CASE WHEN count(DISTINCT r.shift_hours) > 1 AND bool_or(r.shift_hours = d.duty_hours) THEN d.duty_hours ELSE 0 END INTO _line
    FROM public.client_contracts cc JOIN public.contract_resources r ON r.contract_id = cc.id
   WHERE cc.unit_id = NEW.unit_id AND cc.status = 'active' AND r.designation_id = d.designation_id;
  INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, shift_hours, entry_date, code, ot_hours)
  VALUES (NEW.unit_id, NEW.candidate_id, d.designation_id, coalesce(_line, 0), NEW.punch_date, '', _ot);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ot_duty_to_attendance() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ot_duty_to_attendance_trigger ON public.ot_duty_punches;
CREATE TRIGGER ot_duty_to_attendance_trigger AFTER UPDATE OF out_at ON public.ot_duty_punches FOR EACH ROW EXECUTE FUNCTION public.ot_duty_to_attendance();

-- One place at a time the other way round: the normal duty cannot start while an OT duty is running.
CREATE OR REPLACE FUNCTION public.self_punch_after_ot_duty() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.current_user_candidate_id() = NEW.candidate_id AND EXISTS (SELECT 1 FROM public.ot_duty_punches p
       WHERE p.candidate_id = NEW.candidate_id AND p.out_at IS NULL AND p.in_at > now() - interval '18 hours') THEN
    RAISE EXCEPTION 'End your OT duty first, then start your normal duty';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.self_punch_after_ot_duty() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a01_self_punch_after_ot_duty ON public.self_attendance_punches;
CREATE TRIGGER a01_self_punch_after_ot_duty BEFORE INSERT ON public.self_attendance_punches FOR EACH ROW EXECUTE FUNCTION public.self_punch_after_ot_duty();

REVOKE ALL ON FUNCTION public.my_ot_duty() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ot_duty_start(uuid, double precision, double precision, double precision, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ot_duty_end(uuid, double precision, double precision, double precision, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.duty_assignments_list(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date, integer, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_ot_duty(), public.duty_assignments_list(text),
  public.ot_duty_start(uuid, double precision, double precision, double precision, text),
  public.ot_duty_end(uuid, double precision, double precision, double precision, text),
  public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date, integer, boolean, integer) TO authenticated;
