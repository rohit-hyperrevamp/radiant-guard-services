-- 1. crm_build_contract_draft accepts "Always IGST" (igst_always), as the contract form already does.
-- 2. crm_submit_for_approval refuses at once when a site already has a live contract (approval would fail later).
-- 3. A joiner the requester withdraws goes back to draft (theirs to correct); only a real refusal is "rejected".
DO $do$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'crm_build_contract_draft';
  IF position('igst_always' IN d) = 0 THEN
    n := replace(d, '(''csgst'', ''igst'', ''none'')', '(''csgst'', ''igst'', ''igst_always'', ''none'')');
    IF n = d THEN RAISE EXCEPTION 'crm_build_contract_draft not patched'; END IF;
    EXECUTE n;
  END IF;

  d := pg_get_functiondef('public.crm_submit_for_approval(uuid,text)'::regprocedure);
  IF position('already has a live contract' IN d) = 0 THEN
    n := replace(d, '  payload := jsonb_build_object(''lead_code''', $new$  -- Same check as at approval (crm_apply_deal): one live contract per site.
  SELECT string_agg(DISTINCT un.code, ', ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
    AND EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = cc.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> cc.id);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Site % already has a live contract. End it before sending this deal to leadership.', missing;
  END IF;
  payload := jsonb_build_object('lead_code'$new$);
    IF n = d THEN RAISE EXCEPTION 'crm_submit_for_approval not patched'; END IF;
    EXECUTE n;
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'approval_on_reject';
  IF position('_req.status = ''cancelled''' IN d) = 0 THEN
    n := replace(d, 'SET status = ''rejected'', rejection_reason = coalesce(nullif(_note,''''), ''Sent back'')',
      'SET status = CASE WHEN _req.status = ''cancelled'' THEN ''draft'' ELSE ''rejected'' END, rejection_reason = CASE WHEN _req.status = ''cancelled'' THEN '''' ELSE coalesce(nullif(_note,''''), ''Sent back'') END');
    IF n = d THEN RAISE EXCEPTION 'approval_on_reject not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;
