-- Salary money (payroll snapshots, holds) only for people with Payroll or Invoice access in Access Control.
CREATE OR REPLACE FUNCTION public.current_user_sees_payroll_money() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR public.current_user_module_access('payroll','view') OR public.current_user_module_access('invoice','view');
$$;
GRANT EXECUTE ON FUNCTION public.current_user_sees_payroll_money() TO authenticated;
DROP POLICY IF EXISTS payroll_money_gate ON public.payroll_run_snapshots;
CREATE POLICY payroll_money_gate ON public.payroll_run_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_payroll_money()));
DROP POLICY IF EXISTS payroll_money_gate ON public.payroll_processing_holds;
CREATE POLICY payroll_money_gate ON public.payroll_processing_holds AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_payroll_money()));
