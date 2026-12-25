-- One question for the Approvals page: may the signed-in person decide this request now? Same rules as
-- approval_decide (step approver, or admin / Super Admin; own request = Super Admin only; reopening a closed
-- period = step approver or Super Admin only). Read-only; approval_decide still checks everything itself.
CREATE OR REPLACE FUNCTION public.approval_can_decide(_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT r.status = 'pending'
       AND (r.requested_by IS DISTINCT FROM public.current_user_candidate_id() OR public.current_user_is_super_admin())
       AND (public.current_user_is_super_admin()
            OR (r.workflow_key <> 'period_reopen'
                AND (public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('super_admin', 'admin')))
            OR EXISTS (SELECT 1 FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
                        WHERE d.key = r.workflow_key AND s.step_order = r.current_step
                          AND public.workflow_step_matches(s.id, public.current_user_candidate_id())))
      FROM public.approval_requests r WHERE r.id = _id), false);
$$;
REVOKE ALL ON FUNCTION public.approval_can_decide(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approval_can_decide(uuid) TO authenticated;
