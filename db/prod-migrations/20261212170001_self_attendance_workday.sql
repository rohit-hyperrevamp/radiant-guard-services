-- Self-attendance work day: greeting/timer eligibility, shift-aware punch OT,
-- Staff Attendance history (any day, department, late) and a one-query month view
-- used by both My Attendance and the Staff Attendance person view.

-- 1. "Late after" per role (Attendance rules page). NULL = no late tracking for that role.
ALTER TABLE public.attendance_location_policies ADD COLUMN IF NOT EXISTS late_after time;
COMMENT ON COLUMN public.attendance_location_policies.late_after IS
  'Log in after this IST time counts as Late on Staff Attendance. NULL = not tracked.';
UPDATE public.attendance_location_policies
   SET late_after = time '09:45'
 WHERE late_after IS NULL AND role_key NOT IN ('guard', 'security_guard', 'field_officer');

-- 2. Office (floor) staff = anyone with a console/field role; guards and blank-role frontline are not.
CREATE OR REPLACE FUNCTION public.self_attendance_is_office_role(_role text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT coalesce(_role, '') NOT IN ('', 'guard', 'security_guard');
$$;

-- Office staff are not expected on Sundays or enabled public holidays; guards work rosters.
CREATE OR REPLACE FUNCTION public.self_attendance_is_off_day(_role text, _date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.self_attendance_is_office_role(_role) AND (
    extract(isodow FROM _date) = 7
    OR EXISTS (SELECT 1 FROM public.public_holidays h
               WHERE h.enabled IS TRUE AND h.holiday_month = extract(month FROM _date)::int
                 AND h.holiday_day = extract(day FROM _date)::int));
$$;

-- 3. Shift length (8 or 12 hours) for a punch: office staff 8h; guards follow their
--    posting at that unit, else the active contract line for their designation, else 8h.
CREATE OR REPLACE FUNCTION public.self_punch_shift_hours(_candidate uuid, _unit uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN public.self_attendance_is_office_role(c.role_key) THEN 8 ELSE coalesce(
    (SELECT CASE WHEN cu.shift_hours = 12 THEN 12 ELSE 8 END FROM public.candidate_units cu
      WHERE cu.candidate_id = c.id AND cu.unit_id = coalesce(_unit, c.unit_id) AND cu.shift_hours IN (8, 12)
      ORDER BY cu.is_primary DESC NULLS LAST, cu.is_reliever ASC NULLS FIRST, cu.sort_order NULLS LAST LIMIT 1),
    (SELECT CASE WHEN cr.shift_hours = 12 THEN 12 ELSE 8 END FROM public.client_contracts cc
       JOIN public.contract_resources cr ON cr.contract_id = cc.id
      WHERE cc.unit_id = coalesce(_unit, c.unit_id) AND cc.status = 'active'
        AND cr.designation_id = c.designation_id AND cr.shift_hours IN (8, 12)
      ORDER BY cr.shift_hours LIMIT 1),
    8) END
  FROM public.candidates c WHERE c.id = _candidate;
$$;

-- 4. Punch -> attendance sync: same as before, but Present / Half day / OT measure the
--    worked hours (actual check-out minus check-in) against the person's shift instead of a
--    fixed 8h. For 8h shifts (all office staff) the result is unchanged.
CREATE OR REPLACE FUNCTION public.sync_self_punch_to_attendance_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _designation_id uuid;
  _hours numeric := 0;
  _shift numeric := 8;
  _code text;
  _ot_days numeric := 0;
BEGIN
  IF NEW.unit_id IS NULL OR NEW.candidate_id IS NULL OR NEW.check_in_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.check_out_at IS NULL THEN
    IF NEW.punch_date >= current_date THEN
      RETURN NEW;
    END IF;
    _code := 'A';
  ELSE
    _hours := GREATEST(0, EXTRACT(EPOCH FROM (NEW.check_out_at - NEW.check_in_at))::numeric / 3600);
    _shift := coalesce(public.self_punch_shift_hours(NEW.candidate_id, NEW.unit_id), 8);
    IF _hours >= _shift THEN
      _code := 'P';
      -- attendance_entries.ot_hours stores OT DAYS (half-day steps): hours beyond the shift / shift.
      _ot_days := ROUND(((GREATEST(0, _hours - _shift) / _shift) * 2)) / 2;
    ELSIF _hours >= _shift / 2 THEN
      _code := 'HD';
    ELSE
      _code := 'A';
    END IF;
  END IF;

  SELECT c.designation_id INTO _designation_id
  FROM public.candidates c
  WHERE c.id = NEW.candidate_id;

  INSERT INTO public.attendance_entries (
    unit_id,
    candidate_id,
    designation_id,
    entry_date,
    code,
    ot_hours
  )
  VALUES (
    NEW.unit_id,
    NEW.candidate_id,
    _designation_id,
    NEW.punch_date,
    _code,
    _ot_days
  )
  ON CONFLICT ON CONSTRAINT attendance_entries_unit_cand_desig_date_unique
  DO UPDATE SET
    code = EXCLUDED.code,
    ot_hours = EXCLUDED.ot_hours,
    updated_at = now();

  RETURN NEW;
END;
$function$;

-- 5. The signed-in person's work-day context for the greeting / timer.
--    eligible = active + enabled + My Attendance access + actually self-attends
--    (office staff who can punch, or anyone who punched in the last 30 days).
CREATE OR REPLACE FUNCTION public.my_workday()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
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
    'late_after', (SELECT p.late_after FROM public.attendance_location_policies p WHERE p.role_key = c.role_key),
    'today', _today,
    'server_now', now());
END $$;

-- 6. Same reach as the dashboard "Today's attendance" (dashboard_attendance_people) for one person.
CREATE OR REPLACE FUNCTION public.staff_attendance_can_view(_candidate uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH me AS (
    SELECT (select auth.uid()) uid, (select public.current_user_candidate_id()) cid, (select public.is_admin_user()) admin,
      ARRAY(SELECT unnest((select public.current_user_unit_ids())) UNION SELECT u.id FROM public.employee_scope_assignments esa
            JOIN public.units u ON u.id::text = esa.scope_id
            WHERE esa.candidate_id = (select public.current_user_candidate_id()) AND esa.scope_type = 'unit' AND u.status = 'active') units,
      (select public.current_user_explicit_permission('attendance', 'all_units', 'view')) all_units,
      (select public.current_user_module_access('dashboard', 'view')) allowed,
      (select public.current_user_explicit_permission('dashboard', 'w_attendance_today', 'view')) widget)
  SELECT EXISTS (
    SELECT 1 FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id CROSS JOIN me
     WHERE c.id = _candidate AND me.uid IS NOT NULL
       AND (c.id = me.cid OR (
         (me.admin OR (me.allowed AND me.widget IS DISTINCT FROM false))
         AND (me.admin OR me.all_units IS TRUE OR c.reports_to = me.cid
           OR EXISTS (SELECT 1 FROM public.candidate_reporting_managers r WHERE r.candidate_id = c.id AND r.manager_id = me.cid)
           OR ((c.unit_id = ANY (me.units) OR EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = ANY (me.units)))
               AND u.status = 'active')))));
$$;

-- 7. Staff Attendance for any day: every person in reach (present, late, absent, leave,
--    not marked, off), department counts, hours and OT. _group: staff | guards | all.
CREATE OR REPLACE FUNCTION public.staff_attendance_day(
  _date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date,
  _group text DEFAULT 'staff',
  _department uuid DEFAULT NULL,
  _search text DEFAULT '',
  _filter text DEFAULT 'all',
  _page integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
WITH me AS (
  SELECT (select auth.uid()) uid, (select current_user_candidate_id()) cid, (select is_admin_user()) admin,
    ARRAY(SELECT unnest((select current_user_unit_ids())) UNION SELECT u.id FROM employee_scope_assignments esa JOIN units u ON u.id::text = esa.scope_id
          WHERE esa.candidate_id = (select current_user_candidate_id()) AND esa.scope_type = 'unit' AND u.status = 'active') units,
    (select current_user_explicit_permission('attendance', 'all_units', 'view')) all_units,
    (select current_user_module_access('dashboard', 'view')) allowed,
    (select current_user_explicit_permission('dashboard', 'w_attendance_today', 'view')) widget,
    (now() AT TIME ZONE 'Asia/Kolkata')::date today
), roster AS MATERIALIZED (
  SELECT c.id, c.full_name, c.employee_code, c.role_key, c.department_id, d.name department, g.name designation, u.name unit_name,
         self_attendance_is_office_role(c.role_key) office, self_attendance_is_off_day(c.role_key, _date) off_day
  FROM candidates c LEFT JOIN departments d ON d.id = c.department_id LEFT JOIN designations g ON g.id = c.designation_id
  LEFT JOIN units u ON u.id = c.unit_id CROSS JOIN me
  WHERE me.uid IS NOT NULL AND (me.admin OR (me.allowed AND me.widget IS DISTINCT FROM false))
    AND c.status IN ('active', 'approved') AND c.is_enabled IS TRUE
    AND CASE coalesce(_group, 'staff') WHEN 'staff' THEN self_attendance_is_office_role(c.role_key)
          WHEN 'guards' THEN NOT self_attendance_is_office_role(c.role_key) ELSE true END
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
    (p.check_in_at IS NOT NULL AND pol.late_after IS NOT NULL AND (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::time > pol.late_after) late
  FROM roster r CROSS JOIN me
  LEFT JOIN marks m ON m.candidate_id = r.id
  LEFT JOIN self_attendance_punches p ON p.candidate_id = r.id AND p.punch_date = _date
    AND (me.admin OR me.all_units IS TRUE OR p.unit_id = ANY (me.units) OR r.id = me.cid
      OR EXISTS (SELECT 1 FROM candidates c WHERE c.id = r.id AND c.reports_to = me.cid)
      OR EXISTS (SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id = r.id AND cm.manager_id = me.cid))
  LEFT JOIN units pu ON pu.id = p.unit_id
  LEFT JOIN attendance_location_policies pol ON pol.role_key = r.role_key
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
  SELECT p.*, CASE WHEN p.hours IS NULL THEN NULL ELSE round(greatest(0, p.hours - p.shift_hours), 2) END ot_hours
  FROM people p WHERE _department IS NULL OR p.department_id = _department
), filtered AS MATERIALIZED (
  SELECT * FROM scoped
  WHERE NOT EXISTS (SELECT 1 FROM regexp_split_to_table(trim(coalesce(_search, '')), '\s+') w
                    WHERE w <> '' AND concat_ws(' ', full_name, employee_code, department, designation, unit_name, check_in_unit) NOT ILIKE '%' || w || '%')
    AND CASE coalesce(_filter, 'all') WHEN 'present' THEN status = 'present' WHEN 'late' THEN late
          WHEN 'absent' THEN status = 'absent' WHEN 'leave' THEN status = 'leave' WHEN 'not_marked' THEN status = 'not_marked'
          WHEN 'off' THEN status = 'off' WHEN 'on_duty' THEN on_duty ELSE true END
), page_rows AS (
  SELECT id, full_name, employee_code, role_key, department_id, department, designation, unit_name, check_in_unit,
         check_in_at, check_out_at, check_in_lat, check_in_lng, check_in_accuracy, check_in_place,
         status, late, on_duty, hours, ot_hours, shift_hours, codes
  FROM filtered ORDER BY full_name, id LIMIT 50 OFFSET greatest(0, least(coalesce(_page, 0), 10000)) * 50
)
SELECT jsonb_build_object(
  'date', _date,
  'total', (SELECT count(*) FROM scoped),
  'present', (SELECT count(*) FROM scoped WHERE status = 'present'),
  'late', (SELECT count(*) FROM scoped WHERE late),
  'absent', (SELECT count(*) FROM scoped WHERE status = 'absent'),
  'leave', (SELECT count(*) FROM scoped WHERE status = 'leave'),
  'notMarked', (SELECT count(*) FROM scoped WHERE status = 'not_marked'),
  'off', (SELECT count(*) FROM scoped WHERE status = 'off'),
  'onDuty', (SELECT count(*) FROM scoped WHERE on_duty),
  'departments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', n) ORDER BY name) FROM dept), '[]'::jsonb),
  'filteredTotal', (SELECT count(*) FROM filtered),
  'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.full_name, p.id) FROM page_rows p), '[]'::jsonb));
$function$;

-- 8. One person's month: one row per day with punch times, hours, OT, late, status and
--    the saved attendance marks, plus totals. Own month always; others need staff reach.
CREATE OR REPLACE FUNCTION public.attendance_person_month(_candidate uuid DEFAULT NULL, _month date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _cid uuid := coalesce(_candidate, public.current_user_candidate_id());
  _first date := date_trunc('month', coalesce(_month, (now() AT TIME ZONE 'Asia/Kolkata')::date))::date;
  _last date := (date_trunc('month', coalesce(_month, (now() AT TIME ZONE 'Asia/Kolkata')::date)) + interval '1 month - 1 day')::date;
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  c record;
  _late time;
  _days jsonb;
BEGIN
  IF auth.uid() IS NULL OR _cid IS NULL THEN RETURN NULL; END IF;
  IF NOT public.staff_attendance_can_view(_cid) THEN
    RAISE EXCEPTION 'You cannot view this person''s attendance.' USING ERRCODE = '42501';
  END IF;
  SELECT x.id, x.full_name, x.employee_code, x.role_key, d.name department, g.name designation
    INTO c FROM public.candidates x LEFT JOIN public.departments d ON d.id = x.department_id
    LEFT JOIN public.designations g ON g.id = x.designation_id WHERE x.id = _cid;
  SELECT p.late_after INTO _late FROM public.attendance_location_policies p WHERE p.role_key = c.role_key;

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
      'ot_hours', CASE WHEN s.hours IS NULL THEN NULL ELSE round(greatest(0, s.hours - s.shift), 2) END,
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

REVOKE ALL ON FUNCTION public.my_workday() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.staff_attendance_can_view(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.staff_attendance_day(date, text, uuid, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.attendance_person_month(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.self_punch_shift_hours(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.self_attendance_is_off_day(text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_workday() TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_attendance_can_view(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_attendance_day(date, text, uuid, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attendance_person_month(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.self_punch_shift_hours(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.self_attendance_is_off_day(text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.self_attendance_is_office_role(text) TO authenticated;
