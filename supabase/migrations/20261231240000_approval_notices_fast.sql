-- Sending anything for approval timed out (8 s limit): the notice step tested every person in the company one by
-- one (16.5 s). It now asks workflow_step_approver_ids for the approvers of the step: same people, 0.05 s.
CREATE OR REPLACE FUNCTION public.approval_notify_step(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s record; c record; who text;
BEGIN
  SELECT full_name INTO who FROM public.candidates WHERE id = _req.requested_by;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = _req.workflow_key AND st.step_order = _req.current_step AND st.is_active LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  FOR c IN SELECT x.id FROM public.workflow_step_approver_ids(_req.workflow_key, _req.current_step,
                                                              public.hiring_side(_req.workflow_key, _req.entity_id)) x(id) LOOP
    PERFORM public.approval_notify(c.id, _req, 'Approval needed: ' || _req.title,
      coalesce(who,'Someone') || ' sent a request for your approval (' || s.name || ').');
  END LOOP;
END $function$;
