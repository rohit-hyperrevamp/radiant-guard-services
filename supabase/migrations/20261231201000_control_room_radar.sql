-- Control room (owner 31-Dec): one full map of everybody on duty, and a short list of field officers, guards and
-- operations managers. Two switches in Access Control under Radar:
--   field_sense::control_room  = opens on the map, short menu, sees everyone on duty (explicit row only)
--   field_sense::show_drivers  = drivers are on this map too (explicit row only; off = transport manager only)
-- Read only: nothing here writes. Additive and safe to run twice.

-- Who the caller may see. One place for the board, the "not in yet" list and the people list.
CREATE OR REPLACE FUNCTION public._control_room_scope()
 RETURNS TABLE(id uuid, kind text, rule_key text, tracked boolean, show_mobile boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH me AS MATERIALIZED (
  SELECT (select auth.uid()) uid, (select current_user_candidate_id()) cid, (select is_admin_user()) admin,
    (select current_user_reviews_duty_proofs()) allowed, (select guard_absence_access_allowed()) active,
    (select current_user_unit_ids()) units,
    coalesce((select current_user_explicit_permission('attendance','all_units','view')), false)
      OR coalesce((select current_user_explicit_permission('field_sense','control_room','view')), false) everyone,
    coalesce((select current_user_explicit_permission('field_sense','show_drivers','view')), false) drivers,
    coalesce((select current_user_explicit_permission('field_sense','control_room','view')), false)
      OR (select current_user_module_access('employees','view')) phones
), c AS (
  SELECT x.id, x.unit_id, x.reports_to, x.non_billable, nullif(btrim(x.role_key), '') role_key,
    CASE WHEN x.role_key = 'transport' AND lower(btrim(d.name)) = 'driver' THEN 'driver'
         WHEN x.role_key = 'field_officer' THEN 'field_officer'
         WHEN x.role_key IN ('guard','security_guard') OR nullif(btrim(x.role_key), '') IS NULL THEN 'guard'
         WHEN x.role_key IN ('operations','operations_manager','vp_operations') THEN 'ops'
         ELSE 'staff' END kind
  FROM candidates x LEFT JOIN designations d ON d.id = x.designation_id
  WHERE x.is_enabled AND x.status IN ('active','approved')
)
SELECT c.id, c.kind, CASE WHEN c.kind = 'driver' THEN 'driver' ELSE coalesce(c.role_key, 'guard') END,
  -- "Show on Radar" (Attendance Location Rules): person > role > field officers and guards. Drivers need their own switch.
  CASE WHEN c.kind = 'driver' THEN me.drivers ELSE coalesce(lo.radar_track, lp.radar_track, c.kind IN ('field_officer','guard')) END,
  (me.admin OR me.phones)
FROM c CROSS JOIN me
LEFT JOIN attendance_location_overrides lo ON lo.candidate_id = c.id
LEFT JOIN attendance_location_policies lp ON lp.role_key = c.role_key
WHERE me.uid IS NOT NULL AND me.active AND (me.admin OR me.allowed)
  AND (c.kind <> 'driver' OR me.drivers)
  AND (c.kind <> 'guard' OR c.role_key IS NOT NULL OR NOT c.non_billable)
  AND (c.kind <> 'guard' OR EXISTS (SELECT 1 FROM units h WHERE h.id = c.unit_id AND h.status = 'active'))
  AND (me.admin OR me.everyone OR c.kind = 'field_officer' OR c.reports_to = me.cid
    OR EXISTS (SELECT 1 FROM candidate_reporting_managers m WHERE m.candidate_id = c.id AND m.manager_id = me.cid)
    OR (c.kind = 'guard' AND (c.unit_id = ANY (me.units)
      OR EXISTS (SELECT 1 FROM candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = ANY (me.units)))));
$function$;

-- The duty a person is on now (or ended today). A night duty that began yesterday counts until 16 hours have passed,
-- the same rule as the Start / End duty button (MAX_OPEN_SHIFT_HOURS).
CREATE OR REPLACE FUNCTION public._control_room_duties()
 RETURNS TABLE(punch_id uuid, candidate_id uuid, duty_date date, on_duty boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT DISTINCT ON (p.candidate_id) p.id, p.candidate_id, p.punch_date,
         p.check_out_at IS NULL AND now() - p.check_in_at <= interval '16 hours'
    FROM self_attendance_punches p
   WHERE p.check_in_at IS NOT NULL AND p.punch_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 1
     AND (p.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
          OR (p.check_out_at IS NULL AND now() - p.check_in_at <= interval '16 hours'))
   ORDER BY p.candidate_id, p.punch_date DESC;
$function$;

-- People who normally would be on duty by now and have not started: given duty, office hours, or their usual start
-- (middle of the last starts, at least 3 in 30 days and one in the last 4 days). Anyone already marked today is left out.
CREATE OR REPLACE FUNCTION public._control_room_missing()
 RETURNS TABLE(candidate_id uuid, starts time, source text, unit_id uuid, cannot_come text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH t AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date today, (now() AT TIME ZONE 'Asia/Kolkata')::time clock),
s AS MATERIALIZED (
  SELECT s.* FROM _control_room_scope() s
   WHERE s.tracked AND NOT EXISTS (SELECT 1 FROM _control_room_duties() d WHERE d.candidate_id = s.id)
), duty AS (
  SELECT DISTINCT ON (a.candidate_id) a.candidate_id, a.start_time, a.unit_id FROM duty_assignments a CROSS JOIN t
   WHERE NOT a.is_ot AND a.status = 'accepted' AND t.today BETWEEN a.duty_date AND a.end_date
   ORDER BY a.candidate_id, a.start_time
), usual AS (
  SELECT p.candidate_id,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::time)) secs
    FROM self_attendance_punches p CROSS JOIN t
   WHERE p.check_in_at IS NOT NULL AND p.punch_date BETWEEN t.today - 30 AND t.today - 1 AND p.candidate_id IN (SELECT id FROM s)
   GROUP BY p.candidate_id, t.today HAVING count(*) >= 3 AND max(p.punch_date) >= t.today - 4
), due AS (
  SELECT s.id, coalesce(d.start_time, pol.shift_start, time '00:00' + make_interval(secs => round(u.secs / 900) * 900)) starts,
    CASE WHEN d.start_time IS NOT NULL THEN 'duty' WHEN pol.shift_start IS NOT NULL THEN 'office' ELSE 'usual' END source,
    d.unit_id, pol.late_after
    FROM s LEFT JOIN duty d ON d.candidate_id = s.id
    LEFT JOIN attendance_location_policies pol ON pol.role_key = s.rule_key AND pol.shift_start IS NOT NULL
    LEFT JOIN usual u ON u.candidate_id = s.id
   WHERE d.candidate_id IS NOT NULL OR u.candidate_id IS NOT NULL
      OR (pol.shift_start IS NOT NULL AND NOT self_attendance_is_off_day(s.rule_key, (SELECT today FROM t)))
)
SELECT due.id, due.starts, due.source, due.unit_id,
  (SELECT concat_ws(': ', n.reason, nullif(btrim(n.note), '')) FROM shift_absence_notices n
    WHERE n.candidate_id = due.id AND n.notice_date = t.today AND n.status <> 'withdrawn' LIMIT 1)
FROM due CROSS JOIN t
WHERE t.clock > coalesce(CASE WHEN due.source = 'office' THEN due.late_after END, due.starts + interval '15 minutes')
  AND (due.starts <= time '23:44')
  AND NOT EXISTS (SELECT 1 FROM attendance_entries e WHERE e.candidate_id = due.id AND e.entry_date = t.today AND coalesce(e.code, '') <> '');
$function$;

-- The live board: everybody on duty now, and those who ended duty today. Small rows, no photos (asked for once, apart).
CREATE OR REPLACE FUNCTION public.control_room_board()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH s AS MATERIALIZED (SELECT * FROM _control_room_scope() WHERE tracked),
r AS (
  SELECT c.id, c.full_name AS name, c.employee_code AS code, s.kind, g.name AS role, u.name AS site,
    CASE WHEN s.show_mobile THEN c.mobile END AS mobile, d.on_duty AS on, d.duty_date AS date,
    p.check_in_at AS in_at, p.check_out_at AS out_at, p.check_in_photo_path AS selfie,
    CASE WHEN live.ok THEN p.last_lat ELSE p.check_in_lat END::float8 AS lat,
    CASE WHEN live.ok THEN p.last_lng ELSE p.check_in_lng END::float8 AS lng,
    CASE WHEN live.ok THEN p.last_seen_at ELSE p.check_in_at END AS seen_at, live.ok AS live,
    ((p.check_in_at AT TIME ZONE 'Asia/Kolkata')::time > coalesce(da.start_time + interval '15 minutes', pol.late_after)) IS TRUE AS late,
    k.passed, k.missed, k.ringing, v.visits, v.at_client
  FROM s JOIN _control_room_duties() d ON d.candidate_id = s.id
  JOIN self_attendance_punches p ON p.id = d.punch_id
  JOIN candidates c ON c.id = s.id
  LEFT JOIN designations g ON g.id = c.designation_id
  LEFT JOIN units u ON u.id = coalesce(p.unit_id, c.unit_id)
  LEFT JOIN attendance_location_policies pol ON pol.role_key = s.rule_key
  LEFT JOIN LATERAL (SELECT a.start_time FROM duty_assignments a WHERE a.candidate_id = s.id AND NOT a.is_ot
      AND a.status = 'accepted' AND d.duty_date BETWEEN a.duty_date AND a.end_date ORDER BY a.start_time LIMIT 1) da ON true
  CROSS JOIN LATERAL (SELECT p.last_seen_at IS NOT NULL AND p.last_lat IS NOT NULL AND p.last_lng IS NOT NULL
      AND abs(p.last_lat) <= 90 AND abs(p.last_lng) <= 180 AS ok) live
  LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x.status = 'passed') passed,
      count(*) FILTER (WHERE x.status IN ('missed','outside')) missed, count(*) FILTER (WHERE x.status = 'pending') ringing
      FROM presence_checks x WHERE x.candidate_id = s.id AND x.check_date = d.duty_date) k ON true
  LEFT JOIN LATERAL (SELECT count(*) visits, max(vu.name) FILTER (WHERE x.check_out_at IS NULL) at_client
      FROM field_visits x LEFT JOIN units vu ON vu.id = x.unit_id WHERE x.candidate_id = s.id AND x.visit_date = d.duty_date) v ON true
)
SELECT jsonb_build_object('at', now(), 'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(r)) ORDER BY r.name, r.id) FROM r), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.control_room_missing()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', c.id, 'name', c.full_name, 'code', c.employee_code, 'kind', s.kind,
      'role', g.name, 'site', u.name, 'mobile', CASE WHEN s.show_mobile THEN c.mobile END, 'starts', to_char(m.starts, 'HH24:MI'),
      'source', m.source, 'cannot_come', m.cannot_come)) ORDER BY m.starts, c.full_name), '[]'::jsonb)
    FROM _control_room_missing() m JOIN _control_room_scope() s ON s.id = m.candidate_id JOIN candidates c ON c.id = m.candidate_id
    LEFT JOIN designations g ON g.id = c.designation_id LEFT JOIN units u ON u.id = coalesce(m.unit_id, c.unit_id);
$function$;

-- The people list: field officers, guards and operations managers, 50 at a time, with today's status.
CREATE OR REPLACE FUNCTION public.control_room_people(_kind text DEFAULT 'all', _status text DEFAULT 'all', _search text DEFAULT '', _page integer DEFAULT 0)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH q AS (SELECT btrim(coalesce(_search, '')) txt), p AS MATERIALIZED (
  SELECT c.id, c.full_name AS name, c.employee_code AS code, s.kind, g.name AS role, u.name AS site, c.photo_thumb_url AS photo,
    CASE WHEN s.show_mobile THEN c.mobile END AS mobile, pu.check_in_at AS in_at, pu.check_out_at AS out_at, to_char(m.starts, 'HH24:MI') AS starts,
    m.cannot_come, (d.on_duty AND s.tracked) IS TRUE AS on_map,
    CASE WHEN d.on_duty THEN 'on' WHEN m.candidate_id IS NOT NULL THEN 'missing' ELSE 'off' END AS state
  FROM _control_room_scope() s JOIN candidates c ON c.id = s.id
  LEFT JOIN designations g ON g.id = c.designation_id
  LEFT JOIN _control_room_duties() d ON d.candidate_id = s.id LEFT JOIN self_attendance_punches pu ON pu.id = d.punch_id
  LEFT JOIN _control_room_missing() m ON m.candidate_id = s.id
  LEFT JOIN units u ON u.id = coalesce(pu.unit_id, m.unit_id, c.unit_id)
  WHERE s.kind IN ('field_officer','guard','ops')
), found AS MATERIALIZED (
  SELECT p.* FROM p, q WHERE NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q.txt, '\s+') w
    WHERE w <> '' AND concat_ws(' ', p.name, p.code, p.role, p.site, p.mobile) NOT ILIKE '%' || replace(replace(w, '%', '\%'), '_', '\_') || '%')
), kinds AS (SELECT * FROM found WHERE coalesce(_kind, 'all') = 'all' OR kind = _kind
), hit AS (SELECT * FROM kinds WHERE coalesce(_status, 'all') = 'all' OR state = _status
), pg AS (
  SELECT h.*, row_number() OVER (ORDER BY (q.txt <> '' AND h.code = q.txt) DESC, (q.txt <> '' AND h.name ILIKE q.txt || '%') DESC,
      array_position(ARRAY['on','missing','off'], h.state), h.name, h.id) n FROM hit h, q
)
SELECT jsonb_build_object('total', (SELECT count(*) FROM hit),
  'kinds', (SELECT jsonb_build_object('all', count(*), 'field_officer', count(*) FILTER (WHERE kind = 'field_officer'),
      'guard', count(*) FILTER (WHERE kind = 'guard'), 'ops', count(*) FILTER (WHERE kind = 'ops')) FROM found),
  'states', (SELECT jsonb_build_object('all', count(*), 'on', count(*) FILTER (WHERE state = 'on'),
      'off', count(*) FILTER (WHERE state = 'off'), 'missing', count(*) FILTER (WHERE state = 'missing')) FROM kinds),
  'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(pg) - 'n') ORDER BY pg.n) FROM pg
      WHERE pg.n > greatest(0, least(coalesce(_page, 0), 10000)) * 50 AND pg.n <= (greatest(0, least(coalesce(_page, 0), 10000)) + 1) * 50), '[]'::jsonb));
$function$;

REVOKE ALL ON FUNCTION public._control_room_scope(), public._control_room_duties(), public._control_room_missing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.control_room_board(), public.control_room_missing(), public.control_room_people(text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.control_room_board(), public.control_room_missing(), public.control_room_people(text, text, text, integer) TO authenticated;

-- Replaced: work_map_people (newest definition 20261231160000). One change: the control room switch reaches everyone, like
-- attendance::all_units does, so the day route (duty_day_route) opens for the same people as the control room map.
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
 (coalesce((select current_user_explicit_permission('attendance','all_units','view')),false) OR coalesce((select current_user_explicit_permission('field_sense','control_room','view')),false)) all_units,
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
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lat ELSE p.last_lat END lat,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lng ELSE p.last_lng END lng,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_accuracy ELSE p.last_accuracy END accuracy,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_at ELSE p.last_seen_at END located_at,
 CASE WHEN p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN 'check_in' ELSE 'telemetry' END location_source,u.name unit_name,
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
