-- Speed (26-Dec): same rows as before; only the approver lookup changed (once per step).
CREATE OR REPLACE FUNCTION public.pending_overview()
 RETURNS TABLE(kind text, id uuid, title text, workflow text, step text, waiting_on text[], waiting_count integer, since timestamp with time zone, link text, mine_to_act boolean, requested_by_me boolean, can_nudge boolean, last_nudged_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); all_ boolean := public.current_user_sees_all_approvals();
        hiring boolean := public.current_user_sees_hiring();
        travel_reviewer boolean := public.fo_travel_is_reviewer('edit');
BEGIN
  IF NOT (public.is_current_employee_active() OR public.is_admin_user()) THEN RETURN; END IF;
  RETURN QUERY
  WITH a AS (
    SELECT r.*, st.id step_id, st.name step_name, d.name wf_name,
      (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged') nudged
    FROM public.approval_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    LEFT JOIN public.workflow_steps st ON st.workflow_id = d.id AND st.step_order = r.current_step
    WHERE r.status = 'pending'),
  -- Who approves a step: worked out once per step, not twice per waiting row.
  ap AS MATERIALIZED (
    SELECT k.workflow_key, k.current_step, count(*)::int n,
      coalesce((array_agg(c.full_name ORDER BY c.full_name))[1:5], ARRAY[]::text[]) names
    FROM (SELECT DISTINCT a.workflow_key, a.current_step FROM a) k
    CROSS JOIN LATERAL public.workflow_step_approver_ids(k.workflow_key, k.current_step) x(cid)
    JOIN public.candidates c ON c.id = x.cid
    GROUP BY 1, 2)
  SELECT 'approval'::text, a.id, a.title, a.wf_name, a.step_name,
    coalesce(ap.names, ARRAY[]::text[]), coalesce(ap.n, 0),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = a.id AND e.action IN ('submitted','approved')), a.created_at),
    CASE a.workflow_key WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || a.entity_id WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || a.entity_id ELSE '/admin/approvals?request=' || a.id END,
    coalesce(public.workflow_step_matches(a.step_id, me), false) AND a.requested_by IS DISTINCT FROM me,
    a.requested_by = me,
    (a.requested_by = me OR all_ OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))),
    a.nudged
  FROM a LEFT JOIN ap ON ap.workflow_key = a.workflow_key AND ap.current_step = a.current_step
  WHERE all_ OR a.requested_by = me OR coalesce(public.workflow_step_matches(a.step_id, me), false)
     OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))
  UNION ALL
  SELECT 'interview'::text, i.id,
    c.full_name || ' · Round ' || i.round_no || ' (' || i.round_name || ')',
    'Interview', CASE WHEN i.response = 'declined' THEN 'Declined — reassign' WHEN i.scheduled_at < now() THEN 'Feedback due'
                      WHEN i.response = 'pending' THEN 'Awaiting confirmation' ELSE 'Confirmed' END,
    ARRAY[(SELECT x.full_name FROM public.candidates x WHERE x.id = i.interviewer_id)], 1,
    CASE WHEN i.scheduled_at < now() THEN i.scheduled_at ELSE coalesce(i.responded_at, i.created_at) END,
    '/admin/hr/recruitment/candidates/' || i.candidate_id,
    i.interviewer_id = me, i.created_by = auth.uid(),
    (all_ OR public.current_user_can_recruit()) AND i.response <> 'declined',
    i.last_nudged_at
  FROM public.rec_interviews i JOIN public.rec_candidates c ON c.id = i.candidate_id
  WHERE i.status = 'scheduled' AND (i.response <> 'accepted' OR i.scheduled_at < now())
    AND (all_ OR public.current_user_can_recruit() OR i.interviewer_id = me)
  UNION ALL
  SELECT 'rehire'::text, rr.id, 'Rehire · ' || rr.full_name || coalesce(' (' || rr.request_number || ')', ''),
    'Rehire approval', ws.name,
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids('rehire', rr.current_step_order)) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids('rehire', rr.current_step_order)),
    rr.updated_at, '/admin/hr/joiners?rehire=' || rr.id,
    coalesce(public.current_user_can_action_rehire(rr.id), false), rr.requested_by = auth.uid(),
    all_ OR hiring OR rr.requested_by = auth.uid(), NULL::timestamptz
  FROM public.rehire_requests rr
  LEFT JOIN public.workflow_definitions d ON d.key = coalesce(rr.workflow_key, 'rehire')
  LEFT JOIN public.workflow_steps ws ON ws.workflow_id = d.id AND ws.step_order = rr.current_step_order
  WHERE rr.status = 'pending' AND (all_ OR hiring OR rr.requested_by = auth.uid() OR coalesce(public.current_user_can_action_rehire(rr.id), false))
  UNION ALL
  SELECT 'documents'::text, '00000000-0000-0000-0000-000000000000'::uuid,
    q.n || CASE WHEN q.n = 1 THEN ' document or detail to verify' ELSE ' documents or details to verify' END,
    'Employee documents', 'Verify'::text, ARRAY[]::text[], 0, q.oldest, '/admin/hr/recruitment/documents'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(d.created_at) oldest FROM public.document_review_items() d) q
  WHERE q.n > 0
  UNION ALL
  SELECT 'travel'::text, '00000000-0000-0000-0000-000000000001'::uuid,
    tq.n || CASE WHEN tq.n = 1 THEN ' field travel claim to review' ELSE ' field travel claims to review' END,
    'Fuel & Expenses', 'Review'::text, ARRAY[]::text[], 0, tq.oldest, '/admin/vehicles/expense-manager?status=submitted'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(tc.submitted_at) oldest
        FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
        WHERE travel_reviewer AND tc.candidate_id IS DISTINCT FROM me) tq
  WHERE tq.n > 0
  UNION ALL
  SELECT 'travel'::text, tc.id,
    'Travel claim · ' || to_char(tc.travel_date, 'DD Mon') || ' · ' || tc.total_km || ' km',
    'Field travel', 'Transport review'::text, public.fo_travel_manager_names(tc.candidate_id),
    cardinality(public.fo_travel_manager_names(tc.candidate_id)), tc.submitted_at, '/admin/field-dashboard'::text,
    false, true, false, NULL::timestamptz
  FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
  WHERE tc.candidate_id = me
  ORDER BY 8 ASC;
END $function$;
