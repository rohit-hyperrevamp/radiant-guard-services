-- Sales & Marketing (CRM) end-to-end — 3/3: contract draft, leadership approval, recruitment hand-off.
--   crm_build_contract_draft(lead, quote, contract, org, sites)  one pending draft contract per site,
--       DB codes (PROS-/ORG/CLI under an advisory lock), lines copied from the proposal. A line that was
--       priced from an existing contract line copies that saved rate card verbatim (same evaluated
--       amounts the contract editor stored); other lines carry role, headcount, shift, gross and the
--       matching day bases and must get their rate card in Client Contracts before approval.
--       New client / site are created INACTIVE and only go live on approval.
--   crm_rate_templates(role)    saved rate cards of live contracts for that role (price a proposal line)
--   crm_deal_state(lead)        drafts + rate-card check + approval status for the deal page
--   crm_submit_for_approval(lead, note)  needs the newest proposal accepted by the client and drafts
--       built from it with complete rate cards → approval_create('sales_deal_approval', …)
--   approval_apply / approval_on_reject / approval_link / pending_overview learn sales_deal_approval:
--       approval activates client + site + contract (contract_code from next_contract_code(), same
--       fields as the manual Client Contracts approval), marks the lead Won, opens recruitment
--       openings per role and site, and tells the rep and the recruiters.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_next_code(_table text, _prefix text, _pad int DEFAULT 0)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('crm_next_code:' || _table));
  IF _table = 'customers' THEN
    SELECT coalesce(max((substring(code FROM '^(?:' || _prefix || ')([0-9]+)$'))::bigint), 0) INTO n FROM public.customers WHERE code ~* ('^' || _prefix || '[0-9]+$');
  ELSIF _table = 'units' THEN
    SELECT coalesce(max((substring(code FROM '^(?:' || _prefix || ')([0-9]+)$'))::bigint), 0) INTO n FROM public.units WHERE code ~* ('^' || _prefix || '[0-9]+$');
  ELSIF _table = 'prospect' THEN
    SELECT coalesce(max((substring(prospect_code FROM '^[Pp][Rr][Oo][Ss]-?([0-9]+)'))::bigint), 0) INTO n FROM public.client_contracts WHERE prospect_code ~* '^PROS-?[0-9]+';
  ELSIF _table = 'contract' THEN
    PERFORM pg_advisory_xact_lock(hashtext('crm_next_code:contract'));
    RETURN public.next_contract_code();
  ELSE RAISE EXCEPTION 'Unknown code series';
  END IF;
  RETURN _prefix || CASE WHEN _pad > 0 THEN lpad((n + 1)::text, _pad, '0') ELSE (n + 1)::text END;
END $$;
REVOKE ALL ON FUNCTION public.crm_next_code(text, text, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_site_key(_s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(regexp_replace(trim(coalesce(_s, '')), '\s+', ' ', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.crm_build_contract_draft(_lead uuid, _quote uuid, _contract jsonb, _org jsonb, _sites jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; newest uuid; cust uuid; made_cust boolean := false;
        site jsonb; u public.units; made_unit boolean; cid uuid; pcode text; ql record; src public.contract_resources;
        out jsonb := '[]'::jsonb; old_units uuid[] := '{}'; old_cust uuid[] := '{}'; x uuid; i int; me uuid := public.current_user_candidate_id();
        pdb uuid; bdb uuid; o jsonb := coalesce(_org->'new', '{}'::jsonb); sk text; seen text[] := '{}'; uname text;
        start_d date := nullif(_contract->>'start_date', '')::date; end_d date := nullif(_contract->>'end_date', '')::date;
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.id = l.approval_request_id AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer first';
  END IF;
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote AND lead_id = _lead;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Make a proposal first'; END IF;
  SELECT id INTO newest FROM public.crm_quotes WHERE lead_id = _lead AND status <> 'rejected' ORDER BY version DESC LIMIT 1;
  IF newest IS DISTINCT FROM q.id THEN RAISE EXCEPTION 'Build the draft from the newest proposal version'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id) THEN RAISE EXCEPTION 'The proposal has no lines'; END IF;
  IF start_d IS NULL THEN RAISE EXCEPTION 'Pick the contract start date'; END IF;
  IF end_d IS NOT NULL AND end_d < start_d THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF nullif(_contract->>'payroll_window_id', '') IS NULL THEN RAISE EXCEPTION 'Pick the payroll window'; END IF;
  IF coalesce(_contract->>'gst_option', 'csgst') NOT IN ('csgst', 'igst', 'none') THEN RAISE EXCEPTION 'Pick the GST option'; END IF;
  IF jsonb_array_length(coalesce(_sites, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add the site'; END IF;
  -- Every proposal line needs its site in the list.
  FOR ql IN SELECT DISTINCT public.crm_site_key(site_name) k, site_name FROM public.crm_quote_lines WHERE quote_id = q.id LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_sites) e WHERE public.crm_site_key(e->>'site_name') = ql.k) THEN
      RAISE EXCEPTION 'Choose the client site for "%"', coalesce(nullif(ql.site_name, ''), l.company_name);
    END IF;
  END LOOP;

  PERFORM set_config('app.crm_deal', 'on', true);
  -- Rebuild: earlier pending drafts of this deal are replaced (approved contracts are never touched).
  FOR x IN SELECT lc.contract_id FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
           WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect' LOOP
    old_units := old_units || ARRAY(SELECT lc.unit_id FROM public.crm_lead_contracts lc WHERE lc.contract_id = x AND lc.created_unit AND lc.unit_id IS NOT NULL);
    old_cust := old_cust || ARRAY(SELECT un.customer_id FROM public.crm_lead_contracts lc JOIN public.units un ON un.id = lc.unit_id
                                  WHERE lc.contract_id = x AND lc.created_customer AND un.customer_id IS NOT NULL);
    DELETE FROM public.contract_resources WHERE contract_id = x;
    DELETE FROM public.client_contracts WHERE id = x;
  END LOOP;

  -- Organisation.
  IF nullif(_org->>'customer_id', '') IS NOT NULL THEN
    SELECT id INTO cust FROM public.customers WHERE id = (_org->>'customer_id')::uuid;
    IF cust IS NULL THEN RAISE EXCEPTION 'That organisation no longer exists'; END IF;
  ELSE
    IF length(trim(coalesce(o->>'name', ''))) < 2 THEN RAISE EXCEPTION 'Write the organisation name'; END IF;
    SELECT id INTO cust FROM public.customers WHERE lower(name) = lower(trim(o->>'name'));
    IF cust IS NOT NULL AND NOT (cust = ANY (old_cust)) THEN
      RAISE EXCEPTION 'An organisation named "%" already exists — choose it under "Existing"', trim(o->>'name');
    END IF;
    IF cust IS NULL THEN
      INSERT INTO public.customers(code, name, address, industry_type, billing_name, billing_address1, billing_city, billing_state,
        billing_pincode, billing_email, billing_phone, status)
      VALUES (public.crm_next_code('customers', 'ORG'), trim(o->>'name'), trim(coalesce(o->>'address', '')), l.industry,
        trim(o->>'name'), trim(coalesce(o->>'address', '')), trim(coalesce(o->>'city', '')), trim(coalesce(o->>'state', '')),
        trim(coalesce(o->>'pincode', '')), l.contact_email, l.contact_phone, 'inactive')
      RETURNING id INTO cust;
    END IF;
    made_cust := true;
  END IF;

  FOR site IN SELECT * FROM jsonb_array_elements(_sites) LOOP
    sk := public.crm_site_key(site->>'site_name');
    IF sk = ANY (seen) THEN RAISE EXCEPTION 'The site "%" is listed twice', site->>'site_name'; END IF;
    seen := seen || sk;
    IF NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id AND public.crm_site_key(site_name) = sk) THEN CONTINUE; END IF;
    made_unit := false; u := NULL;
    IF nullif(site->>'unit_id', '') IS NOT NULL THEN
      SELECT * INTO u FROM public.units WHERE id = (site->>'unit_id')::uuid;
      IF u.id IS NULL THEN RAISE EXCEPTION 'That site no longer exists'; END IF;
      IF u.customer_id IS DISTINCT FROM cust THEN RAISE EXCEPTION 'Site % belongs to another organisation', u.code; END IF;
      IF EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.unit_id = u.id AND cc.record_type = 'client' AND cc.status = 'active') THEN
        RAISE EXCEPTION 'Site % already has a live contract — choose "New site" or end that contract first', u.code;
      END IF;
      made_unit := u.id = ANY (old_units);
    ELSE
      uname := trim(coalesce(site->'new'->>'name', ''));
      IF length(uname) < 2 THEN RAISE EXCEPTION 'Write the site name'; END IF;
      INSERT INTO public.units(code, name, customer_id, branch_id, location, pan_number, gst_number, billing_name,
        billing_address1, billing_city, billing_state, billing_pincode, client_address, client_city, client_state, client_pincode,
        emergency_contact_name, emergency_contact_mobile, status)
      VALUES (public.crm_next_code('units', 'CLI'), uname, cust, nullif(site->'new'->>'branch_id', '')::uuid,
        concat_ws(', ', nullif(trim(coalesce(site->'new'->>'city', '')), ''), nullif(trim(coalesce(site->'new'->>'state', '')), '')),
        upper(trim(coalesce(o->>'pan', ''))), coalesce(nullif(upper(trim(coalesce(o->>'gstin', ''))), ''), l.gstin),
        coalesce((SELECT name FROM public.customers WHERE id = cust), l.company_name),
        trim(coalesce(site->'new'->>'address', '')), trim(coalesce(site->'new'->>'city', '')), trim(coalesce(site->'new'->>'state', '')),
        trim(coalesce(site->'new'->>'pincode', '')), trim(coalesce(site->'new'->>'address', '')), trim(coalesce(site->'new'->>'city', '')),
        trim(coalesce(site->'new'->>'state', '')), trim(coalesce(site->'new'->>'pincode', '')), l.contact_name, l.contact_phone, 'inactive')
      RETURNING * INTO u;
      made_unit := true;
    END IF;

    pcode := public.crm_next_code('prospect', 'PROS-', 4);
    INSERT INTO public.client_contracts(unit_id, start_date, end_date, expiry_date, original_start_date, description,
      service_type_id, payroll_window_id, billing_type_id, gst_option, record_type, prospect_code, status, approval_status,
      prospect_stage, created_by)
    VALUES (u.id, start_d, end_d, end_d, start_d,
      'Sales deal ' || l.lead_code || ' · ' || l.company_name || ' · proposal ' || q.quote_no || ' v' || q.version,
      nullif(_contract->>'service_type_id', '')::uuid, (_contract->>'payroll_window_id')::uuid,
      nullif(_contract->>'billing_type_id', '')::uuid, coalesce(_contract->>'gst_option', 'csgst'),
      'prospect', pcode, 'inactive', 'pending', 'new', auth.uid())
    RETURNING id INTO cid;

    i := 0;
    FOR ql IN SELECT * FROM public.crm_quote_lines WHERE quote_id = q.id AND public.crm_site_key(site_name) = sk ORDER BY sort_order LOOP
      src := NULL;
      IF ql.source_resource_id IS NOT NULL THEN SELECT * INTO src FROM public.contract_resources WHERE id = ql.source_resource_id; END IF;
      IF src.id IS NOT NULL THEN
        -- Saved rate card of an existing contract line, copied as stored (already evaluated by the editor).
        INSERT INTO public.contract_resources(contract_id, designation_id, service_type_id, quantity, components, gross, sort_order,
          payroll_day_base_id, benefits, deductions, employer_contributions, role_key, shift_hours, billing_day_base_id,
          round_off_final, round_off_totals, ot_multiplier, ot_basis, ot_formula, ot_esi, ot_hourly_rate, ot_hourly_esic,
          invoice_present_cap, invoice_ed_rate_formula, invoice_ed_per_hour, invoice_ed_label, invoice_day_rate_formula)
        VALUES (cid, ql.designation_id, coalesce(nullif(_contract->>'service_type_id', '')::uuid, src.service_type_id), ql.quantity,
          src.components, src.gross, i, src.payroll_day_base_id, src.benefits, src.deductions, src.employer_contributions,
          src.role_key, ql.shift_hours, src.billing_day_base_id, src.round_off_final, src.round_off_totals, src.ot_multiplier,
          src.ot_basis, src.ot_formula, src.ot_esi, src.ot_hourly_rate, src.ot_hourly_esic, src.invoice_present_cap,
          src.invoice_ed_rate_formula, src.invoice_ed_per_hour, src.invoice_ed_label, src.invoice_day_rate_formula);
      ELSE
        SELECT id INTO pdb FROM public.payroll_day_bases WHERE enabled AND method = 'fixed_days' AND fixed_days = ql.paid_days ORDER BY sort_order LIMIT 1;
        SELECT id INTO bdb FROM public.billing_day_bases WHERE enabled AND method = 'fixed_days' AND fixed_days = ql.paid_days ORDER BY sort_order LIMIT 1;
        INSERT INTO public.contract_resources(contract_id, designation_id, service_type_id, quantity, gross, sort_order,
          payroll_day_base_id, billing_day_base_id, shift_hours)
        VALUES (cid, ql.designation_id, nullif(_contract->>'service_type_id', '')::uuid, ql.quantity, ql.gross_salary, i, pdb, bdb, ql.shift_hours);
      END IF;
      i := i + 1;
    END LOOP;

    INSERT INTO public.crm_lead_contracts(lead_id, contract_id, unit_id, site_name, quote_id, created_unit, created_customer)
    VALUES (_lead, cid, u.id, trim(coalesce(site->>'site_name', '')), q.id, made_unit, made_cust);
    out := out || jsonb_build_object('contract_id', cid, 'prospect_code', pcode, 'unit_id', u.id, 'unit_code', u.code, 'site_name', site->>'site_name');
  END LOOP;

  -- Sites / organisation made for an earlier draft and no longer used are removed (only if nothing else uses them).
  FOREACH x IN ARRAY old_units LOOP
    IF x IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.client_contracts WHERE unit_id = x) THEN
      BEGIN DELETE FROM public.units WHERE id = x AND status = 'inactive'; EXCEPTION WHEN others THEN NULL; END;
    END IF;
  END LOOP;
  FOREACH x IN ARRAY old_cust LOOP
    IF x IS NOT NULL AND x IS DISTINCT FROM cust AND NOT EXISTS (SELECT 1 FROM public.units WHERE customer_id = x) THEN
      BEGIN DELETE FROM public.customers WHERE id = x AND status = 'inactive'; EXCEPTION WHEN others THEN NULL; END;
    END IF;
  END LOOP;

  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  SELECT _lead, 'contract', 'Contract draft built from proposal v' || q.version,
    string_agg((e->>'prospect_code') || ' · ' || coalesce(nullif(e->>'site_name', ''), l.company_name), ', '),
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), '')
  FROM jsonb_array_elements(out) e;
  UPDATE public.crm_leads SET last_activity_at = now() WHERE id = _lead;
  PERFORM set_config('app.crm_deal', 'off', true);
  RETURN out;
END $$;

-- Rate cards a rep can price a proposal line from: saved lines of live client contracts for a role
-- (amounts exactly as the contract editor stored them; the page totals them with contractMonthlyBilling).
CREATE OR REPLACE FUNCTION public.crm_rate_templates(_designation uuid)
RETURNS TABLE(resource_id uuid, contract_code text, unit_code text, unit_name text, shift_hours int, components jsonb, benefits jsonb,
              employer_contributions jsonb, round_off_final boolean, round_off_totals jsonb, payroll_day_base text, billing_day_base text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT cr.id, cc.contract_code, un.code, un.name, cr.shift_hours, cr.components, cr.benefits, cr.employer_contributions,
         cr.round_off_final, cr.round_off_totals, pdb.name, bdb.name
  FROM public.contract_resources cr
  JOIN public.client_contracts cc ON cc.id = cr.contract_id
  JOIN public.units un ON un.id = cc.unit_id
  LEFT JOIN public.payroll_day_bases pdb ON pdb.id = cr.payroll_day_base_id
  LEFT JOIN public.billing_day_bases bdb ON bdb.id = cr.billing_day_base_id
  WHERE public.current_user_can_crm()
    AND (public.is_admin_user() OR public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS NOT FALSE)
    AND cr.designation_id = _designation AND cc.record_type = 'client' AND cc.status = 'active'
    AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) > 0
  ORDER BY cc.start_date DESC NULLS LAST, cr.updated_at DESC
  LIMIT 40;
$$;

-- Drafts, rate-card readiness and approval status for the deal page (rep, view-all, or approver).
CREATE OR REPLACE FUNCTION public.crm_deal_state(_lead uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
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
      'can_decide', r.status = 'pending' AND r.requested_by IS DISTINCT FROM me AND (
          public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('super_admin', 'admin')
          OR coalesce(public.workflow_step_matches(s.id, me), false)));
  END IF;
  RETURN jsonb_build_object('drafts', drafts, 'approval', appr);
END $$;

CREATE OR REPLACE FUNCTION public.crm_submit_for_approval(_lead uuid, _note text DEFAULT '')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
END $$;

-- Final approval: client + site + contract go live, deal Won, recruitment openings, notices.
CREATE OR REPLACE FUNCTION public.crm_apply_deal(_req public.approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
    FOR r IN SELECT cr.designation_id, cr.quantity, cr.shift_hours, d.name dname, coalesce(d.billable, false) billable
             FROM public.contract_resources cr LEFT JOIN public.designations d ON d.id = cr.designation_id
             WHERE cr.contract_id = c.id AND cr.quantity > 0 ORDER BY cr.sort_order LOOP
      INSERT INTO public.rec_openings(title, designation_id, branch_id, positions, description, status, workforce_class, billing_class,
        unit_id, crm_lead_id, created_by)
      VALUES (coalesce(r.dname, 'Staff') || ' — ' || c.unit_name || ' (' || c.unit_code || ')', r.designation_id, c.unit_branch, r.quantity,
        'New client ' || l.company_name || ', site ' || c.unit_name || ' (' || c.unit_code || '). ' || r.quantity || ' × ' || coalesce(r.dname, 'staff')
          || ', ' || r.shift_hours || '-hour shift. Contract starts ' || coalesce(to_char(c.start_date, 'DD Mon YYYY'), 'soon') || '. From sales deal ' || l.lead_code || '.',
        'open', CASE WHEN r.billable THEN 'blue_collar' ELSE 'white_collar' END, CASE WHEN r.billable THEN 'billable' ELSE 'non_billable' END,
        c.unit_id, l.id, auth.uid());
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
  IF owner_user IS DISTINCT FROM requester_user THEN
    PERFORM public.crm_notify_user(owner_user, 'crm_lead', 'Deal won · ' || l.company_name,
      'Leadership approved the deal. The contract is live and recruitment has the openings.', '/admin/sales/prospects/' || l.id, l.id);
  END IF;
  FOR u IN SELECT user_id FROM public.user_ids_with_module_access('recruitment', 'edit') LOOP
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT u, auth.uid(), 'recruitment', 'New openings · ' || l.company_name,
      total_pos || ' people needed (' || opened || ' opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ') for the new client ' || l.company_name || '. Assign staff from Recruitment → Openings.',
      '/admin/hr/recruitment/openings', 'rec_opening', l.id::text
    WHERE u IS DISTINCT FROM auth.uid();
  END LOOP;
  PERFORM set_config('app.crm_deal', 'off', true);
END $$;
REVOKE ALL ON FUNCTION public.crm_apply_deal(public.approval_requests) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_deal_sent_back(_req public.approval_requests, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads; who text; owner_user uuid;
BEGIN
  SELECT * INTO l FROM public.crm_leads WHERE id = _req.entity_id;
  IF l.id IS NULL THEN RETURN; END IF;
  SELECT full_name INTO who FROM public.candidates WHERE id = public.current_user_candidate_id();
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (l.id, 'approval', CASE WHEN _req.status = 'cancelled' THEN 'Approval request withdrawn' ELSE 'Leadership sent it back' END,
    coalesce(_note, ''), auth.uid(), public.current_user_candidate_id(), coalesce(who, ''));
  UPDATE public.crm_leads SET last_activity_at = now() WHERE id = l.id;
  owner_user := public.get_user_id_by_candidate(l.owner_id);
  IF _req.status = 'rejected' AND owner_user IS DISTINCT FROM public.get_user_id_by_candidate(_req.requested_by) THEN
    PERFORM public.crm_notify_user(owner_user, 'crm_lead', 'Sent back · ' || l.company_name, coalesce(nullif(_note, ''), 'Leadership sent the deal back.'),
      '/admin/sales/prospects/' || l.id, l.id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_deal_sent_back(public.approval_requests, text) FROM PUBLIC, anon, authenticated;

-- Approval engine dispatch (bodies as live, plus the sales deal branch).
CREATE OR REPLACE FUNCTION public.approval_apply(_req approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE k text; sets text[] := '{}'; newv jsonb := '{}'::jsonb;
BEGIN
  IF _req.workflow_key = 'employee_sensitive_change' THEN
    FOR k IN SELECT jsonb_object_keys(_req.payload -> 'changes') LOOP
      IF k = ANY (public.sensitive_employee_fields()) THEN
        newv := newv || jsonb_build_object(k, _req.payload -> 'changes' -> k -> 'to');
        sets := sets || format('%I = (jsonb_populate_record(NULL::public.candidates, $1)).%I', k, k);
      END IF;
    END LOOP;
    IF cardinality(sets) > 0 THEN
      PERFORM set_config('app.approved_change', 'on', true);
      EXECUTE 'UPDATE public.candidates SET ' || array_to_string(sets, ', ') || ' WHERE id = $2' USING newv, _req.entity_id;
      PERFORM set_config('app.approved_change', 'off', true);
    END IF;
  ELSIF _req.workflow_key = 'recruitment_onboarding' THEN
    PERFORM public.rec_onboard_do(_req.entity_id);
  ELSIF _req.workflow_key = 'sales_deal_approval' THEN
    PERFORM public.crm_apply_deal(_req);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.approval_on_reject(_req approval_requests, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r record;
BEGIN
  IF _req.workflow_key = 'recruitment_onboarding' THEN
    SELECT * INTO r FROM public.rec_onboarding_requests WHERE id = _req.entity_id;
    IF r.id IS NOT NULL AND r.status = 'pending' THEN
      UPDATE public.rec_onboarding_requests SET status = 'sent_back', decided_by = auth.uid(), decided_at = now(),
        decision_note = coalesce(_note,'') WHERE id = r.id;
      UPDATE public.rec_candidates SET stage = 'hr_approved' WHERE id = r.candidate_id;
      INSERT INTO public.rec_events(candidate_id, event, details) VALUES (r.candidate_id, 'sent_back', coalesce(_note,''));
    END IF;
  ELSIF _req.workflow_key = 'employee_onboarding' THEN
    PERFORM set_config('app.approval_engine', 'on', true);
    UPDATE public.candidates SET status = 'rejected', rejection_reason = coalesce(nullif(_note,''), 'Sent back')
    WHERE id = _req.entity_id AND status = 'pending';
    PERFORM set_config('app.approval_engine', 'off', true);
  ELSIF _req.workflow_key = 'sales_deal_approval' THEN
    PERFORM public.crm_deal_sent_back(_req, _note);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.approval_link(_req approval_requests)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT CASE _req.workflow_key
    WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || _req.entity_id
    WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || _req.entity_id
    ELSE '/admin/approvals?request=' || _req.id END;
$function$;

-- Pending tracker opens the deal page for sales deals.
DO $$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef('public.pending_overview()'::regprocedure) INTO src;
  IF position('sales_deal_approval' in src) = 0 THEN
    src := replace(src, 'CASE a.workflow_key WHEN ''employee_onboarding'' THEN ''/admin/hr/joiners?review='' || a.entity_id ELSE',
      'CASE a.workflow_key WHEN ''employee_onboarding'' THEN ''/admin/hr/joiners?review='' || a.entity_id WHEN ''sales_deal_approval'' THEN ''/admin/sales/prospects/'' || a.entity_id ELSE');
    IF position('sales_deal_approval' in src) = 0 THEN RAISE EXCEPTION 'pending_overview link not patched'; END IF;
    EXECUTE src;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['crm_build_contract_draft(uuid,uuid,jsonb,jsonb,jsonb)', 'crm_deal_state(uuid)', 'crm_submit_for_approval(uuid,text)', 'crm_rate_templates(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
