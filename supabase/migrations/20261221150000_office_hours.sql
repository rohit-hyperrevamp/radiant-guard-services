-- Office hours (owner 21-Dec): office staff (every role except guard / field officer) start 9:30 AM,
-- late after 9:35 (5 min grace), end 6:00 PM — per role in Attendance Location Rules (shift_start /
-- late_after / shift_end). Pop-ups 15 min before start and at start, 10 min before end and at end
-- (Continue = overtime / End duty); logging out before the end = left early; after it = overtime.
alter table public.attendance_location_policies add column if not exists shift_start time;
alter table public.attendance_location_policies add column if not exists shift_end time;
insert into public.attendance_location_policies (role_key, mode, radius_m, capture_missing_coords, require_selfie, radar_track, late_after)
select r.key, 'home_unit', 300, true, false, false, null from public.roles r
 where r.key not in ('guard', 'field_officer', 'security_guard')
   and not exists (select 1 from public.attendance_location_policies p where p.role_key = r.key);
update public.attendance_location_policies set shift_start = '09:30', late_after = '09:35', shift_end = '18:00', updated_at = now()
 where role_key not in ('guard', 'field_officer', 'security_guard');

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
   WHERE da.candidate_id = me AND da.status IN ('accepted','pending') AND today BETWEEN da.duty_date AND da.end_date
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

CREATE OR REPLACE FUNCTION public.my_attendance_location_rule()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cid uuid := public.current_user_candidate_id();
  r record;
BEGIN
  IF _cid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.attendance_location_rule_for(_cid);
  RETURN jsonb_build_object(
    'mode', r.mode, 'radius_m', r.radius_m, 'capture_missing_coords', r.capture_missing_coords,
    'require_selfie', r.require_selfie, 'source', r.source,
    'shift_start', (SELECT to_char(p.shift_start, 'HH24:MI') FROM public.attendance_location_policies p JOIN public.candidates c ON c.role_key = p.role_key WHERE c.id = _cid),
    'shift_end', (SELECT to_char(p.shift_end, 'HH24:MI') FROM public.attendance_location_policies p JOIN public.candidates c ON c.role_key = p.role_key WHERE c.id = _cid),
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'latitude', x.latitude,
                        'longitude', x.longitude, 'isPrimary', x.is_primary,
                        'onOfficeNetwork', (public.office_network_person(_cid) AND coalesce(public.ip_on_office_network(public.request_client_ip(), x.id), false))))
                       FROM public.attendance_location_units_for(_cid, r.mode) x), '[]'::jsonb));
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
