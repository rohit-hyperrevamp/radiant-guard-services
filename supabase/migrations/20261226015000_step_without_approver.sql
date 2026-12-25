-- A request that reaches a step nobody active can approve used to wait silently. Now Super Admin and the person who
-- asked are told, once per step. Same rule as workflow_step_approver_ids; the requester never counts as their own approver.
CREATE OR REPLACE FUNCTION public._tell_step_without_approver(_workflow text, _step integer, _title text, _requester uuid, _link text, _entity_type text, _entity uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _name text; c record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.workflow_step_approver_ids(_workflow, _step) x(id)
              WHERE x.id IS DISTINCT FROM _requester
                 OR EXISTS (SELECT 1 FROM public.candidates s WHERE s.id = x.id AND s.role_key = 'super_admin')) THEN RETURN; END IF;
  SELECT st.name INTO _name FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = _workflow AND st.step_order = _step AND st.is_active LIMIT 1;
  FOR c IN SELECT id FROM public.candidates WHERE role_key = 'super_admin' AND status IN ('active', 'approved') AND coalesce(is_enabled, true) LOOP
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(c.id), 'approval:no_approver', 'Nobody can approve: ' || coalesce(_title, 'a request'),
      'No active person is set for the step "' || coalesce(_name, 'Approval') || '". Decide it yourself, or choose an approver in Workflow Manager.',
      _link, _entity_type, _entity::text);
  END LOOP;
  IF _requester IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _requester AND role_key = 'super_admin') THEN
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_requester), 'own_request_waiting', 'Your request is waiting: ' || coalesce(_title, 'request'),
      'Nobody is set to approve the step "' || coalesce(_name, 'Approval') || '" yet. The Super Admin has been told.', '/admin/dashboard', _entity_type, _entity::text);
  END IF;
EXCEPTION WHEN others THEN NULL; -- a notice must never stop the request itself
END $$;

CREATE OR REPLACE FUNCTION public.approval_step_without_approver()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'rehire_requests' THEN
    PERFORM public._tell_step_without_approver(coalesce(NEW.workflow_key, 'rehire'), NEW.current_step_order, 'Rehire · ' || NEW.full_name,
      NEW.requested_by_candidate_id, '/admin/hr/joiners?rehire=' || NEW.id, 'rehire_request', NEW.id);
  ELSE
    PERFORM public._tell_step_without_approver(NEW.workflow_key, NEW.current_step, NEW.title, NEW.requested_by,
      '/admin/approvals?request=' || NEW.id, 'approval_request', NEW.id);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS zz_step_without_approver_new ON public.approval_requests;
CREATE TRIGGER zz_step_without_approver_new AFTER INSERT ON public.approval_requests
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.approval_step_without_approver();
DROP TRIGGER IF EXISTS zz_step_without_approver_moved ON public.approval_requests;
CREATE TRIGGER zz_step_without_approver_moved AFTER UPDATE OF current_step ON public.approval_requests
  FOR EACH ROW WHEN (NEW.status = 'pending' AND NEW.current_step IS DISTINCT FROM OLD.current_step) EXECUTE FUNCTION public.approval_step_without_approver();
DROP TRIGGER IF EXISTS zz_step_without_approver_new ON public.rehire_requests;
CREATE TRIGGER zz_step_without_approver_new AFTER INSERT ON public.rehire_requests
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.approval_step_without_approver();
DROP TRIGGER IF EXISTS zz_step_without_approver_moved ON public.rehire_requests;
CREATE TRIGGER zz_step_without_approver_moved AFTER UPDATE OF current_step_order ON public.rehire_requests
  FOR EACH ROW WHEN (NEW.status = 'pending' AND NEW.current_step_order IS DISTINCT FROM OLD.current_step_order) EXECUTE FUNCTION public.approval_step_without_approver();

-- Workflow Manager asks before saving: how many active people would this choice match? Same rule as workflow_step_matches.
CREATE OR REPLACE FUNCTION public.workflow_choice_people(_roles text[], _designations uuid[], _department uuid, _people uuid[])
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN NOT coalesce(public.current_user_is_backoffice(), false) THEN NULL ELSE (
    SELECT count(*)::int FROM public.candidates c
     WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true) AND
       CASE WHEN cardinality(coalesce(_people, '{}')) > 0 OR _department IS NOT NULL OR cardinality(coalesce(_designations, '{}')) > 0
         THEN c.id = ANY (coalesce(_people, '{}'))
           OR ((cardinality(coalesce(_designations, '{}')) > 0 OR _department IS NOT NULL)
               AND (cardinality(coalesce(_designations, '{}')) = 0 OR c.designation_id = ANY (_designations))
               AND (_department IS NULL OR c.department_id = _department))
         ELSE c.role_key = ANY (coalesce(_roles, '{}')) END) END;
$$;
REVOKE ALL ON FUNCTION public._tell_step_without_approver(text, integer, text, uuid, text, text, uuid), public.approval_step_without_approver() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.workflow_choice_people(text[], uuid[], uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workflow_choice_people(text[], uuid[], uuid, uuid[]) TO authenticated;
