-- inv_settings holds platform switches (login OTP, document verification, ESI rounding,
-- inventory alerts). Any signed-in user could insert/update/delete them (QA 12-Dec).
-- Writes now need: an admin, or Control Center › Platform Settings edit; payroll editors
-- may change only the ESI rounding switch, inventory editors only the inventory keys. Reads unchanged.
CREATE OR REPLACE FUNCTION public.inv_settings_can_write(_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT public.is_admin_user()
  OR public.current_user_has_permission('control_center', 'platform_settings', 'edit')
  OR (_key = 'payroll_esi_round_up' AND public.current_user_module_access('payroll', 'edit'))
  OR (_key IN ('low_stock_alert', 'approval_thresholds') AND public.current_user_module_access('inventory', 'edit'));
$function$;
REVOKE ALL ON FUNCTION public.inv_settings_can_write(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.inv_settings_can_write(text) TO authenticated;

DROP POLICY IF EXISTS "Authenticated write inv_settings" ON public.inv_settings;
DROP POLICY IF EXISTS "Authenticated update inv_settings" ON public.inv_settings;
DROP POLICY IF EXISTS "Authenticated delete inv_settings" ON public.inv_settings;
CREATE POLICY "Permitted insert inv_settings" ON public.inv_settings FOR INSERT TO authenticated
  WITH CHECK (public.inv_settings_can_write(key));
CREATE POLICY "Permitted update inv_settings" ON public.inv_settings FOR UPDATE TO authenticated
  USING (public.inv_settings_can_write(key)) WITH CHECK (public.inv_settings_can_write(key));
CREATE POLICY "Permitted delete inv_settings" ON public.inv_settings FOR DELETE TO authenticated
  USING (public.inv_settings_can_write(key));
