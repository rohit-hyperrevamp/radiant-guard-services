-- A client without a GST number (for example a housing society) no longer stops a deal: sales ticks "Client has no GST number"
-- (units.gst_type = 'Unregistered'). GST itself is charged exactly as before.
CREATE OR REPLACE FUNCTION public.crm_unit_details_missing(u units, _gst_option text)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN u.id IS NULL THEN '{}'::text[] ELSE array_remove(ARRAY[
    CASE WHEN u.branch_id IS NULL THEN 'Branch' END,
    CASE WHEN coalesce(trim(u.billing_name), '') = '' THEN 'Billing name' END,
    CASE WHEN coalesce(trim(u.billing_address1), '') = '' THEN 'Billing address' END,
    CASE WHEN coalesce(u.billing_pincode, '') !~ '^\d{6}$' THEN 'Billing pincode' END,
    CASE WHEN coalesce(trim(u.billing_state), '') = '' THEN 'Billing state' END,
    CASE WHEN coalesce(_gst_option, 'csgst') <> 'none'
      -- No GST number at all (unregistered client): said on purpose in the form; GST is still charged.
      AND NOT (coalesce(u.gst_payable, false) AND u.gst_type = 'Unregistered' AND coalesce(trim(u.gst_number), '') = '') AND (NOT coalesce(u.gst_payable, false) OR upper(coalesce(u.gst_number, '')) !~ '^[0-9]{2}[A-Z0-9]{13}$') THEN 'GSTIN' END,
    CASE WHEN u.esic_branch_id IS NULL THEN 'ESIC branch' END,
    CASE WHEN coalesce(trim(u.client_type), '') = '' THEN 'Client type' END,
    CASE WHEN u.hr_executive_id IS NULL THEN 'HR executive' END,
    CASE WHEN u.payroll_manager_id IS NULL THEN 'Payroll manager' END,
    CASE WHEN u.salary_slip_required IS NULL THEN 'Salary slip (yes / no)' END,
    CASE WHEN u.setup_confirmed_at IS NULL THEN 'Statutory & inclusions checked' END
  ], NULL) END;
$function$;

CREATE OR REPLACE FUNCTION public.crm_save_deal_contract(_lead uuid, _terms jsonb, _units jsonb DEFAULT '[]'::jsonb, _checked boolean DEFAULT false)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); r jsonb; ids uuid[]; sd date; ed date; g text; out text[];
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.id = l.approval_request_id AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer first'; END IF;
  IF l.accepted_at IS NULL THEN RAISE EXCEPTION 'First write that the client is interested'; END IF;
  SELECT array_agg(cc.id) INTO ids FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect';
  IF ids IS NULL THEN RAISE EXCEPTION 'Create the client first'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  IF _terms IS NOT NULL AND _terms <> '{}'::jsonb THEN
    sd := nullif(_terms->>'start_date', '')::date; ed := nullif(_terms->>'end_date', '')::date;
    IF sd IS NULL THEN RAISE EXCEPTION 'Pick the contract start date'; END IF;
    IF ed < sd THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
    IF nullif(_terms->>'payroll_window_id', '') IS NULL THEN RAISE EXCEPTION 'Pick the payroll window'; END IF;
    IF coalesce(_terms->>'gst_option', '') NOT IN ('csgst', 'igst', 'igst_always', 'none') THEN RAISE EXCEPTION 'Pick the GST option'; END IF;
    UPDATE public.client_contracts SET start_date = sd, original_start_date = sd, end_date = ed, expiry_date = ed, payroll_window_id = (_terms->>'payroll_window_id')::uuid,
      gst_option = _terms->>'gst_option' WHERE id = ANY (ids);
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(_units, '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.client_contracts cc JOIN public.units u ON u.id = cc.unit_id WHERE cc.id = ANY (ids) AND u.id = (r->>'unit_id')::uuid AND u.status::text <> 'active') THEN
      RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
    g := upper(regexp_replace(coalesce(r->>'gst_number', ''), '\s', '', 'g'));
    IF g <> '' AND g !~ '^[0-9]{2}[A-Z0-9]{13}$' THEN RAISE EXCEPTION 'The GSTIN should have 15 letters and numbers'; END IF;
    IF coalesce(r->>'billing_pincode', '') <> '' AND r->>'billing_pincode' !~ '^\d{6}$' THEN RAISE EXCEPTION 'The pincode has 6 numbers'; END IF;
    UPDATE public.units u SET
      billing_name = coalesce(trim(r->>'billing_name'), u.billing_name), billing_address1 = coalesce(trim(r->>'billing_address1'), u.billing_address1),
      billing_city = coalesce(trim(r->>'billing_city'), u.billing_city), billing_state = coalesce(trim(r->>'billing_state'), u.billing_state),
      billing_pincode = coalesce(trim(r->>'billing_pincode'), u.billing_pincode),
      gst_number = CASE WHEN r ? 'gst_number' THEN g ELSE u.gst_number END, gst_payable = CASE WHEN r ? 'gst_number' THEN g <> '' OR r->>'gst_type' = 'Unregistered' ELSE u.gst_payable END,
      gst_type = CASE WHEN r ? 'gst_type' THEN nullif(r->>'gst_type', '') ELSE u.gst_type END,
      branch_id = CASE WHEN r ? 'branch_id' THEN nullif(r->>'branch_id', '')::uuid ELSE u.branch_id END,
      esic_branch_id = CASE WHEN r ? 'esic_branch_id' THEN nullif(r->>'esic_branch_id', '')::uuid ELSE u.esic_branch_id END,
      client_type = coalesce(trim(r->>'client_type'), u.client_type),
      hr_executive_id = CASE WHEN r ? 'hr_executive_id' THEN nullif(r->>'hr_executive_id', '')::uuid ELSE u.hr_executive_id END,
      payroll_manager_id = CASE WHEN r ? 'payroll_manager_id' THEN nullif(r->>'payroll_manager_id', '')::uuid ELSE u.payroll_manager_id END,
      salary_slip_required = CASE WHEN r ? 'salary_slip_required' THEN (r->>'salary_slip_required')::boolean ELSE u.salary_slip_required END,
      setup_confirmed_at = CASE WHEN _checked THEN coalesce(u.setup_confirmed_at, now()) ELSE u.setup_confirmed_at END,
      setup_confirmed_by = CASE WHEN _checked THEN coalesce(u.setup_confirmed_by, public.current_user_candidate_id()) ELSE u.setup_confirmed_by END
    WHERE u.id = (r->>'unit_id')::uuid;
  END LOOP;
  PERFORM set_config('app.crm_deal', 'off', true);
  UPDATE public.crm_leads SET last_activity_at = now() WHERE id = _lead;
  SELECT coalesce(array_agg(DISTINCT x.d), '{}') INTO out FROM public.client_contracts cc JOIN public.units un ON un.id = cc.unit_id
    CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d) WHERE cc.id = ANY (ids);
  RETURN out;
END $function$;

-- One request per deal, also on a double click.
CREATE OR REPLACE FUNCTION public.crm_submit_for_approval(_lead uuid, _note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; missing text; sites int; drafts int; rid uuid;
        me uuid := public.current_user_candidate_id(); payload jsonb;
BEGIN
  -- Two sends at the same moment (double click, two people): the second waits here and then sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('crm_submit:' || _lead::text, 0));
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.workflow_key = 'sales_deal_approval' AND a.entity_id = _lead AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Already waiting for leadership';
  END IF;
  SELECT * INTO q FROM public.crm_quotes WHERE lead_id = _lead AND status <> 'rejected' ORDER BY version DESC LIMIT 1;
  IF q.id IS NULL OR q.status <> 'signed' THEN RAISE EXCEPTION 'Record "Client accepted" on the newest proposal first'; END IF;
  SELECT count(DISTINCT public.crm_site_key(site_name)) INTO sites FROM public.crm_quote_lines WHERE quote_id = q.id;
  SELECT count(*) INTO drafts FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
    WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending' AND cc.record_type = 'prospect';
  IF drafts = 0 OR drafts < sites THEN RAISE EXCEPTION 'Press "Build contract draft" for the accepted proposal first'; END IF;
  PERFORM public._crm_deal_terms_ready(_lead, q.id);
  SELECT string_agg(DISTINCT coalesce(d.name, 'a role') || ' at ' || coalesce(un.name, 'the site') || ' (' || cc.prospect_code || ')', '; ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
  JOIN public.contract_resources cr ON cr.contract_id = cc.id LEFT JOIN public.designations d ON d.id = cr.designation_id
  LEFT JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending'
    AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Rate card missing for %. Ask the contracts team to fill it in Client Contracts, or price the line from an existing contract line.', missing;
  END IF;
  -- Same check as at approval (crm_apply_deal): one live contract per site.
  SELECT string_agg(DISTINCT un.code, ', ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
    AND EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = cc.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> cc.id);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Site % already has a live contract. End it before sending this deal to leadership.', missing;
  END IF;
  SELECT string_agg(DISTINCT x.d, ', ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
  CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d)
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending' AND cc.record_type = 'prospect';
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'Fill the client details first. Still needed: %', missing; END IF;
  payload := jsonb_build_object('lead_code', l.lead_code, 'lead_from', l.owner_name, 'company', l.company_name, 'quote_id', q.id, 'quote_no', q.quote_no,
    'version', q.version, 'monthly_total', q.total_monthly,
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('designation', designation_label, 'site', site_name, 'quantity', quantity,
       'shift_hours', shift_hours, 'billing_rate', billing_rate) ORDER BY sort_order), '[]'::jsonb) FROM public.crm_quote_lines WHERE quote_id = q.id),
    'contracts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', cc.id, 'prospect_code', cc.prospect_code, 'site', coalesce(un.name, lc.site_name),
         'details_missing', to_jsonb(public.crm_unit_setup_missing(un, cc.gst_option)))), '[]'::jsonb)
       FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id LEFT JOIN public.units un ON un.id = cc.unit_id
       WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending'));
  rid := public.approval_create('sales_deal_approval', 'crm_lead', _lead,
    'Deal · ' || l.company_name || ' · ₹' || to_char(q.total_monthly, 'FM99,99,99,99,990') || '/month' || coalesce(' · lead from ' || nullif(l.owner_name, ''), ''), payload, coalesce(_note, ''));
  UPDATE public.crm_leads SET approval_request_id = rid, submitted_at = now(), last_activity_at = now() WHERE id = _lead;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (_lead, 'approval', 'Sent to leadership for approval', coalesce(_note, ''), auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  RETURN rid;
END $function$;
