-- Sales deal in one step (owner 30-Dec): client accepts the rates -> client + contract are made and ONE request goes
-- to leadership -> approval makes everything live, marks the win and names the sales person. Client details no longer
-- hold the deal back: they are listed for leadership and stay open to fill in afterwards.
-- A Sales contract can only be approved through its deal, whatever page the approver is on.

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
    CASE WHEN coalesce(_gst_option, 'csgst') <> 'none' AND (NOT coalesce(u.gst_payable, false) OR upper(coalesce(u.gst_number, '')) !~ '^[0-9]{2}[A-Z0-9]{13}$') THEN 'GSTIN' END,
    CASE WHEN u.esic_branch_id IS NULL THEN 'ESIC branch' END,
    CASE WHEN coalesce(trim(u.client_type), '') = '' THEN 'Client type' END,
    CASE WHEN u.hr_executive_id IS NULL THEN 'HR executive' END,
    CASE WHEN u.payroll_manager_id IS NULL THEN 'Payroll manager' END,
    CASE WHEN u.salary_slip_required IS NULL THEN 'Salary slip (yes / no)' END,
    CASE WHEN u.setup_confirmed_at IS NULL THEN 'Statutory & inclusions checked' END
  ], NULL) END;
$function$
;

CREATE OR REPLACE FUNCTION public.crm_unit_setup_missing(u units, _gst_option text)
 RETURNS text[] LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN u.id IS NULL OR u.status::text = 'active' THEN '{}'::text[] ELSE public.crm_unit_details_missing(u, _gst_option) END;
$function$;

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
  -- Same check as at approval (crm_apply_deal): one live contract per site.
  SELECT string_agg(DISTINCT un.code, ', ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
  WHERE lc.lead_id = _lead AND lc.quote_id = q.id AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
    AND EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = cc.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> cc.id);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Site % already has a live contract. End it before sending this deal to leadership.', missing;
  END IF;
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
END $function$
;

CREATE OR REPLACE FUNCTION public.crm_apply_deal(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads; c record; code text; first_c uuid; first_u uuid; cust uuid; opened int := 0; total_pos int := 0;
        r record; u uuid; approver text; owner_user uuid; requester_user uuid; total numeric;
BEGIN
  SELECT * INTO l FROM public.crm_leads WHERE id = _req.entity_id FOR UPDATE;
  IF l.id IS NULL THEN RAISE EXCEPTION 'The deal no longer exists'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  FOR c IN SELECT cc.*, un.customer_id AS cust_id, un.branch_id AS unit_branch, un.name AS unit_name, un.code AS unit_code, lc.site_name
           FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
           JOIN public.units un ON un.id = cc.unit_id
           WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid
             AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
           ORDER BY lc.created_at LOOP
    IF EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = c.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> c.id) THEN
      RAISE EXCEPTION 'Site % already has a live contract. End it before approving this deal.', c.unit_code;
    END IF;
    UPDATE public.customers SET status = 'active' WHERE id = c.cust_id AND status = 'inactive';
    UPDATE public.units SET status = 'active', contract_start_date = coalesce(contract_start_date, c.start_date),
      contract_end_date = coalesce(contract_end_date, c.end_date), onboarding_date = coalesce(onboarding_date, c.start_date)
    WHERE id = c.unit_id;
    code := public.crm_next_code('contract', 'CON');
    UPDATE public.client_contracts SET approval_status = 'approved', approved_by = auth.uid(), approved_at = now(),
      status = 'active', rejection_reason = '', rejected_by = NULL, rejected_at = NULL, record_type = 'client',
      promoted_at = coalesce(promoted_at, now()), contract_code = coalesce(nullif(contract_code, ''), code), prospect_stage = 'closed'
    WHERE id = c.id;
    first_c := coalesce(first_c, c.id); first_u := coalesce(first_u, c.unit_id); cust := coalesce(cust, c.cust_id);
    FOR r IN SELECT cr.designation_id, cr.quantity, cr.shift_hours, d.name dname, coalesce(d.billable, false) billable,
               -- Monthly gross wage of the role (pay lines + benefits, never reliever / fee) = the opening's salary.
               round((SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.components, '[]'::jsonb)) x)
                 + (SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.benefits, '[]'::jsonb)) x
                     WHERE coalesce(x->>'name', '') !~* 'reliev|management|mgmt|service\s*(fee|charge)|agency')) gross_wage
             FROM public.contract_resources cr LEFT JOIN public.designations d ON d.id = cr.designation_id
             WHERE cr.contract_id = c.id AND cr.quantity > 0 ORDER BY cr.sort_order LOOP
      INSERT INTO public.rec_openings(title, designation_id, branch_id, positions, description, status, workforce_class, billing_class,
        unit_id, crm_lead_id, created_by, salary_min, salary_max)
      VALUES (coalesce(r.dname, 'Staff') || ' — ' || c.unit_name || ' (' || c.unit_code || ')', r.designation_id, c.unit_branch, r.quantity,
        'New client ' || l.company_name || ', site ' || c.unit_name || ' (' || c.unit_code || '). ' || r.quantity || ' × ' || coalesce(r.dname, 'staff')
          || ', ' || r.shift_hours || '-hour shift. Contract starts ' || coalesce(to_char(c.start_date, 'DD Mon YYYY'), 'soon') || '. From sales deal ' || l.lead_code || '.',
        'open', CASE WHEN r.billable THEN 'blue_collar' ELSE 'white_collar' END, CASE WHEN r.billable THEN 'billable' ELSE 'non_billable' END,
        c.unit_id, l.id, auth.uid(), nullif(r.gross_wage, 0), nullif(r.gross_wage, 0));
      opened := opened + 1; total_pos := total_pos + r.quantity;
    END LOOP;
  END LOOP;
  IF first_c IS NULL THEN RAISE EXCEPTION 'No contract draft is waiting for this deal — ask the rep to build it again'; END IF;
  SELECT total_monthly INTO total FROM public.crm_quotes WHERE id = (_req.payload->>'quote_id')::uuid;
  UPDATE public.crm_leads SET stage_key = 'won', won_at = now(), converted_at = now(), converted_contract_id = first_c,
    customer_id = cust, unit_id = first_u, estimated_monthly_value = coalesce(total, estimated_monthly_value),
    next_follow_up_at = NULL, last_activity_at = now(), lost_reason = ''
  WHERE id = l.id;
  SELECT full_name INTO approver FROM public.candidates WHERE id = public.current_user_candidate_id();
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (l.id, 'approval', 'Approved by ' || coalesce(approver, 'leadership') || ' — deal won',
    'Contract live. ' || opened || ' job opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ' (' || total_pos || ' people) sent to recruitment.',
    auth.uid(), public.current_user_candidate_id(), coalesce(approver, ''));
  owner_user := public.get_user_id_by_candidate(l.owner_id);
  requester_user := public.get_user_id_by_candidate(_req.requested_by);
  PERFORM public.crm_notify_user(owner_user, 'crm_lead', 'Deal won · ' || l.company_name,
    'Leadership approved your deal. The client and the contract are live, and recruitment has the openings.', '/admin/sales/prospects/' || l.id, l.id);
  IF requester_user IS DISTINCT FROM owner_user THEN
    PERFORM public.crm_notify_user(requester_user, 'crm_lead', 'Deal won · ' || l.company_name,
      'Approved. Lead from ' || coalesce(nullif(l.owner_name, ''), 'Sales') || '.', '/admin/sales/prospects/' || l.id, l.id);
  END IF;
  FOR u IN SELECT user_id FROM public.hiring_team_user_ids('billable') LOOP
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT u, auth.uid(), 'recruitment', 'New openings · ' || l.company_name,
      total_pos || ' people needed (' || opened || ' opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ') for the new client ' || l.company_name || ' (lead from ' || coalesce(nullif(l.owner_name, ''), 'Sales') || '). Assign staff from Recruitment → Openings.',
      '/admin/hr/recruitment/openings', 'rec_opening', l.id::text
    WHERE u IS DISTINCT FROM auth.uid();
  END LOOP;
  -- Who closed it (owner 15-Dec): a permanent record per won deal — the lead's owner (the sales person), the
  -- client, monthly value, month, contracts and the approver — so leadership can see who closed what, when.
  INSERT INTO public.crm_deal_wins(lead_id, lead_code, company_name, closed_by, closed_by_name, closed_month, won_at,
    monthly_value, quote_id, contract_ids, sites, people, approved_by, approved_by_name, approval_request_id)
  SELECT l.id, l.lead_code, l.company_name, l.owner_id,
         coalesce((SELECT full_name FROM public.candidates WHERE id = l.owner_id), l.owner_name, ''),
         date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date, now(), coalesce(total, l.estimated_monthly_value, 0),
         (_req.payload->>'quote_id')::uuid,
         (SELECT coalesce(array_agg(lc.contract_id), '{}') FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         (SELECT count(*) FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         total_pos, public.current_user_candidate_id(), coalesce(approver, ''), _req.id
  ON CONFLICT (lead_id) DO UPDATE SET closed_by = EXCLUDED.closed_by, closed_by_name = EXCLUDED.closed_by_name,
    closed_month = EXCLUDED.closed_month, won_at = EXCLUDED.won_at, monthly_value = EXCLUDED.monthly_value, quote_id = EXCLUDED.quote_id,
    contract_ids = EXCLUDED.contract_ids, sites = EXCLUDED.sites, people = EXCLUDED.people, approved_by = EXCLUDED.approved_by,
    approved_by_name = EXCLUDED.approved_by_name, approval_request_id = EXCLUDED.approval_request_id;
  PERFORM set_config('app.crm_deal', 'off', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.approval_notify(_candidate uuid, _req approval_requests, _title text, _msg text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := public.get_user_id_by_candidate(_candidate);
BEGIN
  IF _uid IS NULL OR _uid IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  IF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval')
     AND _title LIKE 'Approved:%' THEN
    RETURN;
  END IF;
  -- The deal itself tells the sales person "Deal won" (crm_apply_deal): no second notice.
  IF _req.workflow_key = 'sales_deal_approval' AND _req.status = 'approved' AND _title LIKE 'Approved:%' THEN RETURN; END IF;
  IF _req.workflow_key = 'contract_edit_access' AND _req.status = 'approved' AND _title LIKE 'Approved:%' THEN
    INSERT INTO public.notifications (id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT gen_random_uuid(), _uid, auth.uid(), 'approval:' || _req.workflow_key, 'You can edit it now · ' || _req.title,
           'Edit now, allowed until ' || to_char((coalesce(_req.decided_at, now()) + interval '7 days') AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '.',
           '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id, 'approval_request', _req.id::text
      FROM public.client_contracts c WHERE c.id = _req.entity_id;
    IF FOUND THEN RETURN; END IF;
  END IF;
  INSERT INTO public.notifications(id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
  VALUES (gen_random_uuid(), _uid, auth.uid(), 'approval:' || _req.workflow_key, _title, coalesce(_msg,''),
          public.approval_link(_req), 'approval_request', _req.id::text);
END $function$
;


-- Open to the sales person until every detail is there: before approval, and afterwards for a client made by the deal.
CREATE OR REPLACE FUNCTION public.crm_setup_unit_allowed(_unit uuid)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT lc.lead_id FROM public.crm_lead_contracts lc
  JOIN public.client_contracts cc ON cc.id = lc.contract_id
  JOIN public.units un ON un.id = cc.unit_id
  WHERE cc.unit_id = _unit AND public.crm_lead_visible(lc.lead_id)
    AND ((un.status::text <> 'active' AND cc.approval_status = 'pending')
      OR (lc.created_unit AND cc.status = 'active' AND cc.record_type = 'client'
          AND cardinality(public.crm_unit_details_missing(un, cc.gst_option)) > 0))
  LIMIT 1;
$function$;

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
      'setup_missing', CASE WHEN cc.approval_status = 'pending' THEN to_jsonb(public.crm_unit_setup_missing(un, cc.gst_option))
        WHEN cc.status = 'active' AND lc.created_unit AND public.crm_setup_unit_allowed(un.id) IS NOT NULL THEN to_jsonb(public.crm_unit_details_missing(un, cc.gst_option)) ELSE '[]'::jsonb END,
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

CREATE OR REPLACE FUNCTION public.crm_setup_unit(_unit uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF public.crm_setup_unit_allowed(_unit) IS NULL THEN RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT to_jsonb(u) || jsonb_build_object('_gst_option',
            (SELECT cc.gst_option FROM public.client_contracts cc JOIN public.crm_lead_contracts lc ON lc.contract_id = cc.id
              WHERE cc.unit_id = u.id ORDER BY cc.created_at DESC LIMIT 1))
          FROM public.units u WHERE u.id = _unit);
END $function$;

CREATE OR REPLACE FUNCTION public.crm_save_client_setup(_unit uuid, _row jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  SELECT cc.gst_option INTO gst FROM public.client_contracts cc JOIN public.crm_lead_contracts lc ON lc.contract_id = cc.id WHERE cc.unit_id = _unit ORDER BY cc.created_at DESC LIMIT 1;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (lead, 'contract', 'Client details saved · ' || nw.code, nw.name, auth.uid(), public.current_user_candidate_id(),
          coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), ''));
  RETURN public.crm_unit_details_missing(nw, gst);
END $function$
;

CREATE OR REPLACE FUNCTION public.site_readiness(_lead uuid DEFAULT NULL::uuid, _unit uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH won AS (
    SELECT DISTINCT cc.id AS contract_id, u.id AS unit_id, u.code, u.name, cc.start_date, cc.payroll_window_id, u.hr_executive_id, u.payroll_manager_id,
           CASE WHEN u.setup_confirmed_at IS NULL OR cardinality(public.crm_unit_details_missing(u, cc.gst_option)) > 0 THEN public.crm_unit_details_missing(u, cc.gst_option) ELSE '{}'::text[] END AS details
      FROM public.crm_deal_wins w JOIN public.client_contracts cc ON cc.id = ANY (w.contract_ids) AND cc.status = 'active'
      JOIN public.units u ON u.id = cc.unit_id
     WHERE (_lead IS NOT NULL OR _unit IS NOT NULL) AND (_lead IS NULL OR w.lead_id = _lead) AND (_unit IS NULL OR u.id = _unit)
       AND (_lead IS NOT NULL OR w.won_at > now() - interval '120 days')
       AND (coalesce(public.crm_lead_visible(w.lead_id), false)
            OR coalesce(public.current_user_module_access('contracts', 'view'), false)
            OR public.current_user_candidate_id() IN (u.hr_executive_id, u.payroll_manager_id)))
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', w.unit_id, 'code', w.code, 'name', w.name, 'start_date', w.start_date, 'details_missing', to_jsonb(w.details),
      'field_officers', ARRAY(SELECT c.full_name FROM public.field_officer_scope f JOIN public.candidates c ON c.id = f.candidate_id
                               AND c.role_key = 'field_officer' AND c.status = 'active' AND coalesce(c.is_enabled, true)
                             WHERE f.unit_id = w.unit_id GROUP BY c.id, c.full_name ORDER BY bool_or(coalesce(f.is_primary, false)) DESC, c.full_name),
      'headcount', (SELECT coalesce(sum(r.quantity), 0) FROM public.contract_resources r WHERE r.contract_id = w.contract_id),
      'posted', (SELECT count(DISTINCT cu.candidate_id) FROM public.candidate_units cu
                   JOIN public.candidates c ON c.id = cu.candidate_id AND c.status = 'active' AND coalesce(c.is_enabled, true)
                  WHERE cu.unit_id = w.unit_id AND NOT coalesce(cu.is_reliever, false)
                    AND coalesce(cu.designation_id, c.designation_id) IN (SELECT r.designation_id FROM public.contract_resources r WHERE r.contract_id = w.contract_id)),
      'payroll_window', (SELECT coalesce(nullif(p.label, ''), p.window_start_day || ' to ' || p.window_end_day) FROM public.payroll_windows p WHERE p.id = w.payroll_window_id),
      'hr_executive', (SELECT full_name FROM public.candidates WHERE id = w.hr_executive_id),
      'payroll_manager', (SELECT full_name FROM public.candidates WHERE id = w.payroll_manager_id)) ORDER BY w.code), '[]'::jsonb)
    FROM won w;
$function$
;


-- "Client accepted" does it all in one transaction: answer, organisation, client, contract draft, request to leadership.
-- A designation without a rate card cannot go live, so that one case stops at the draft and says why.
CREATE OR REPLACE FUNCTION public.crm_client_accepted(_quote uuid, _note text, _contract jsonb, _org jsonb DEFAULT '{}'::jsonb, _gstin text DEFAULT '')
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; l public.crm_leads; org jsonb; cust uuid; org_name text; sites jsonb; missing text; g text := upper(trim(coalesce(_gstin, '')));
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF g <> '' AND g !~ '^[0-9]{2}[A-Z0-9]{13}$' THEN RAISE EXCEPTION 'The GSTIN should have 15 letters and numbers'; END IF;
  IF q.status = 'sent' THEN PERFORM public.crm_client_response(_quote, 'accepted', _note);
  ELSIF q.status <> 'signed' THEN RAISE EXCEPTION 'Send this proposal to the client first'; END IF;
  cust := coalesce(nullif(_org->>'customer_id', '')::uuid, l.customer_id,
    (SELECT c.id FROM public.customers c WHERE lower(trim(c.name)) = lower(trim(l.company_name)) ORDER BY (c.status::text = 'active') DESC, c.created_at LIMIT 1));
  org_name := coalesce((SELECT name FROM public.customers WHERE id = cust), trim(l.company_name));
  org := CASE WHEN cust IS NOT NULL THEN jsonb_build_object('customer_id', cust) ELSE jsonb_build_object('new', jsonb_build_object(
    'name', trim(l.company_name), 'address', l.address, 'city', l.city, 'state', l.state, 'pincode', l.pincode, 'gstin', coalesce(nullif(g, ''), l.gstin))) END;
  IF g <> '' THEN UPDATE public.crm_leads SET gstin = g WHERE id = l.id AND gstin IS DISTINCT FROM g; END IF;
  -- One client per site named in the proposal. A site already made for an earlier draft of this deal is used again.
  SELECT jsonb_agg(CASE WHEN s.old_unit IS NOT NULL THEN jsonb_build_object('site_name', s.site_name, 'unit_id', s.old_unit)
      ELSE jsonb_build_object('site_name', s.site_name, 'new', jsonb_build_object('name', org_name || CASE WHEN s.site_name <> '' THEN ' — ' || s.site_name ELSE '' END,
        'address', l.address, 'city', l.city, 'state', l.state, 'pincode', l.pincode)) END) INTO sites
  FROM (SELECT DISTINCT ON (public.crm_site_key(ql.site_name)) trim(coalesce(ql.site_name, '')) AS site_name,
          (SELECT lc.unit_id FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
             JOIN public.units un ON un.id = lc.unit_id AND un.customer_id = cust
            WHERE lc.lead_id = l.id AND cc.approval_status = 'pending' AND public.crm_site_key(lc.site_name) = public.crm_site_key(ql.site_name) LIMIT 1) AS old_unit
        FROM public.crm_quote_lines ql WHERE ql.quote_id = q.id ORDER BY public.crm_site_key(ql.site_name), ql.sort_order) s;
  PERFORM public.crm_build_contract_draft(l.id, q.id, _contract, org, sites);
  IF g <> '' THEN
    PERFORM set_config('app.crm_deal', 'on', true);
    UPDATE public.units un SET gst_number = g, gst_payable = true FROM public.crm_lead_contracts lc
     WHERE lc.lead_id = l.id AND lc.quote_id = q.id AND lc.created_unit AND un.id = lc.unit_id AND un.status::text <> 'active';
    PERFORM set_config('app.crm_deal', 'off', true);
  END IF;
  SELECT string_agg(DISTINCT coalesce(d.name, 'a role'), ', ') INTO missing
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending'
  JOIN public.contract_resources cr ON cr.contract_id = cc.id LEFT JOIN public.designations d ON d.id = cr.designation_id
  WHERE lc.lead_id = l.id AND lc.quote_id = q.id AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0;
  IF missing IS NOT NULL THEN RETURN jsonb_build_object('submitted', false, 'rates_missing', missing); END IF;
  RETURN jsonb_build_object('submitted', true, 'request_id', public.crm_submit_for_approval(l.id, coalesce(_note, '')));
END $function$;
REVOKE ALL ON FUNCTION public.crm_client_accepted(uuid, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_client_accepted(uuid, text, jsonb, jsonb, text) TO authenticated;

-- Approve / reject a Sales contract from the Contracts page = decide its deal, once. 'no_deal' = not a Sales contract.
CREATE OR REPLACE FUNCTION public.crm_decide_contract(_contract uuid, _approve boolean, _note text DEFAULT '')
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads; rid uuid;
BEGIN
  SELECT x.* INTO l FROM public.crm_leads x JOIN public.crm_lead_contracts lc ON lc.lead_id = x.id WHERE lc.contract_id = _contract LIMIT 1;
  IF l.id IS NULL THEN RETURN 'no_deal'; END IF;
  SELECT id INTO rid FROM public.approval_requests WHERE workflow_key = 'sales_deal_approval' AND entity_id = l.id AND status = 'pending' ORDER BY created_at DESC LIMIT 1;
  IF rid IS NULL THEN
    IF NOT _approve THEN RETURN 'no_deal'; END IF;
    IF NOT public.current_user_is_super_admin() THEN
      RAISE EXCEPTION 'This contract is from Sales deal %. % has not sent it to leadership yet.', l.lead_code, coalesce(nullif(l.owner_name, ''), 'The sales person');
    END IF;
    rid := public.crm_submit_for_approval(l.id, 'Approved from the Contracts page');
  END IF;
  RETURN public.approval_decide(rid, CASE WHEN _approve THEN 'approve' ELSE 'reject' END, coalesce(_note, ''));
END $function$;
REVOKE ALL ON FUNCTION public.crm_decide_contract(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_decide_contract(uuid, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_contract_only_through_deal()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE code text;
BEGIN
  IF NEW.approval_status <> 'approved' OR OLD.approval_status = 'approved' OR coalesce(current_setting('app.crm_deal', true), '') = 'on' THEN RETURN NEW; END IF;
  SELECT l.lead_code INTO code FROM public.crm_lead_contracts lc JOIN public.crm_leads l ON l.id = lc.lead_id WHERE lc.contract_id = NEW.id LIMIT 1;
  IF code IS NOT NULL THEN RAISE EXCEPTION 'This contract is from Sales deal %. Approve the deal, so the client goes live and the win is counted.', code; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.crm_contract_only_through_deal() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_crm_contract_only_through_deal ON public.client_contracts;
CREATE TRIGGER a0_crm_contract_only_through_deal BEFORE UPDATE OF approval_status ON public.client_contracts
  FOR EACH ROW EXECUTE FUNCTION public.crm_contract_only_through_deal();

-- "Lead from <sales person>" on the client and its contract. Only the name: no value, no proposal.
CREATE OR REPLACE FUNCTION public.crm_lead_sources()
 RETURNS TABLE(contract_id uuid, unit_id uuid, lead_code text, lead_from text, won_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT lc.contract_id, cc.unit_id, l.lead_code, coalesce(nullif(l.owner_name, ''), 'Sales'), l.won_at
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.crm_leads l ON l.id = lc.lead_id
   WHERE coalesce(public.current_user_module_access('contracts', 'view'), false)
      OR coalesce(public.current_user_module_access('organizations', 'view'), false)
      OR public.crm_lead_visible(l.id);
$function$;
REVOKE ALL ON FUNCTION public.crm_lead_sources() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_lead_sources() TO authenticated;
REVOKE ALL ON FUNCTION public.crm_unit_details_missing(units, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_unit_details_missing(units, text) TO authenticated;
