-- Super Admin may decide a deal they sent themselves (same rule as approval_decide); the deal page showed only "Waiting".
CREATE OR REPLACE FUNCTION public.crm_deal_state(_lead uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads; r public.approval_requests; s record; me uuid := public.current_user_candidate_id(); drafts jsonb; appr jsonb;
BEGIN
  IF NOT public.crm_lead_visible(_lead) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id = _lead;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'contract_id', cc.id, 'prospect_code', cc.prospect_code, 'contract_code', cc.contract_code,
      'approval_status', cc.approval_status, 'status', cc.status, 'record_type', cc.record_type,
      'start_date', cc.start_date, 'end_date', cc.end_date,
      'unit_id', un.id, 'unit_code', un.code, 'unit_name', un.name, 'unit_status', un.status::text,
      'customer_id', un.customer_id, 'customer_name', cu.name, 'site_name', lc.site_name, 'quote_id', lc.quote_id,
      'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', cr.id, 'designation', d.name, 'quantity', cr.quantity, 'shift_hours', cr.shift_hours,
          'components', cr.components, 'benefits', cr.benefits, 'employer_contributions', cr.employer_contributions,
          'round_off_final', cr.round_off_final, 'round_off_totals', cr.round_off_totals,
          'has_rate_card', jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) > 0) ORDER BY cr.sort_order), '[]'::jsonb)
        FROM public.contract_resources cr LEFT JOIN public.designations d ON d.id = cr.designation_id WHERE cr.contract_id = cc.id)
    ) ORDER BY lc.created_at), '[]'::jsonb) INTO drafts
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
  LEFT JOIN public.units un ON un.id = cc.unit_id LEFT JOIN public.customers cu ON cu.id = un.customer_id
  WHERE lc.lead_id = _lead;
  SELECT * INTO r FROM public.approval_requests WHERE workflow_key = 'sales_deal_approval' AND entity_id = _lead ORDER BY created_at DESC LIMIT 1;
  IF r.id IS NOT NULL THEN
    SELECT st.id, st.name INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
      WHERE d.key = r.workflow_key AND st.step_order = r.current_step LIMIT 1;
    appr := jsonb_build_object('id', r.id, 'status', r.status, 'step', s.name, 'created_at', r.created_at,
      'decided_at', r.decided_at, 'decision_note', r.decision_note, 'reason', r.reason,
      'requested_by_me', r.requested_by = me,
      'decided_by', (SELECT full_name FROM public.candidates WHERE id = r.decided_by),
      'waiting_on', CASE WHEN r.status = 'pending' THEN ARRAY(SELECT c.full_name FROM public.candidates c
          WHERE c.id IN (SELECT public.workflow_step_approver_ids(r.workflow_key, r.current_step)) ORDER BY c.full_name LIMIT 5) END,
      'can_decide', r.status = 'pending' AND (r.requested_by IS DISTINCT FROM me OR public.current_user_is_super_admin()) AND (
          public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('super_admin', 'admin')
          OR coalesce(public.workflow_step_matches(s.id, me), false)));
  END IF;
  RETURN jsonb_build_object('drafts', drafts, 'approval', appr);
END $function$

;
