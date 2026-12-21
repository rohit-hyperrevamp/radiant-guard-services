-- Show on Radar per role / person (owner 21-Dec): Attendance Location Rules switch.
-- Field officers and guards stay on by default; office roles start off. When on, the person
-- appears on Radar (log-in place + live position while Radiant is open), kind 'staff' for office roles.
alter table public.attendance_location_policies add column if not exists radar_track boolean;
alter table public.attendance_location_overrides add column if not exists radar_track boolean;
update public.attendance_location_policies set radar_track = (role_key in ('field_officer','guard')) where radar_track is null;
alter table public.attendance_location_policies alter column radar_track set default false;
update public.attendance_location_policies set radar_track = false where radar_track is null;
alter table public.attendance_location_policies alter column radar_track set not null;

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
 (select current_user_explicit_permission('attendance','all_units','view')) all_units,
 (select current_user_unit_ids()) units,(select guard_absence_access_allowed()) active
), roster AS MATERIALIZED (
 SELECT c.id,c.full_name,c.employee_code,c.role_key,c.unit_id,
 CASE WHEN _mode='transport' THEN 'driver' WHEN c.role_key='field_officer' THEN 'field_officer' WHEN c.role_key IN ('guard','security_guard') OR nullif(trim(c.role_key),'') IS NULL THEN 'guard' ELSE 'staff' END kind
 FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id CROSS JOIN me
 LEFT JOIN attendance_location_overrides lo ON lo.candidate_id=c.id LEFT JOIN attendance_location_policies lp ON lp.role_key=c.role_key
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
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lat ELSE p.last_lat END lat,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lng ELSE p.last_lng END lng,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_accuracy ELSE p.last_accuracy END accuracy,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_at ELSE p.last_seen_at END located_at,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN 'check_in' ELSE 'telemetry' END location_source,u.name unit_name,
 tr.trip_id,tr.trip_status,tr.trip_from,tr.trip_to,tr.trip_purpose,tr.trip_purpose_kind,tr.trip_start,tr.vehicle_number
 FROM roster r LEFT JOIN marks m ON m.candidate_id=r.id LEFT JOIN self_attendance_punches p ON p.candidate_id=r.id AND p.punch_date=_date LEFT JOIN units u ON u.id=coalesce(p.unit_id,r.unit_id)
 LEFT JOIN LATERAL (SELECT t.id trip_id,t.status trip_status,t.from_location trip_from,t.to_location trip_to,t.purpose trip_purpose,t.purpose_kind trip_purpose_kind,t.start_time trip_start,v.vehicle_number
   FROM driver_trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id
   WHERE _mode='transport' AND t.driver_id=r.id AND t.trip_date=_date AND t.status IN ('started','accepted','pending','completed')
   ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END, t.start_time NULLS LAST, t.created_at LIMIT 1) tr ON true
)
SELECT jsonb_build_object('total',(SELECT count(*) FROM people),'present',(SELECT count(*) FROM people WHERE present),'onDuty',(SELECT count(*) FROM people WHERE check_in_at IS NOT NULL AND check_out_at IS NULL),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.full_name,p.id) FROM people p WHERE _mode='transport' OR p.check_in_at IS NOT NULL),'[]'::jsonb));
$function$;
