-- A field officer (or any manager with Employees edit) could give a working guard an office role such as HR, or move
-- them into a department or designation that opens office modules, and that person then saw every employee's bank
-- details, payroll and invoices. Access Control already says who may add office staff (Employees › non-billable);
-- the same switch now decides who may turn someone into office staff. The login mobile of office staff follows the same
-- rule: whoever changes it can sign in as that person.
CREATE OR REPLACE FUNCTION public.guard_candidate_office_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR (NEW.role_key IS NOT DISTINCT FROM OLD.role_key
         AND NEW.department_id IS NOT DISTINCT FROM OLD.department_id
         AND NEW.designation_id IS NOT DISTINCT FROM OLD.designation_id
         AND NEW.mobile IS NOT DISTINCT FROM OLD.mobile)
     OR public.is_admin_user()
     OR COALESCE(public.current_user_explicit_permission('employees', 'non_billable', 'edit'), false) THEN
    RETURN NEW;
  END IF;
  IF NEW.role_key IS DISTINCT FROM OLD.role_key AND COALESCE(NEW.role_key, '') NOT IN ('', 'guard', 'field_officer') THEN
    RAISE EXCEPTION 'Only HR or leadership can give an office role' USING ERRCODE = '42501';
  END IF;
  IF NEW.mobile IS DISTINCT FROM OLD.mobile AND COALESCE(OLD.role_key, '') NOT IN ('', 'guard', 'field_officer') THEN
    RAISE EXCEPTION 'Only HR or leadership can change the login mobile of office staff' USING ERRCODE = '42501';
  END IF;
  -- Department / designation: never one that opens more than the person making the change has.
  IF EXISTS (
    SELECT 1
    FROM public.access_overrides o
    LEFT JOIN public.current_user_effective_permissions() p
      ON p.module_key = o.module_key AND COALESCE(p.sub_module_key, '') = COALESCE(o.sub_module_key, '')
    WHERE ((o.scope_type = 'department' AND o.scope_id = NEW.department_id AND NEW.department_id IS DISTINCT FROM OLD.department_id)
        OR (o.scope_type = 'designation' AND o.scope_id = NEW.designation_id AND (o.department_id IS NULL OR o.department_id = NEW.department_id)
            AND (NEW.designation_id, NEW.department_id) IS DISTINCT FROM (OLD.designation_id, OLD.department_id)))
      AND ((o.can_view AND NOT COALESCE(p.can_view, false)) OR (o.can_edit AND NOT COALESCE(p.can_edit, false))
        OR (o.can_delete AND NOT COALESCE(p.can_delete, false)) OR (o.can_approve AND NOT COALESCE(p.can_approve, false)))
  ) THEN
    RAISE EXCEPTION 'Only HR or leadership can move someone into an office department or designation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_candidate_office_access() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_candidate_office_access ON public.candidates;
CREATE TRIGGER guard_candidate_office_access
  BEFORE UPDATE OF role_key, department_id, designation_id, mobile ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.guard_candidate_office_access();
