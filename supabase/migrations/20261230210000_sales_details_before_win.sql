-- Client details first, then the win (owner 30-Dec, later the same day): a deal goes to leadership and is won only when
-- every client detail is filled. "Client accepted" still makes the client and the contract draft at once; the sales
-- person fills the client form, sends the deal, and follows it on their dashboard (crm_closing_deals).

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
  SELECT string_agg(DISTINCT x.d, ', ') INTO code
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
  CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d)
  WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid AND cc.approval_status = 'pending' AND cc.record_type = 'prospect';
  IF code IS NOT NULL THEN RAISE EXCEPTION 'The client details are not complete. Still needed: %. Send the deal back to the sales person.', code; END IF;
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
END $function$;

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
  SELECT string_agg(DISTINCT x.d, ', '), (array_agg(un.id ORDER BY un.code))[1] INTO missing, cust
  FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending' JOIN public.units un ON un.id = cc.unit_id
  CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d)
  WHERE lc.lead_id = l.id AND lc.quote_id = q.id;
  IF missing IS NOT NULL THEN RETURN jsonb_build_object('submitted', false, 'details_missing', missing, 'unit_id', cust); END IF;
  RETURN jsonb_build_object('submitted', true, 'request_id', public.crm_submit_for_approval(l.id, coalesce(_note, '')));
END $function$;

-- Deals after "Client accepted", with the one thing they wait on. Own deals for a sales person, all with Sales view-all.
CREATE OR REPLACE FUNCTION public.crm_closing_deals()
 RETURNS TABLE(lead_id uuid, lead_code text, company_name text, owner_id uuid, owner_name text, monthly_value numeric,
   state text, details_left text[], note text, since timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH l AS (
    SELECT x.*, s.is_won, s.is_lost FROM public.crm_leads x JOIN public.crm_stages s ON s.key = x.stage_key
     WHERE public.current_user_can_crm() AND (public.crm_view_all() OR x.owner_id = public.current_user_candidate_id() OR x.created_by = auth.uid())),
  q AS (SELECT DISTINCT ON (y.lead_id) y.* FROM public.crm_quotes y WHERE y.status <> 'rejected' ORDER BY y.lead_id, y.version DESC),
  d AS (
    SELECT lc.lead_id, lc.quote_id, cc.approval_status, un.id AS unit_id,
      CASE WHEN cc.approval_status = 'pending' THEN public.crm_unit_setup_missing(un, cc.gst_option)
           WHEN cc.status = 'active' AND lc.created_unit THEN public.crm_unit_details_missing(un, cc.gst_option) ELSE '{}'::text[] END AS missing,
      EXISTS (SELECT 1 FROM public.contract_resources cr WHERE cr.contract_id = cc.id AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0) AS no_rate
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id LEFT JOIN public.units un ON un.id = cc.unit_id
    WHERE lc.lead_id IN (SELECT id FROM l)),
  r AS (SELECT DISTINCT ON (a.entity_id) a.entity_id, a.status, a.decision_note, a.created_at FROM public.approval_requests a
         WHERE a.workflow_key = 'sales_deal_approval' AND a.entity_id IN (SELECT id FROM l) ORDER BY a.entity_id, a.created_at DESC)
  SELECT l.id, l.lead_code, l.company_name, l.owner_id, l.owner_name,
    coalesce((SELECT w.monthly_value FROM public.crm_deal_wins w WHERE w.lead_id = l.id ORDER BY w.won_at DESC LIMIT 1), q.total_monthly, l.estimated_monthly_value, 0),
    CASE WHEN l.is_won THEN 'won' WHEN l.is_lost THEN 'lost' WHEN r.status = 'pending' THEN 'leadership'
         WHEN NOT EXISTS (SELECT 1 FROM d WHERE d.lead_id = l.id AND d.quote_id = q.id AND d.approval_status = 'pending') THEN 'setup'
         WHEN EXISTS (SELECT 1 FROM d WHERE d.lead_id = l.id AND d.quote_id = q.id AND d.approval_status = 'pending' AND d.no_rate) THEN 'rates'
         WHEN m.miss IS NOT NULL THEN 'details' WHEN r.status = 'rejected' THEN 'sent_back' ELSE 'ready' END,
    CASE WHEN l.is_lost THEN '{}'::text[] ELSE coalesce(m.miss, '{}'::text[]) END,
    CASE WHEN r.status = 'rejected' AND NOT l.is_won AND NOT l.is_lost THEN coalesce(r.decision_note, '') ELSE '' END,
    coalesce(l.won_at, l.lost_at, CASE WHEN r.status = 'pending' THEN r.created_at END, q.client_response_at, q.updated_at)
  FROM l LEFT JOIN q ON q.lead_id = l.id LEFT JOIN r ON r.entity_id = l.id
  LEFT JOIN LATERAL (SELECT array_agg(DISTINCT t.v ORDER BY t.v) AS miss FROM d CROSS JOIN LATERAL unnest(d.missing) t(v)
     WHERE d.lead_id = l.id AND CASE WHEN l.is_won THEN d.approval_status <> 'pending' ELSE d.quote_id = q.id AND d.approval_status = 'pending' END) m ON true
  WHERE (l.is_won AND l.won_at > now() - interval '60 days') OR (l.is_lost AND l.lost_at > now() - interval '60 days' AND q.status = 'signed')
     OR (NOT l.is_won AND NOT l.is_lost AND q.status = 'signed')
  ORDER BY l.is_won, l.is_lost, 10 DESC;
$function$;
REVOKE ALL ON FUNCTION public.crm_closing_deals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_closing_deals() TO authenticated;
