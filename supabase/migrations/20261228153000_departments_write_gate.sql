-- Departments: any signed-in person (guards too) could add, rename or delete one through the API; only the
-- head was protected. Writing now needs the same right as setting the head: Control Center edit, with the
-- Department Manager switch not turned off. Reading is unchanged. Safe to run twice.
CREATE OR REPLACE FUNCTION public.current_user_can_edit_departments()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce(public.is_admin_user() OR (
    public.current_user_module_access('control_center','edit')
    AND public.current_user_explicit_permission('control_center','department_manager','edit') IS DISTINCT FROM false), false);
$function$;
REVOKE ALL ON FUNCTION public.current_user_can_edit_departments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_edit_departments() TO authenticated, service_role;

DROP POLICY IF EXISTS departments_write_gate_ins ON public.departments;
DROP POLICY IF EXISTS departments_write_gate_upd ON public.departments;
DROP POLICY IF EXISTS departments_write_gate_del ON public.departments;
CREATE POLICY departments_write_gate_ins ON public.departments AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_can_edit_departments()));
CREATE POLICY departments_write_gate_upd ON public.departments AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_edit_departments())) WITH CHECK ((SELECT public.current_user_can_edit_departments()));
CREATE POLICY departments_write_gate_del ON public.departments AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.current_user_can_edit_departments()));
