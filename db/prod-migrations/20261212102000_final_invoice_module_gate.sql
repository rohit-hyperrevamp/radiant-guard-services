-- Final invoices (amounts) were readable by every back-office user whatever Access Control said.
-- Restrictive gate: only people who can open a finance register (Attendance, Payroll or Invoice) read them —
-- the shared status lookup (batch_period_statuses) runs as the user for all three registers.
CREATE OR REPLACE FUNCTION public.current_user_sees_finance_registers() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR public.current_user_module_access('invoice','view')
      OR public.current_user_module_access('payroll','view') OR public.current_user_module_access('attendance','view');
$$;
GRANT EXECUTE ON FUNCTION public.current_user_sees_finance_registers() TO authenticated;
DROP POLICY IF EXISTS finance_register_gate ON public.final_invoices;
CREATE POLICY finance_register_gate ON public.final_invoices AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_finance_registers()));
DROP POLICY IF EXISTS finance_register_gate ON public.final_invoice_units;
CREATE POLICY finance_register_gate ON public.final_invoice_units AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_finance_registers()));
