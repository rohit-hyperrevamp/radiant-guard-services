-- Staff-data gate (security). Before this, any signed-in guard (and any offboarded person
-- whose session was still open) could read every site's attendance, payroll runs and
-- snapshots, invoices, contracts and rates, MIS values, DigiLocker sessions and ~90 staff
-- records including Aadhaar and bank details, because several read policies are written as
-- "everyone except role X".
--
-- Fix: one RESTRICTIVE SELECT policy per sensitive table. Existing policies are unchanged.
-- Back-office staff (Access Control gives them any working module beyond the personal ones,
-- or the existing field-officer site rule) keep exactly the access they have today; everyone
-- else — guards, people with no role, offboarded people — reads only their own rows.
-- Simulated for every login before applying: only guards, blank-role accounts, inactive
-- accounts and one "Test User (OTP)" change.
BEGIN;

-- Two attendance triggers read contracts/attendance with the caller's rights; run them with
-- definer rights so a guard's punch is processed exactly as before (no identity use inside).
ALTER FUNCTION public.attendance_entries_keep_line_shift() SECURITY DEFINER;
ALTER FUNCTION public.enforce_reliever_extra_duty_only() SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.current_user_is_backoffice()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user()
      OR (public.is_current_employee_active() AND (
            EXISTS (SELECT 1 FROM public.current_user_effective_permissions() p
                     WHERE p.can_view
                       AND p.module_key NOT IN ('dashboard', 'notification_center', 'profile', 'my_attendance')
                       AND NOT (p.module_key = 'inventory' AND p.sub_module_key = 'my_inventory'))
         OR (public.current_user_role_key() = 'field_officer'
             AND cardinality(coalesce(public.current_user_unit_ids(), '{}'::uuid[])) > 0)));
$$;
REVOKE ALL ON FUNCTION public.current_user_is_backoffice() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_is_backoffice() TO authenticated, service_role;

-- Teammates and reporting managers for the personal dashboard: names/photos only.
CREATE OR REPLACE FUNCTION public.my_team_people()
RETURNS TABLE(id uuid, full_name text, employee_code text, photo_url text, date_of_birth date,
              approved_at timestamptz, created_at timestamptz, designation_id uuid, role_key text, unit_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT public.current_user_candidate_id() AS id),
  my_units AS (
    SELECT c.unit_id FROM public.candidates c, me WHERE c.id = me.id AND c.unit_id IS NOT NULL
    UNION SELECT cu.unit_id FROM public.candidate_units cu, me WHERE cu.candidate_id = me.id),
  people AS (
    SELECT c.id FROM public.candidates c WHERE c.unit_id IN (SELECT unit_id FROM my_units)
    UNION SELECT cu.candidate_id FROM public.candidate_units cu WHERE cu.unit_id IN (SELECT unit_id FROM my_units))
  SELECT c.id, c.full_name, c.employee_code, c.photo_url, c.date_of_birth, c.approved_at, c.created_at,
         c.designation_id, c.role_key, c.unit_id
  FROM public.candidates c, me
  WHERE c.id IN (SELECT id FROM people) AND c.id <> me.id
    AND c.status IN ('active', 'approved') AND public.is_current_employee_active()
  ORDER BY c.full_name;
$$;
CREATE OR REPLACE FUNCTION public.my_reporting_manager_people()
RETURNS TABLE(id uuid, full_name text, employee_code text, photo_url text, mobile text, email text,
              role_key text, designation_id uuid, is_primary boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.full_name, m.employee_code, m.photo_url, m.mobile, m.email, m.role_key, m.designation_id,
         (m.id = me.reports_to) AS is_primary
  FROM public.candidates me
  JOIN public.candidates m ON m.id = me.reports_to
     OR m.id IN (SELECT crm.manager_id FROM public.candidate_reporting_managers crm WHERE crm.candidate_id = me.id)
  WHERE me.id = public.current_user_candidate_id() AND public.is_current_employee_active();
$$;
REVOKE ALL ON FUNCTION public.my_team_people(), public.my_reporting_manager_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_team_people(), public.my_reporting_manager_people() TO authenticated, service_role;

-- Own rows stay readable for these
DROP POLICY IF EXISTS staff_data_gate ON public.attendance_entries;
CREATE POLICY staff_data_gate ON public.attendance_entries AS RESTRICTIVE FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.candidates;
CREATE POLICY staff_data_gate ON public.candidates AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id = (SELECT public.current_user_candidate_id()) OR mobile = (SELECT public.current_user_mobile())
         OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.candidate_units;
CREATE POLICY staff_data_gate ON public.candidate_units AS RESTRICTIVE FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.candidate_reporting_managers;
CREATE POLICY staff_data_gate ON public.candidate_reporting_managers AS RESTRICTIVE FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.attendance_role_choices;
CREATE POLICY staff_data_gate ON public.attendance_role_choices AS RESTRICTIVE FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.device_push_tokens;
CREATE POLICY staff_data_gate ON public.device_push_tokens AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.inv_stock_movements;
CREATE POLICY staff_data_gate ON public.inv_stock_movements AS RESTRICTIVE FOR SELECT TO authenticated
  USING (location_id::text = (SELECT public.current_user_candidate_id())::text OR (SELECT public.current_user_is_backoffice()));

-- Back-office only
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'payroll_runs','payroll_run_snapshots','final_invoices','final_invoice_units','invoice_number_registry',
    'invoice_extra_charges','invoice_number_client_tokens','invoice_number_series','client_contracts',
    'contract_resources','contract_rate_revisions','customers','mis_unit_values','mis_templates',
    'mis_template_columns','pt_site_allocations','digilocker_sessions','attendance_scan_jobs',
    'attendance_sheets','attendance_sheet_versions','attendance_uploads','inv_purchase_orders','inv_po_lines',
    'inv_goods_receipts','inv_goods_receipt_lines'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN RAISE NOTICE 'skip missing %', t; CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS staff_data_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_data_gate ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.current_user_is_backoffice()))', t);
  END LOOP;
END $$;

COMMIT;
-- Rollback: DROP POLICY staff_data_gate ON <each table>; ALTER FUNCTION ... SECURITY INVOKER (both triggers).
