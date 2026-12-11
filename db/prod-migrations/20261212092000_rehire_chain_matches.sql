-- Rehire approvals honour every approver type Workflow Manager offers (roles, designations,
-- department, named people) — before, only the step's single role counted, in the database and app.
CREATE OR REPLACE FUNCTION public.current_user_can_action_rehire(_request_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR EXISTS (
    SELECT 1 FROM public.rehire_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    JOIN public.workflow_steps s ON s.workflow_id = d.id AND s.step_order = r.current_step_order AND s.is_active
    WHERE r.id = _request_id AND public.workflow_step_matches(s.id, public.current_user_candidate_id()));
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_rehire_participant() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR public.current_user_in_workflow('rehire')
      OR coalesce(public.current_user_sees_hiring(), false) OR public.current_user_sees_all_approvals();
$$;

-- Which pending rehires the signed-in person decides now.
CREATE OR REPLACE FUNCTION public.my_actionable_rehire_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT r.id FROM public.rehire_requests r WHERE r.status = 'pending' AND public.current_user_can_action_rehire(r.id);
$$;
GRANT EXECUTE ON FUNCTION public.my_actionable_rehire_ids() TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_rehire_current_approver()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_step record; c uuid; u uuid;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.current_step_order = OLD.current_step_order AND OLD.status = 'pending' THEN RETURN NEW; END IF;
  SELECT s.name INTO v_step FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
   WHERE d.key = NEW.workflow_key AND s.is_active AND s.step_order = NEW.current_step_order LIMIT 1;
  FOR c IN SELECT public.workflow_step_approver_ids(NEW.workflow_key, NEW.current_step_order) LOOP
    u := public.get_user_id_by_candidate_id(c);
    IF u IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.notifications n WHERE n.user_id = u AND n.entity_type = 'rehire_request'
        AND n.entity_id = NEW.id::text AND n.type = 'rehire_request_pending' AND n.read_at IS NULL) THEN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
      VALUES (u, NEW.requested_by, 'rehire_request_pending', 'Rehire pending: ' || coalesce(v_step.name, 'approval'),
        coalesce(nullif(NEW.full_name, ''), 'A rehire request') || ' is waiting for your approval.',
        '/admin/hr/joiners?rehire=' || NEW.id::text, 'rehire_request', NEW.id::text);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
