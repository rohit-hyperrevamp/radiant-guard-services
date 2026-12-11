-- Where each waiting item of a hiring workflow is in its approval chain (any workflow key), and whether
-- the signed-in person decides it now — used by Offer approvals (recruitment_onboarding) like New joiners.
CREATE OR REPLACE FUNCTION public.approval_chain_states(_workflow_key text)
RETURNS TABLE(entity_id uuid, request_id uuid, step_order int, step_name text, action_label text, step_count int, is_last boolean,
              can_act boolean, waiting_on text[], since timestamptz, last_nudged_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH steps AS (
    SELECT st.* FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key = _workflow_key AND st.is_active)
  SELECT r.entity_id, r.id, r.current_step, s.name, s.action_label,
    (SELECT count(*)::int FROM steps),
    r.current_step >= (SELECT max(step_order) FROM steps),
    public.is_admin_user() OR (coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id()), false)
                               AND r.requested_by IS DISTINCT FROM public.current_user_candidate_id()),
    ARRAY(SELECT c.full_name FROM public.candidates c
          WHERE c.id IN (SELECT public.workflow_step_approver_ids(_workflow_key, r.current_step)) ORDER BY 1 LIMIT 5),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action IN ('submitted','approved')), r.created_at),
    (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged')
  FROM public.approval_requests r LEFT JOIN steps s ON s.step_order = r.current_step
  WHERE r.workflow_key = _workflow_key AND r.status = 'pending'
    AND (public.current_user_sees_all_approvals()
         OR (public.current_user_sees_hiring() AND _workflow_key IN ('recruitment_onboarding','employee_onboarding'))
         OR r.requested_by = public.current_user_candidate_id()
         OR coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id()), false));
$$;
GRANT EXECUTE ON FUNCTION public.approval_chain_states(text) TO authenticated;
