-- Access faults found in the 1-Jan review.
-- 1. A person who only has Attendance edit may change just the sheet's own holiday switches on a client, at their own
--    sites. Everything else on a client (pay rules, billing, GST, location, people) needs Clients, Contracts or Sales edit.
CREATE OR REPLACE FUNCTION public.guard_client_identity()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE o jsonb; n jsonb; k text; sheet_only text[] := ARRAY['ph_enabled','ph_excluded_days','ph_excluded_candidate_ids','updated_at'];
BEGIN
  -- Database functions check access themselves (deals, approvals, imports); this is for direct edits.
  IF auth.uid() IS NULL OR current_user <> 'authenticated' THEN RETURN NEW; END IF;
  o := to_jsonb(OLD) - 'updated_at'; n := to_jsonb(NEW) - 'updated_at';
  IF o = n OR public.is_admin_user() OR COALESCE(public.current_user_module_access('organizations','edit'), false)
     OR COALESCE(public.current_user_action_allowed('organizations','unit_manager','edit'), false)
     OR COALESCE(public.current_user_module_access('contracts','edit'), false)
     OR COALESCE(public.current_user_module_access('sales_marketing','edit'), false) THEN RETURN NEW; END IF;
  FOREACH k IN ARRAY sheet_only LOOP o := o - k; n := n - k; END LOOP;
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'You can view this client but not change its details. Ask the Clients team.' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.current_user_can_manage_attendance_unit(NEW.id) OR NEW.id = ANY (public.current_user_unit_ids())) THEN
    RAISE EXCEPTION 'This client is not one of your sites.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

-- 2. A rehire request cannot change after it is sent (bank account, role, site, person): only its decision moves on.
CREATE OR REPLACE FUNCTION public.rehire_requests_locked_after_send()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW);
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user() THEN RETURN NEW; END IF;
  FOREACH k IN ARRAY ARRAY['status','current_step_order','rejection_reason','completed_at','new_candidate_id','new_employee_code','updated_at'] LOOP o := o - k; n := n - k; END LOOP;
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'A rehire request cannot be changed after it is sent. Cancel it and send a new one.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.rehire_requests_locked_after_send() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_rehire_requests_locked ON public.rehire_requests;
CREATE TRIGGER a0_rehire_requests_locked BEFORE UPDATE ON public.rehire_requests FOR EACH ROW EXECUTE FUNCTION public.rehire_requests_locked_after_send();

-- 3. The client list with guards' names is for office staff and field officers, not for every phone with a dashboard.
CREATE OR REPLACE FUNCTION public._charter_units_allowed()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND public.current_user_is_backoffice() AND (
       public.current_user_module_access('attendance', 'view')
    OR public.current_user_module_access('payroll', 'view')
    OR public.current_user_module_access('invoice', 'view')
    OR public.current_user_module_access('dashboard', 'view'));
$function$;

-- 4. A field officer edits only people of their own sites (the wider "employee editors" rule had no site limit).
ALTER POLICY "Employee editors update employees" ON public.candidates
  USING (status = ANY (ARRAY['approved','active','inactive']) AND (SELECT public.is_current_employee_active())
    AND (SELECT COALESCE(public.current_user_action_allowed('employees','edit','edit'), false))
    AND ((SELECT public.current_user_role_key()) IS DISTINCT FROM 'field_officer' OR (unit_id IS NOT NULL AND public.current_user_can_onboard_unit(unit_id))))
  WITH CHECK (status = ANY (ARRAY['approved','active','inactive']) AND (SELECT public.is_current_employee_active())
    AND (SELECT COALESCE(public.current_user_action_allowed('employees','edit','edit'), false))
    AND ((SELECT public.current_user_role_key()) IS DISTINCT FROM 'field_officer' OR (unit_id IS NOT NULL AND public.current_user_can_onboard_unit(unit_id))));

-- 5. Office staff log-in list: all for people who see all sites, else the people of your own office and those who report to you.
DO $do$ DECLARE d text; BEGIN
  SELECT pg_get_functiondef('public.nonbillable_live_status(date)'::regprocedure) INTO d;
  IF position($x$public.current_user_module_access('employees','view'))$x$ in d) = 0 THEN RAISE EXCEPTION 'nonbillable_live_status changed'; END IF;
  EXECUTE replace(d, $x$public.current_user_module_access('employees','view'))$x$, $x$((select public.current_user_module_access('employees','view'))
      and (coalesce((select public.current_user_action_allowed('attendance','all_units','view')), false)
           or c.unit_id in (select unnest(public.current_user_posted_unit_ids()))
           or c.reports_to = (select public.current_user_candidate_id())
           or exists (select 1 from public.candidate_reporting_managers m where m.candidate_id = c.id and m.manager_id = (select public.current_user_candidate_id())))))$x$);
END $do$;

-- 6. Attendance cards and sheet-reading jobs: only for sites you look after.
ALTER POLICY "attendance cards write" ON public.attendance_card_copies WITH CHECK ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())));
ALTER POLICY "attendance cards update" ON public.attendance_card_copies USING ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())))
  WITH CHECK ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())));
ALTER POLICY "attendance cards delete" ON public.attendance_card_copies USING ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())));
ALTER POLICY "Authenticated write scan jobs" ON public.attendance_scan_jobs WITH CHECK ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())));
ALTER POLICY "Authenticated update scan jobs" ON public.attendance_scan_jobs USING ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())))
  WITH CHECK ((SELECT public.current_user_module_access('attendance','edit')) AND (public.current_user_can_manage_attendance_unit(unit_id) OR unit_id = ANY (public.current_user_unit_ids())));

-- 7. The list of off-contract lines (names and days) is used by the submit check only.
REVOKE ALL ON FUNCTION public.attendance_sheet_off_contract_lines(uuid, date, date) FROM PUBLIC, anon, authenticated;
