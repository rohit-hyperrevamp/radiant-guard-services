-- Finish the client before leadership (owner 15-Dec): after the client accepts and the draft is built, every NEW
-- (not yet active) client site of the deal must have its details filled — branch, billing, GSTIN (when the contract
-- charges GST), ESIC branch, client type, HR executive, payroll manager, salary slip choice — and the statutory &
-- inclusion settings confirmed in the client form. Only then can the deal be sent to leadership.
ALTER TABLE public.units ADD COLUMN IF NOT EXISTS setup_confirmed_at timestamptz;
ALTER TABLE public.units ADD COLUMN IF NOT EXISTS setup_confirmed_by uuid;

-- Active sites (existing clients) are already set up: nothing is asked of them.
CREATE OR REPLACE FUNCTION public.crm_unit_setup_missing(u public.units, _gst_option text)
RETURNS text[] LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN u.id IS NULL OR u.status::text = 'active' THEN '{}'::text[] ELSE array_remove(ARRAY[
    CASE WHEN u.branch_id IS NULL THEN 'Branch' END,
    CASE WHEN coalesce(trim(u.billing_name), '') = '' THEN 'Billing name' END,
    CASE WHEN coalesce(trim(u.billing_address1), '') = '' THEN 'Billing address' END,
    CASE WHEN coalesce(u.billing_pincode, '') !~ '^\d{6}$' THEN 'Billing pincode' END,
    CASE WHEN coalesce(trim(u.billing_state), '') = '' THEN 'Billing state' END,
    CASE WHEN coalesce(_gst_option, 'csgst') <> 'none' AND (NOT coalesce(u.gst_payable, false) OR upper(coalesce(u.gst_number, '')) !~ '^[0-9]{2}[A-Z0-9]{13}$') THEN 'GSTIN' END,
    CASE WHEN u.esic_branch_id IS NULL THEN 'ESIC branch' END,
    CASE WHEN coalesce(trim(u.client_type), '') = '' THEN 'Client type' END,
    CASE WHEN u.hr_executive_id IS NULL THEN 'HR executive' END,
    CASE WHEN u.payroll_manager_id IS NULL THEN 'Payroll manager' END,
    CASE WHEN u.salary_slip_required IS NULL THEN 'Salary slip (yes / no)' END,
    CASE WHEN u.setup_confirmed_at IS NULL THEN 'Statutory & inclusions checked' END
  ], NULL) END;
$$;
REVOKE ALL ON FUNCTION public.crm_unit_setup_missing(public.units, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_unit_setup_missing(public.units, text) TO authenticated;

-- A site the user may fill from the deal: an inactive site on a pending draft of a lead they can see.
CREATE OR REPLACE FUNCTION public.crm_setup_unit_allowed(_unit uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT lc.lead_id FROM public.crm_lead_contracts lc
  JOIN public.client_contracts cc ON cc.id = lc.contract_id
  JOIN public.units un ON un.id = cc.unit_id
  WHERE cc.unit_id = _unit AND un.status::text <> 'active' AND cc.approval_status = 'pending'
    AND public.crm_lead_visible(lc.lead_id)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.crm_setup_unit_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_setup_unit_allowed(uuid) TO authenticated;

-- The client row for the client form (sales people may not read units directly).
CREATE OR REPLACE FUNCTION public.crm_setup_unit(_unit uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.crm_setup_unit_allowed(_unit) IS NULL THEN RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT to_jsonb(u) FROM public.units u WHERE u.id = _unit);
END $$;
REVOKE ALL ON FUNCTION public.crm_setup_unit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_setup_unit(uuid) TO authenticated;

-- Save the client form for a deal site. Code, status and organisation never change here (approval switches the
-- site on); saving the full form counts as checking the statutory & inclusion settings. Returns what is still missing.
CREATE OR REPLACE FUNCTION public.crm_save_client_setup(_unit uuid, _row jsonb)
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE lead uuid := public.crm_setup_unit_allowed(_unit); cur public.units; nw public.units; gst text;
BEGIN
  IF lead IS NULL THEN RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
  SELECT * INTO cur FROM public.units WHERE id = _unit;
  nw := jsonb_populate_record(cur, coalesce(_row, '{}'::jsonb) - 'id' - 'code' - 'status' - 'customer_id' - 'created_at'
          - 'setup_confirmed_at' - 'setup_confirmed_by' - 'coordinates_captured_by' - 'coordinates_captured_at');
  IF coalesce(trim(nw.name), '') = '' THEN RAISE EXCEPTION 'Client name is required'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  UPDATE public.units SET
    name = nw.name, location = nw.location, description = nw.description, zone = nw.zone, branch_sap_code = nw.branch_sap_code,
    separate_mis = nw.separate_mis, client_type = nw.client_type, hr_executive_id = nw.hr_executive_id,
    mapping_payroll_window_id = nw.mapping_payroll_window_id, operations_manager_id = nw.operations_manager_id,
    account_manager_id = nw.account_manager_id, payroll_manager_id = nw.payroll_manager_id, compliance_manager_id = nw.compliance_manager_id,
    dividing_factor = nw.dividing_factor, mapping_pay_day = nw.mapping_pay_day, compliance_frequency = nw.compliance_frequency,
    compliance_report_format = nw.compliance_report_format, salary_slip_required = nw.salary_slip_required,
    branch_id = nw.branch_id, onboarding_date = nw.onboarding_date, closing_date = nw.closing_date,
    pan_number = nw.pan_number, gst_payable = nw.gst_payable, gst_type = nw.gst_type, gst_number = upper(coalesce(nw.gst_number, '')),
    billing_salutation = nw.billing_salutation, billing_name = nw.billing_name, billing_address1 = nw.billing_address1,
    billing_address2 = nw.billing_address2, billing_pincode = nw.billing_pincode, billing_city = nw.billing_city,
    billing_district = nw.billing_district, billing_state = nw.billing_state, billing_country = nw.billing_country,
    client_address = nw.client_address, client_state = nw.client_state, client_city = nw.client_city,
    client_district = nw.client_district, client_pincode = nw.client_pincode,
    shipping_same_as_billing = nw.shipping_same_as_billing, shipping_same_as_org = nw.shipping_same_as_org,
    shipping_salutation = nw.shipping_salutation, shipping_name = nw.shipping_name, shipping_address1 = nw.shipping_address1,
    shipping_address2 = nw.shipping_address2, shipping_pincode = nw.shipping_pincode, shipping_city = nw.shipping_city,
    shipping_district = nw.shipping_district, shipping_state = nw.shipping_state, shipping_country = nw.shipping_country,
    reporting_officers = nw.reporting_officers, emergency_contact_name = nw.emergency_contact_name,
    emergency_contact_mobile = nw.emergency_contact_mobile, nearby_hospital_name = nw.nearby_hospital_name,
    nearby_hospital_mobile = nw.nearby_hospital_mobile, ambulance_name = nw.ambulance_name, ambulance_mobile = nw.ambulance_mobile,
    security_service_name = nw.security_service_name, security_service_mobile = nw.security_service_mobile,
    latitude = nw.latitude, longitude = nw.longitude, enable_pt = nw.enable_pt, enable_lwf = nw.enable_lwf,
    uniform_included = nw.uniform_included, uniform_fee_amount = nw.uniform_fee_amount,
    recruitment_fee_enabled = nw.recruitment_fee_enabled, recruitment_fee_amount = nw.recruitment_fee_amount,
    gpaip_enabled = nw.gpaip_enabled, gpaip_amount = nw.gpaip_amount, ph_enabled = nw.ph_enabled,
    ph_multiplier = nw.ph_multiplier, ph_day_value = nw.ph_day_value, bonus_enabled = nw.bonus_enabled,
    bonus_frequency = nw.bonus_frequency, epf_cap_enabled = nw.epf_cap_enabled, esic_branch_id = nw.esic_branch_id,
    is_billable = nw.is_billable,
    setup_confirmed_at = now(), setup_confirmed_by = public.current_user_candidate_id()
  WHERE id = _unit RETURNING * INTO nw;
  PERFORM set_config('app.crm_deal', 'off', true);
  SELECT cc.gst_option INTO gst FROM public.client_contracts cc WHERE cc.unit_id = _unit AND cc.approval_status = 'pending' ORDER BY cc.created_at DESC LIMIT 1;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (lead, 'contract', 'Client details saved · ' || nw.code, nw.name, auth.uid(), public.current_user_candidate_id(),
          coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), ''));
  RETURN public.crm_unit_setup_missing(nw, gst);
END $$;
REVOKE ALL ON FUNCTION public.crm_save_client_setup(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_save_client_setup(uuid, jsonb) TO authenticated;

-- Deal state lists what each draft site still needs.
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
      'setup_missing', CASE WHEN cc.approval_status = 'pending' THEN to_jsonb(public.crm_unit_setup_missing(un, cc.gst_option)) ELSE '[]'::jsonb END,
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
END $function$;

-- Leadership only gets a deal whose new client sites are complete.
CREATE OR REPLACE FUNCTION public.crm_submit_for_approval(_lead uuid, _note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; missing text; sites int; drafts int; rid uuid;
        me uuid := public.current_user_candidate_id(); payload jsonb;
BEGIN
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
  SELECT string_agg(DISTINCT coalesce(d.name, 'a role') || ' at ' || coalesce(un.name, 'the site') || ' (' || cc.prospect_code || ')', '; ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
  JOIN public.contract_resources cr ON cr.contract_id = cc.id LEFT JOIN public.designations d ON d.id = cr.designation_id
  LEFT JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending'
    AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Rate card missing for %. Ask the contracts team to fill it in Client Contracts, or price the line from an existing contract line.', missing;
  END IF;
  -- Every new client site must be filled in first (client form from the deal page).
  SELECT string_agg(un.code || ' (' || array_to_string(public.crm_unit_setup_missing(un, cc.gst_option), ', ') || ')', '; ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
  JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending'
    AND cardinality(public.crm_unit_setup_missing(un, cc.gst_option)) > 0;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Finish the client details before sending to leadership: %', missing;
  END IF;
  payload := jsonb_build_object('lead_code', l.lead_code, 'company', l.company_name, 'quote_id', q.id, 'quote_no', q.quote_no,
    'version', q.version, 'monthly_total', q.total_monthly,
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('designation', designation_label, 'site', site_name, 'quantity', quantity,
       'shift_hours', shift_hours, 'billing_rate', billing_rate) ORDER BY sort_order), '[]'::jsonb) FROM public.crm_quote_lines WHERE quote_id = q.id),
    'contracts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', cc.id, 'prospect_code', cc.prospect_code, 'site', coalesce(un.name, lc.site_name))), '[]'::jsonb)
       FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id LEFT JOIN public.units un ON un.id = cc.unit_id
       WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending'));
  rid := public.approval_create('sales_deal_approval', 'crm_lead', _lead,
    'Deal · ' || l.company_name || ' · ₹' || to_char(q.total_monthly, 'FM99,99,99,99,990') || '/month', payload, coalesce(_note, ''));
  UPDATE public.crm_leads SET approval_request_id = rid, submitted_at = now(), last_activity_at = now() WHERE id = _lead;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (_lead, 'approval', 'Sent to leadership for approval', coalesce(_note, ''), auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  RETURN rid;
END $function$;
