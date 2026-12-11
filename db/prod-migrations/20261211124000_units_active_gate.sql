-- Sites (units) are readable only by active employees or back office; an offboarded person's
-- leftover access token (valid up to 1h) reads nothing. Existing unit policies are unchanged.
DROP POLICY IF EXISTS staff_data_gate ON public.units;
CREATE POLICY staff_data_gate ON public.units AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.is_current_employee_active()) OR (SELECT public.current_user_is_backoffice()));
