-- Access test (26-Dec): the screens already hid these, but the database would have accepted them.
-- 1) Attendance marks: written only by people whose Access Control gives them an attendance action.
-- 2) Extra invoice charges (client money): read like final invoices, never by field officers.
-- 3) A client's name, organisation, status, GST and billing address: only with Organizations, Contracts or Sales edit.
CREATE OR REPLACE FUNCTION public.current_user_writes_attendance()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user()
      OR COALESCE(public.current_user_module_access('attendance','edit'), false)
      OR COALESCE(public.current_user_module_access('attendance','approve'), false)
      OR EXISTS (SELECT 1 FROM unnest(ARRAY['mark','upload','submit','approve','amend','reopen']) a
                  WHERE COALESCE(public.current_user_explicit_permission('attendance', a, 'edit'), false));
$function$;
REVOKE ALL ON FUNCTION public.current_user_writes_attendance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_writes_attendance() TO authenticated;

DROP POLICY IF EXISTS attendance_marks_insert_by_access ON public.attendance_entries;
CREATE POLICY attendance_marks_insert_by_access ON public.attendance_entries AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_writes_attendance()));
DROP POLICY IF EXISTS attendance_marks_update_by_access ON public.attendance_entries;
CREATE POLICY attendance_marks_update_by_access ON public.attendance_entries AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_writes_attendance()));
DROP POLICY IF EXISTS attendance_marks_delete_by_access ON public.attendance_entries;
CREATE POLICY attendance_marks_delete_by_access ON public.attendance_entries AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.current_user_writes_attendance()));

DROP POLICY IF EXISTS finance_register_gate ON public.invoice_extra_charges;
CREATE POLICY finance_register_gate ON public.invoice_extra_charges AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_finance_registers()) AND COALESCE((SELECT public.current_user_role_key()), '') <> 'field_officer');

CREATE OR REPLACE FUNCTION public.guard_client_identity()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); k text;
BEGIN
  -- Database functions check access themselves (deals, approvals, imports); this is for direct edits.
  IF auth.uid() IS NULL OR current_user <> 'authenticated' THEN RETURN NEW; END IF;
  FOREACH k IN ARRAY ARRAY['code','name','alias_name','customer_id','status','gst_number','gstin','billing_name','billing_address','billing_address1','billing_address2','billing_state','billing_pincode'] LOOP
    IF (o -> k) IS DISTINCT FROM (n -> k) THEN
      IF public.is_admin_user() OR COALESCE(public.current_user_module_access('organizations','edit'), false)
         OR COALESCE(public.current_user_action_allowed('organizations','unit_manager','edit'), false)
         OR COALESCE(public.current_user_module_access('contracts','edit'), false)
         OR COALESCE(public.current_user_module_access('sales_marketing','edit'), false) THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'You can view this client but not change its name or billing details. Ask the Clients team.' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS a0_client_identity_guard ON public.units;
CREATE TRIGGER a0_client_identity_guard BEFORE UPDATE ON public.units FOR EACH ROW EXECUTE FUNCTION public.guard_client_identity();
