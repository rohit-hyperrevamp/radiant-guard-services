-- Direct calls to the database by low-access sign-ins (guards, drivers, people without a module):
--  * own or colleagues' postings, departments and paid holidays could be changed,
--  * stock movements between other people, website deletion requests and company-wide duty totals could be read,
--  * three stock tables and the invoice month counts answered callers who were not signed in at all.
-- Screens are unchanged: every page that uses these already asks for the same access. Safe to run twice.

-- 1. Postings: only back-office staff (incl. field officers with sites) write them. Punch / duty / attendance
--    rules write through security-definer functions and are not affected.
DROP POLICY IF EXISTS backoffice_write_gate_ins ON public.candidate_units;
DROP POLICY IF EXISTS backoffice_write_gate_upd ON public.candidate_units;
DROP POLICY IF EXISTS backoffice_write_gate_del ON public.candidate_units;
CREATE POLICY backoffice_write_gate_ins ON public.candidate_units AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_is_backoffice()));
CREATE POLICY backoffice_write_gate_upd ON public.candidate_units AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_is_backoffice())) WITH CHECK ((SELECT public.current_user_is_backoffice()));
CREATE POLICY backoffice_write_gate_del ON public.candidate_units AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.current_user_is_backoffice()));

-- 2. Departments and holidays follow their Control Center page (Department Manager / Public Holiday Manager).
DO $$
DECLARE r record; ok text;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('departments', 'department_manager'), ('public_holidays', 'public_holiday_manager'),
                                 ('client_holidays', 'public_holiday_manager')) x(t, sub) LOOP
    EXECUTE format('DROP POLICY IF EXISTS control_center_write_ins ON public.%I', r.t);
    EXECUTE format('DROP POLICY IF EXISTS control_center_write_upd ON public.%I', r.t);
    EXECUTE format('DROP POLICY IF EXISTS control_center_write_del ON public.%I', r.t);
    ok := format('(SELECT public.is_admin_user() OR coalesce(public.current_user_action_allowed(''control_center'', %L, ''edit''), false))', r.sub);
    EXECUTE format('CREATE POLICY control_center_write_ins ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)', r.t, ok);
    EXECUTE format('CREATE POLICY control_center_write_upd ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', r.t, ok, ok);
    ok := format('(SELECT public.is_admin_user() OR coalesce(public.current_user_action_allowed(''control_center'', %L, ''delete''), false))', r.sub);
    EXECUTE format('CREATE POLICY control_center_write_del ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)', r.t, ok);
  END LOOP;
END $$;

-- 3. Stock papers: a person without back-office access sees only papers they are part of.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_transfers', 'inv_issuances'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS staff_data_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_data_gate ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (
      (SELECT public.current_user_is_backoffice())
      OR source_id::text = (SELECT public.current_user_candidate_id())::text
      OR destination_id::text = (SELECT public.current_user_candidate_id())::text)', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS staff_data_gate ON public.inv_transfer_lines;
CREATE POLICY staff_data_gate ON public.inv_transfer_lines AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_is_backoffice()) OR transfer_id IN (SELECT id FROM public.inv_transfers));
DROP POLICY IF EXISTS staff_data_gate ON public.inv_issuance_lines;
CREATE POLICY staff_data_gate ON public.inv_issuance_lines AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_is_backoffice()) OR issuance_id IN (SELECT id FROM public.inv_issuances));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_adjustments', 'inv_adjustment_lines'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS staff_data_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_data_gate ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.current_user_is_backoffice()))', t);
  END LOOP;
END $$;

-- 4. Nothing about stock, units or sheets for a caller who is not signed in.
ALTER POLICY "Scoped read inv_stock_movements" ON public.inv_stock_movements TO authenticated;
ALTER POLICY "Scoped read inv_transfers" ON public.inv_transfers TO authenticated;
ALTER POLICY "Scoped read inv_issuances" ON public.inv_issuances TO authenticated;
ALTER POLICY "Scoped read inv_goods_receipts" ON public.inv_goods_receipts TO authenticated;
ALTER POLICY "Scoped read attendance_sheets" ON public.attendance_sheets TO authenticated;
ALTER POLICY "Scoped read units" ON public.units TO authenticated;

-- 5. Website deletion requests hold names and phone numbers: administrators only.
DROP POLICY IF EXISTS "Staff can read deletion requests" ON public.data_deletion_requests;
DROP POLICY IF EXISTS "Admins read deletion requests" ON public.data_deletion_requests;
CREATE POLICY "Admins read deletion requests" ON public.data_deletion_requests FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 6. The month counts follow the row access of the invoice register behind them.
ALTER VIEW public.invoice_number_month_counts SET (security_invoker = true);
REVOKE ALL ON public.invoice_number_month_counts FROM anon;

-- 7. Company-wide totals and nightly jobs no screen calls: not for signed-in users.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
    ('dashboard_counts', 'dashboard_pnl_inputs', 'autofill_daily_attendance', 'ensure_annual_gpaip_deductions',
     'send_task_due_reminders', 'promote_due_contract_rates') LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
