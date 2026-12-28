-- Company assets (properties, loans, asset expenses) are for leadership and the Super Admin only (owner 28-Dec).
-- The "admin" role follows Access Control here, as it already does for Invoice. Safe to run twice.
UPDATE public.role_permissions SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now()
 WHERE module_key = 'assets' AND role_key NOT IN ('leadership', 'super_admin') AND (can_view OR can_edit OR can_delete OR can_approve);
UPDATE public.access_overrides a SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now()
 WHERE a.module_key = 'assets' AND (a.can_view OR a.can_edit OR a.can_delete OR a.can_approve)
   AND NOT (a.scope_type = 'employee' AND EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = a.scope_id AND c.role_key IN ('leadership', 'super_admin')));

CREATE OR REPLACE FUNCTION public.current_user_module_access(_module_key text, _action text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(public.current_user_role_key(), '') = 'super_admin'
    OR (COALESCE(public.current_user_role_key(), '') = 'admin' AND _module_key NOT IN ('invoice', 'assets'))
    OR EXISTS (
    SELECT 1 FROM public.current_user_effective_permissions() p
    WHERE p.module_key = _module_key AND CASE _action
      WHEN 'view' THEN p.can_view OR p.can_edit OR p.can_delete OR p.can_approve
      WHEN 'edit' THEN p.can_edit OR p.can_delete
      WHEN 'delete' THEN p.can_delete WHEN 'approve' THEN p.can_approve ELSE false END);
$function$;

DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['properties','property_documents','property_expenses','property_loan_payments','property_loans'] LOOP
    EXECUTE format('ALTER POLICY assets_module_gate ON public.%I USING ((SELECT public.current_user_module_access(''assets'', ''view''))) WITH CHECK ((SELECT public.current_user_module_access(''assets'', ''view'')))', t);
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION public.asset_file_allowed(_path text, _action text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.current_user_is_super_admin() OR (
    public.current_user_module_access('assets', CASE WHEN _action = 'view' THEN 'view' ELSE _action END)
    AND public.current_user_action_allowed('assets',
          CASE split_part(_path, '/', 1) WHEN 'properties' THEN 'asset_inventory'
                                         WHEN 'expenses' THEN 'expense_manager' ELSE '__none__' END,
          _action) IS NOT FALSE
    AND split_part(_path, '/', 1) IN ('properties', 'expenses'));
$function$;
