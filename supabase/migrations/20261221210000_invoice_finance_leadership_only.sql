-- Invoice is for the finance team and leadership only (owner 21-Dec).
--   • keep: finance / accounts roles (+ Finance AGM designation row), leadership (view), super admin.
--   • off: admin, hr, legal role rows and the 5 Operations employee grants.
--   • the "admin" role no longer opens Invoice automatically: current_user_module_access follows Access Control
--     for invoice (front end: ADMIN_FOLLOWS_ACCESS_CONTROL in src/lib/rbac.ts). Super Admin is unchanged.
-- Backups: _bak_invoice_access_20261221_roles / _overrides.
BEGIN;
CREATE TABLE IF NOT EXISTS public._bak_invoice_access_20261221_roles AS
  SELECT * FROM public.role_permissions WHERE module_key = 'invoice';
CREATE TABLE IF NOT EXISTS public._bak_invoice_access_20261221_overrides AS
  SELECT * FROM public.access_overrides WHERE module_key = 'invoice';

UPDATE public.role_permissions SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now()
 WHERE module_key = 'invoice' AND role_key IN ('admin', 'hr', 'legal');

-- Employee grants to people outside the finance team (Operations) → explicit "no".
UPDATE public.access_overrides a SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now()
  FROM public.candidates c
  LEFT JOIN public.departments d ON d.id = c.department_id
 WHERE a.module_key = 'invoice' AND a.scope_type = 'employee' AND a.scope_id = c.id
   AND coalesce(d.name, '') NOT IN ('Finance', 'Accounts', 'Leadership')
   AND coalesce(c.role_key, '') NOT IN ('finance', 'accounts', 'leadership', 'super_admin')
   AND (a.can_view OR a.can_edit OR a.can_delete OR a.can_approve);

CREATE OR REPLACE FUNCTION public.current_user_module_access(_module_key text, _action text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(public.current_user_role_key(), '') = 'super_admin'
    OR (COALESCE(public.current_user_role_key(), '') = 'admin' AND _module_key <> 'invoice')
    OR EXISTS (
    SELECT 1 FROM public.current_user_effective_permissions() p
    WHERE p.module_key = _module_key AND CASE _action
      WHEN 'view' THEN p.can_view OR p.can_edit OR p.can_delete OR p.can_approve
      WHEN 'edit' THEN p.can_edit OR p.can_delete
      WHEN 'delete' THEN p.can_delete WHEN 'approve' THEN p.can_approve ELSE false END);
$function$;
COMMIT;
