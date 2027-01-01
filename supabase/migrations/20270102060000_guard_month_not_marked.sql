-- My attendance: a day nobody has marked yet is 'Not marked' for a guard (was 'Absent'), and days before joining
-- are not shown. Display only: sheets, payroll and invoices do not read this function.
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
  SELECT x.id, x.full_name, x.employee_code, x.role_key, x.preferred_joining_date, d.name department, g.name designation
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
      (p.check_in_at IS NOT NULL AND p.check_out_at IS NULL AND now() - public._duty_since(p.id, p.check_in_at) <= interval '16 hours') is_on_duty,
      CASE WHEN p.check_in_at IS NULL THEN NULL ELSE coalesce(public.self_punch_shift_hours(_cid, p.unit_id), 8) END shift,
      public.self_attendance_is_off_day(c.role_key, dd.d) off_day
    FROM days dd
    LEFT JOIN public.self_attendance_punches p ON p.candidate_id = _cid AND p.punch_date = dd.d
    LEFT JOIN public.units pu ON pu.id = p.unit_id
    LEFT JOIN ent ON ent.d = dd.d
  ),
  shaped AS (
    SELECT r.*,
      coalesce((SELECT round(f.worked, 2) FROM public._flex_totals(r.id) f), round((extract(epoch FROM (coalesce(r.check_out_at, CASE WHEN r.is_on_duty THEN now() END) - r.check_in_at)) / 3600)::numeric, 2)) hours,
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
        -- Nothing marked and nothing started. Before joining there is no day to show; a guard's sheet often
        -- comes at month end, so his open days are 'not marked', never 'absent'.
        WHEN r.d < c.preferred_joining_date THEN 'upcoming'
        WHEN r.off_day THEN 'off'
        WHEN r.d = _today OR coalesce(nullif(btrim(c.role_key), ''), 'guard') = 'guard' THEN 'not_marked'
        ELSE 'absent' END status,
      (r.check_in_at IS NOT NULL AND _late IS NOT NULL AND (r.check_in_at AT TIME ZONE 'Asia/Kolkata')::time > _late) late,
      (r.check_in_at IS NOT NULL AND r.check_out_at IS NULL AND NOT r.is_on_duty) missed_logout
    FROM drows r
  )
  SELECT jsonb_agg(jsonb_build_object(
      'date', s.d, 'status', s.status, 'codes', s.codes, 'labels', s.labels, 'late', s.late, 'missed_logout', s.missed_logout,
      'check_in_at', s.check_in_at, 'check_out_at', s.check_out_at, 'hours', s.hours, 'shift_hours', s.shift,
      'ot_hours', CASE WHEN s.hours IS NULL THEN NULL
        WHEN EXISTS (SELECT 1 FROM public.self_duty_days f WHERE f.punch_id = s.id) THEN (SELECT round(f.ot, 2) FROM public._flex_totals(s.id) f)
        WHEN _end IS NOT NULL THEN round(greatest(0, extract(epoch FROM (coalesce(s.check_out_at, CASE WHEN s.is_on_duty THEN now() END)
             - greatest(s.check_in_at, (s.d + _end) AT TIME ZONE 'Asia/Kolkata'))) / 3600)::numeric, 2)
        ELSE round(greatest(0, s.hours - s.shift), 2) END,
      'parts', (SELECT jsonb_agg(jsonb_build_object('start', x.start_at, 'end', x.end_at) ORDER BY x.start_at) FROM public.self_duty_parts x WHERE x.punch_id = s.id HAVING count(*) > 1),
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
