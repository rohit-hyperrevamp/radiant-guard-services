-- Staff Attendance = our own staff (owner 30-Dec): an office role, or home at one of our own offices, or a salary with a
-- posting there. People without a role set were missing before; 'guards' is everyone else.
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
