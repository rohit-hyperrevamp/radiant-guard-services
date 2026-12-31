-- Transport shows Radiant's own drivers only: the non-billable ones (owner 31-Dec). A billable driver works at a client:
-- he stays on that client's attendance, payroll and invoice, but not on the transport team's lists.
BEGIN;
CREATE OR REPLACE FUNCTION public.transport_driver_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT c.id FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id
 WHERE c.is_enabled AND c.status IN ('active','approved')
   AND c.non_billable AND (lower(trim(coalesce(d.name,'')))='driver' OR EXISTS (SELECT 1 FROM transport_team_members t WHERE t.driver_id=c.id));
$function$;

CREATE OR REPLACE FUNCTION public.transport_is_driver(_cid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT _cid IS NOT NULL AND EXISTS (
  SELECT 1 FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id
  WHERE c.id=_cid AND c.is_enabled AND c.status IN ('active','approved')
    AND c.non_billable AND (lower(trim(coalesce(d.name,'')))='driver' OR EXISTS (SELECT 1 FROM transport_team_members t WHERE t.driver_id=c.id)));
$function$;

CREATE OR REPLACE FUNCTION public.current_user_transport_team_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT c.id FROM candidates c JOIN designations d ON d.id=c.designation_id
 WHERE (select auth.uid()) IS NOT NULL AND (select guard_absence_access_allowed()) AND c.is_enabled AND c.status IN ('active','approved') AND lower(d.name)='driver' AND c.non_billable
 AND ((select is_admin_user()) OR ((select current_user_module_access('vehicles','view')) AND
 ((EXISTS(SELECT 1 FROM transport_team_members t WHERE t.driver_id=c.id AND t.manager_id=(select current_user_candidate_id())) AND (select current_user_explicit_permission('vehicles','driver_team_all','view')) IS TRUE)
 OR c.reports_to=(select current_user_candidate_id()) OR EXISTS(SELECT 1 FROM candidate_reporting_managers r WHERE r.candidate_id=c.id AND r.manager_id=(select current_user_candidate_id()))
 OR c.unit_id=ANY((select current_user_unit_ids())::uuid[]) OR EXISTS(SELECT 1 FROM candidate_units cu WHERE cu.candidate_id=c.id AND cu.unit_id=ANY((select current_user_unit_ids())::uuid[])))));
$function$;

-- The manager's number counts current drivers only, not people who left.
CREATE OR REPLACE FUNCTION public.transport_drivers_register()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','drivers','view')
   OR public.current_user_has_permission('vehicles','trips','view')) THEN
  RAISE EXCEPTION 'You cannot see the drivers register' USING ERRCODE='42501';
 END IF;
 WITH ids AS (SELECT public.transport_driver_ids() id),
 rows AS (
  SELECT c.id, c.full_name, c.employee_code, c.mobile, c.photo_thumb_url, coalesce(d.name,'') designation, coalesce(u.name,'') unit_name,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.full_name,'mobile',m.mobile) ORDER BY m.full_name),'[]'::jsonb)
     FROM transport_team_members t JOIN candidates m ON m.id=t.manager_id WHERE t.driver_id=c.id) managers,
   p.check_in_at, p.check_out_at,
   (p.check_in_at IS NOT NULL OR EXISTS (SELECT 1 FROM attendance_entries e LEFT JOIN attendance_codes a ON a.code=e.code
      WHERE e.candidate_id=c.id AND e.entry_date=today AND coalesce(a.counts_as_present,false))) present,
   (SELECT jsonb_build_object('id',t.id,'status',t.status,'to_location',t.to_location,'purpose_kind',t.purpose_kind,'start_time',t.start_time,'vehicle_number',v.vehicle_number)
     FROM driver_trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id
     WHERE t.driver_id=c.id AND t.trip_date=today AND t.status IN ('pending','accepted','started')
     ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, t.start_time NULLS LAST LIMIT 1) trip,
   (SELECT count(*) FROM driver_trips t WHERE t.driver_id=c.id AND t.status='completed' AND t.trip_date >= today - 30) trips_30d,
   (SELECT coalesce(sum(e.amount),0) FROM vehicle_fuel_entries e WHERE e.submitted_by=c.id AND e.status='submitted') to_review,
   (SELECT coalesce(sum(e.amount),0) FROM vehicle_fuel_entries e WHERE e.submitted_by=c.id AND e.status='approved' AND public.vehicle_expense_reimbursable(e.payment_mode)) owed
  FROM candidates c JOIN ids ON ids.id=c.id
  LEFT JOIN designations d ON d.id=c.designation_id LEFT JOIN units u ON u.id=c.unit_id
  LEFT JOIN self_attendance_punches p ON p.candidate_id=c.id AND p.punch_date=today
 ),
 mgrs AS (
  SELECT m.id, m.full_name, m.mobile, m.employee_code, coalesce(d.name,'') designation, count(ids.id) drivers
  FROM transport_team_members t LEFT JOIN ids ON ids.id=t.driver_id JOIN candidates m ON m.id=t.manager_id LEFT JOIN designations d ON d.id=m.designation_id
  GROUP BY m.id, m.full_name, m.mobile, m.employee_code, d.name
 )
 SELECT jsonb_build_object(
  'drivers', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.full_name, r.id) FROM rows r),'[]'::jsonb),
  'managers', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.full_name) FROM mgrs m),'[]'::jsonb)) INTO out;
 RETURN out;
END $function$;
COMMIT;
