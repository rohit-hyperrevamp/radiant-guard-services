-- Who handles office expenses, chosen on the Expenses page itself (owner 31-Dec): who may add, and who takes care of them
-- (sees everyone's, is already chosen under "Also inform"). These are the same Access Control rows of the person, nothing new to
-- keep in step; only those who may change Access Control may use it.
CREATE OR REPLACE FUNCTION public.office_expense_handlers()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND public.is_admin_user() THEN (
    SELECT jsonb_build_object('can_manage', true,
      'add', coalesce(jsonb_agg(p.j ORDER BY p.name) FILTER (WHERE p.adds), '[]'), 'supervisor', coalesce(jsonb_agg(p.j ORDER BY p.name) FILTER (WHERE p.sup), '[]'))
    FROM (SELECT trim(c.full_name) name, c.id IN (SELECT public._office_expense_people('add')) adds, c.id IN (SELECT public._office_expense_people('told')) sup,
        jsonb_build_object('id', c.id, 'name', trim(c.full_name), 'code', c.employee_code, 'note', concat_ws(' · ', g.name, d.name)) j
      FROM public.candidates c LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.departments d ON d.id = c.department_id
      WHERE c.id IN (SELECT public._office_expense_people('add') UNION SELECT public._office_expense_people('told'))) p)
  ELSE jsonb_build_object('can_manage', false, 'add', '[]'::jsonb, 'supervisor', '[]'::jsonb) END;
$function$;

CREATE OR REPLACE FUNCTION public.office_expense_handler_set(_person uuid, _job text, _on boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c record; adds boolean; sup boolean; all_ boolean; b_adds boolean; b_sup boolean; b_all boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_user() THEN RAISE EXCEPTION 'Only an admin can change who handles expenses.' USING errcode = '42501'; END IF;
  IF _job IS NULL OR _job NOT IN ('add', 'supervisor') OR _on IS NULL THEN RAISE EXCEPTION 'Unknown choice.'; END IF;
  SELECT * INTO c FROM public.candidates WHERE id = _person FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'This person was not found.'; END IF;
  IF _on AND (c.status <> 'active' OR NOT coalesce(c.is_enabled, true)) THEN RAISE EXCEPTION '% is not an active employee.', trim(c.full_name); END IF;
  IF _on AND NOT coalesce(c.non_billable, false) AND coalesce(c.role_key, '') IN ('', 'guard', 'employee') THEN RAISE EXCEPTION 'Choose someone from the office staff.'; END IF;
  SELECT _person IN (SELECT public._office_expense_people('add')), _person IN (SELECT public._office_expense_people('told')), _person IN (SELECT public._office_expense_people('all_expenses')) INTO adds, sup, all_;
  all_ := all_ AND NOT sup;  -- "sees everyone's" given on its own stays; the supervisor's goes with the job
  IF _job = 'add' THEN adds := _on; ELSE sup := _on; END IF;
  -- A person's own rows replace the whole module: write all of them, or none when the department / role already says the same.
  DELETE FROM public.access_overrides WHERE scope_type = 'employee' AND scope_id = _person AND module_key = 'office_expenses';
  SELECT _person IN (SELECT public._office_expense_people('add')), _person IN (SELECT public._office_expense_people('told')), _person IN (SELECT public._office_expense_people('all_expenses')) INTO b_adds, b_sup, b_all;
  all_ := all_ OR sup OR b_all;
  IF (adds, sup, all_) IS DISTINCT FROM (b_adds, b_sup, b_all) THEN
    INSERT INTO public.access_overrides (scope_type, scope_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
    SELECT 'employee', _person, 'office_expenses', v.s, v.v, v.e, false, false FROM (VALUES ('', adds OR all_, adds OR sup), ('add', adds, adds),
      ('all_expenses', all_, sup), ('told', sup, false), ('export', adds OR all_, false)) v(s, v, e);
  END IF;
  -- Orders still open follow the change, so the new person hears when the bill arrives.
  IF _job = 'supervisor' THEN
    UPDATE public.office_expenses SET inform = CASE WHEN _on THEN array_append(array_remove(inform, _person), _person) ELSE array_remove(inform, _person) END, updated_at = now()
     WHERE status IN ('draft', 'ordered') AND created_by <> _person AND (_person = ANY (inform)) IS DISTINCT FROM _on;
  END IF;
  RETURN public.office_expense_handlers();
END $function$;

REVOKE ALL ON FUNCTION public.office_expense_handlers(), public.office_expense_handler_set(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.office_expense_handlers(), public.office_expense_handler_set(uuid, text, boolean) TO authenticated;
