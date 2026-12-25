-- 1) Leadership is a top role: only an admin may give it, or change the login mobile / role of someone who holds it.
CREATE OR REPLACE FUNCTION public.guard_candidate_access_fields()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user()
     OR COALESCE(public.current_user_role_key(), '') IN ('super_admin','admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.role_key IS DISTINCT FROM OLD.role_key
     OR NEW.designation_id IS DISTINCT FROM OLD.designation_id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.mobile IS DISTINCT FROM OLD.mobile THEN
    IF OLD.id = public.current_user_candidate_id() THEN
      RAISE EXCEPTION 'You cannot change your own role, designation, department or phone' USING ERRCODE = '42501';
    END IF;
    IF NEW.role_key IN ('super_admin','admin') THEN
      RAISE EXCEPTION 'Only an admin can grant admin access' USING ERRCODE = '42501';
    END IF;
    IF NEW.role_key = 'leadership' AND OLD.role_key IS DISTINCT FROM 'leadership' THEN
      RAISE EXCEPTION 'Only an admin can give the Leadership role' USING ERRCODE = '42501';
    END IF;
    IF OLD.role_key IN ('super_admin','admin','leadership')
       AND (NEW.role_key IS DISTINCT FROM OLD.role_key OR NEW.mobile IS DISTINCT FROM OLD.mobile) THEN
      RAISE EXCEPTION 'Only an admin can change the role or login mobile of a Leadership or Admin person' USING ERRCODE = '42501';
    END IF;
    IF OLD.status IN ('approved','active','inactive')
       AND public.current_user_action_allowed('employees','edit','edit') IS FALSE THEN
      RAISE EXCEPTION 'You do not have permission to edit employee details' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_candidate_privileged_insert()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.is_admin_user()
     or coalesce(public.current_user_role_key(), '') in ('super_admin', 'admin') then
    return new;
  end if;
  if new.role_key in ('super_admin', 'admin', 'leadership') then
    raise exception 'Only an admin can give Admin or Leadership access' using errcode = '42501';
  end if;
  return new;
end $function$;

-- 2) Access Control saves in one step: a failed save can no longer leave a role or a person without any access.
--    Runs as the signed-in person, so the existing admin-only table rules decide who may save.
CREATE OR REPLACE FUNCTION public.save_role_permissions(_role_key text, _rows jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'Only an admin can change access' USING ERRCODE = '42501'; END IF;
  DELETE FROM role_permissions WHERE role_key = _role_key;
  INSERT INTO role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
  SELECT _role_key, r.module_key, coalesce(r.sub_module_key, ''), coalesce(r.can_view, false), coalesce(r.can_edit, false),
         coalesce(r.can_delete, false), coalesce(r.can_approve, false)
    FROM jsonb_to_recordset(coalesce(_rows, '[]')) r(module_key text, sub_module_key text, can_view boolean, can_edit boolean, can_delete boolean, can_approve boolean);
END $$;

CREATE OR REPLACE FUNCTION public.save_access_overrides(_scope text, _scope_id uuid, _department_id uuid, _rows jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'Only an admin can change access' USING ERRCODE = '42501'; END IF;
  DELETE FROM access_overrides WHERE scope_type::text = _scope AND scope_id = _scope_id
     AND (_scope = 'employee' OR department_id IS NOT DISTINCT FROM _department_id);
  INSERT INTO access_overrides(scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
  SELECT _scope, _scope_id, _department_id, r.module_key, coalesce(r.sub_module_key, ''), coalesce(r.can_view, false), coalesce(r.can_edit, false),
         coalesce(r.can_delete, false), coalesce(r.can_approve, false)
    FROM jsonb_to_recordset(coalesce(_rows, '[]')) r(module_key text, sub_module_key text, can_view boolean, can_edit boolean, can_delete boolean, can_approve boolean);
END $$;
REVOKE ALL ON FUNCTION public.save_role_permissions(text, jsonb), public.save_access_overrides(text, uuid, uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_role_permissions(text, jsonb), public.save_access_overrides(text, uuid, uuid, jsonb) TO authenticated;

-- 3) Sites and attendance sheets: direct writes need the module AND the site in reach.
--    (Guards' own log in / log out and location capture run through server functions and are not affected.)
CREATE OR REPLACE FUNCTION public.current_user_can_write_unit(_kind text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT public.is_admin_user() OR (public.current_user_is_backoffice() AND CASE _kind
    WHEN 'site' THEN public.current_user_module_access('organizations','edit') OR public.current_user_module_access('contracts','edit')
                  OR public.current_user_module_access('sales_marketing','edit') OR public.current_user_module_access('attendance','edit')
    ELSE public.current_user_can_process_payroll() OR public.current_user_module_access('attendance','edit') OR public.current_user_module_access('attendance','approve')
      OR public.current_user_module_access('payroll','edit') OR public.current_user_module_access('payroll','approve')
      OR public.current_user_module_access('invoice','edit') OR public.current_user_module_access('invoice','approve')
      OR public.current_user_role_key() = 'field_officer' END);
$$;
REVOKE ALL ON FUNCTION public.current_user_can_write_unit(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_write_unit(text) TO authenticated;

DROP POLICY IF EXISTS site_write_gate_ins ON public.units;
CREATE POLICY site_write_gate_ins ON public.units AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_write_unit('site')));
DROP POLICY IF EXISTS site_write_gate_upd ON public.units;
CREATE POLICY site_write_gate_upd ON public.units AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.current_user_can_write_unit('site'))) WITH CHECK ((SELECT public.current_user_can_write_unit('site')));
DROP POLICY IF EXISTS site_write_gate_del ON public.units;
CREATE POLICY site_write_gate_del ON public.units AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.current_user_module_access('organizations','delete')));

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_sheets','attendance_sheet_versions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS sheet_write_gate_ins ON public.%I', t);
    EXECUTE format('CREATE POLICY sheet_write_gate_ins ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_write_unit(''sheet'')))', t);
    EXECUTE format('DROP POLICY IF EXISTS sheet_write_gate_upd ON public.%I', t);
    EXECUTE format('CREATE POLICY sheet_write_gate_upd ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.current_user_can_write_unit(''sheet''))) WITH CHECK ((SELECT public.current_user_can_write_unit(''sheet'')))', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS sheet_write_gate_del ON public.attendance_sheets;
CREATE POLICY sheet_write_gate_del ON public.attendance_sheets AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.is_admin_user()));
