-- Sales order of work (owner 30-Dec evening): new lead -> accepted or not accepted -> organisation, client and all its
-- details -> rates -> send to the client -> changes if asked -> client accepts -> leadership -> the prospect becomes a
-- client by itself, won by its sales person. The client ID can be changed until the client is live.

ALTER TABLE public.crm_leads ADD COLUMN IF NOT EXISTS accepted_at timestamptz, ADD COLUMN IF NOT EXISTS accepted_by uuid;
-- Leads already being worked on count as accepted; nothing else on them changes (their own history stays as it is).
ALTER TABLE public.crm_leads DISABLE TRIGGER USER;
UPDATE public.crm_leads l SET accepted_at = l.created_at, accepted_by = l.created_by_candidate
 WHERE l.accepted_at IS NULL AND (l.stage_key <> 'new' OR EXISTS (SELECT 1 FROM public.crm_quotes q WHERE q.lead_id = l.id));
ALTER TABLE public.crm_leads ENABLE TRIGGER USER;

-- The sales person's review of a new lead. Not accepted = closed as lost, with the reason; it can be reopened.
CREATE OR REPLACE FUNCTION public.crm_review_lead(_lead uuid, _accepted boolean, _reason text DEFAULT '')
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); me uuid := public.current_user_candidate_id();
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF NOT _accepted THEN
    IF trim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Say why this lead is not accepted'; END IF;
    PERFORM public.crm_set_stage(_lead, 'lost', 'Not accepted: ' || trim(_reason));
    RETURN;
  END IF;
  IF l.accepted_at IS NOT NULL THEN RETURN; END IF;
  UPDATE public.crm_leads SET accepted_at = now(), accepted_by = me, last_activity_at = now() WHERE id = _lead;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (_lead, 'note', 'Lead accepted', '', auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
END $function$;
REVOKE ALL ON FUNCTION public.crm_review_lead(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_review_lead(uuid, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_build_contract_draft(_lead uuid, _quote uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; newest uuid; cust uuid; made_cust boolean := false;
        site jsonb; u public.units; made_unit boolean; cid uuid; pcode text; ql record; src public.contract_resources;
        out jsonb := '[]'::jsonb; old_units uuid[] := '{}'; old_cust uuid[] := '{}'; x uuid; i int; me uuid := public.current_user_candidate_id();
        pdb uuid; bdb uuid; o jsonb := coalesce(_org->'new', '{}'::jsonb); sk text; seen text[] := '{}'; uname text; no_lines boolean; files jsonb;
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
  -- A draft without roles yet: the client is made first, its rates come next (crm_start_client).
  no_lines := NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id);
  IF no_lines AND q.status <> 'draft' THEN RAISE EXCEPTION 'The proposal has no lines'; END IF;
  IF start_d IS NULL THEN RAISE EXCEPTION 'Pick the contract start date'; END IF;
  IF end_d IS NOT NULL AND end_d < start_d THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF nullif(_contract->>'payroll_window_id', '') IS NULL THEN RAISE EXCEPTION 'Pick the payroll window'; END IF;
  IF coalesce(_contract->>'gst_option', 'csgst') NOT IN ('csgst', 'igst', 'igst_always', 'none') THEN RAISE EXCEPTION 'Pick the GST option'; END IF;
  IF jsonb_array_length(coalesce(_sites, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add the site'; END IF;
  -- Every proposal line needs its site in the list.
  FOR ql IN SELECT DISTINCT public.crm_site_key(site_name) k, site_name FROM public.crm_quote_lines WHERE quote_id = q.id LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_sites) e WHERE public.crm_site_key(e->>'site_name') = ql.k) THEN
      RAISE EXCEPTION 'Choose the client site for "%"', coalesce(nullif(ql.site_name, ''), l.company_name);
    END IF;
  END LOOP;

  PERFORM set_config('app.crm_deal', 'on', true);
  -- Files attached to the draft (signed agreement, rate sheet) move to the new draft of the same client.
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', lc.unit_id, 'row', to_jsonb(f))), '[]'::jsonb) INTO files
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.contract_copies f ON f.contract_id = cc.id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect';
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
    made_cust := cust = ANY (old_cust);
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
    IF NOT no_lines AND NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id AND public.crm_site_key(site_name) = sk) THEN CONTINUE; END IF;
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
      IF jsonb_typeof(ql.structure->'resource') = 'object' THEN
        -- Structure BUILT in the prospect with the contract role editor (billing + salary): copied exactly as built.
        INSERT INTO public.contract_resources(contract_id, designation_id, service_type_id, quantity, components, gross, sort_order,
          payroll_day_base_id, benefits, deductions, employer_contributions, role_key, shift_hours, billing_day_base_id,
          round_off_final, round_off_totals, ot_multiplier, ot_basis, ot_formula, ot_esi, ot_hourly_rate, ot_hourly_esic,
          invoice_present_cap, invoice_ed_rate_formula, invoice_ed_per_hour, invoice_ed_label, invoice_day_rate_formula, salary_structure, billing_wo_paid, salary_wo_paid)
        SELECT cid, ql.designation_id, coalesce(nullif(_contract->>'service_type_id', '')::uuid, nullif(b->>'service_type_id', '')::uuid), ql.quantity,
          coalesce(b->'components', '[]'::jsonb), coalesce((b->>'gross')::numeric, ql.gross_salary), i,
          nullif(b->>'payroll_day_base_id', '')::uuid, coalesce(b->'benefits', '[]'::jsonb), coalesce(b->'deductions', '[]'::jsonb),
          coalesce(b->'employer_contributions', '[]'::jsonb), nullif(b->>'role_key', ''), ql.shift_hours,
          nullif(b->>'billing_day_base_id', '')::uuid, coalesce((b->>'round_off_final')::boolean, false), coalesce(b->'round_off_totals', '{}'::jsonb),
          coalesce((b->>'ot_multiplier')::numeric, 1), coalesce(b->>'ot_basis', 'components'), nullif(b->>'ot_formula', ''),
          CASE WHEN jsonb_typeof(b->'ot_esi') = 'object' THEN b->'ot_esi' END, (b->>'ot_hourly_rate')::numeric, (b->>'ot_hourly_esic')::numeric,
          coalesce((b->>'invoice_present_cap')::boolean, false), nullif(b->>'invoice_ed_rate_formula', ''), coalesce((b->>'invoice_ed_per_hour')::boolean, false),
          nullif(b->>'invoice_ed_label', ''), nullif(b->>'invoice_day_rate_formula', ''),
          CASE WHEN jsonb_typeof(b->'salary_structure') = 'object' AND b->'salary_structure' <> '{}'::jsonb THEN b->'salary_structure' END,
          coalesce((b->>'billing_wo_paid')::boolean, false), coalesce((b->>'salary_wo_paid')::boolean, false)
        FROM (SELECT ql.structure->'resource' AS b) x;
      ELSIF src.id IS NOT NULL THEN
        -- Saved rate card of an existing contract line, copied as stored (already evaluated by the editor).
        INSERT INTO public.contract_resources(contract_id, designation_id, service_type_id, quantity, components, gross, sort_order,
          payroll_day_base_id, benefits, deductions, employer_contributions, role_key, shift_hours, billing_day_base_id,
          round_off_final, round_off_totals, ot_multiplier, ot_basis, ot_formula, ot_esi, ot_hourly_rate, ot_hourly_esic,
          invoice_present_cap, invoice_ed_rate_formula, invoice_ed_per_hour, invoice_ed_label, invoice_day_rate_formula, billing_wo_paid, salary_wo_paid)
        VALUES (cid, ql.designation_id, coalesce(nullif(_contract->>'service_type_id', '')::uuid, src.service_type_id), ql.quantity,
          src.components, src.gross, i, src.payroll_day_base_id, src.benefits, src.deductions, src.employer_contributions,
          src.role_key, ql.shift_hours, src.billing_day_base_id, src.round_off_final, src.round_off_totals, src.ot_multiplier,
          src.ot_basis, src.ot_formula, src.ot_esi, src.ot_hourly_rate, src.ot_hourly_esic, src.invoice_present_cap,
          src.invoice_ed_rate_formula, src.invoice_ed_per_hour, src.invoice_ed_label, src.invoice_day_rate_formula, src.billing_wo_paid, src.salary_wo_paid);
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
    INSERT INTO public.contract_copies SELECT (jsonb_populate_record(NULL::public.contract_copies, (f.e->'row') || jsonb_build_object('contract_id', cid))).*
      FROM jsonb_array_elements(files) f(e) WHERE (f.e->>'unit_id')::uuid = u.id;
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
END $function$;

-- Make the organisation, the client(s) and the contract of an accepted lead, before any rate is entered.
CREATE OR REPLACE FUNCTION public.crm_start_client(_lead uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes;
BEGIN
  IF l.accepted_at IS NULL THEN RAISE EXCEPTION 'First accept this lead'; END IF;
  IF public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS FALSE AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You do not have permission to make proposals' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM public.crm_quotes WHERE lead_id = _lead AND status <> 'rejected' ORDER BY version DESC LIMIT 1;
  IF q.id IS NULL THEN
    INSERT INTO public.crm_quotes(lead_id, quote_no, version, status, created_by) VALUES (_lead, 'P-' || l.lead_code, 1, 'draft', auth.uid()) RETURNING * INTO q;
  END IF;
  RETURN public.crm_build_contract_draft(_lead, q.id, _contract, _org, _sites);
END $function$;
REVOKE ALL ON FUNCTION public.crm_start_client(uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_start_client(uuid, jsonb, jsonb, jsonb) TO authenticated;

-- After the rates change: build the contract again for the same organisation, clients, dates, window and GST.
CREATE OR REPLACE FUNCTION public.crm_rebuild_draft(_lead uuid, _quote uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c record; sites jsonb; cust_name text; spare uuid[]; i int;
BEGIN
  SELECT cc.start_date, cc.end_date, cc.payroll_window_id, cc.gst_option, cc.billing_type_id, cc.service_type_id, un.customer_id INTO c
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect' ORDER BY lc.created_at LIMIT 1;
  IF NOT FOUND OR c.payroll_window_id IS NULL OR c.start_date IS NULL THEN RETURN; END IF;
  SELECT name INTO cust_name FROM public.customers WHERE id = c.customer_id;
  SELECT jsonb_agg(CASE WHEN s.old_unit IS NOT NULL THEN jsonb_build_object('site_name', s.site_name, 'unit_id', s.old_unit)
      ELSE jsonb_build_object('site_name', s.site_name, 'new', jsonb_build_object('name', cust_name || coalesce(' — ' || nullif(s.site_name, ''), ''),
        'address', s.address, 'city', s.city, 'state', s.state, 'pincode', s.pincode)) END) INTO sites
  FROM (SELECT DISTINCT ON (public.crm_site_key(ql.site_name)) trim(coalesce(ql.site_name, '')) AS site_name, l.address, l.city, l.state, l.pincode,
      (SELECT lc.unit_id FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = lc.unit_id AND un.customer_id = c.customer_id
        WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND public.crm_site_key(lc.site_name) = public.crm_site_key(ql.site_name) LIMIT 1) AS old_unit
    FROM public.crm_quote_lines ql JOIN public.crm_leads l ON l.id = _lead WHERE ql.quote_id = _quote ORDER BY public.crm_site_key(ql.site_name), ql.sort_order) s;
  -- A client whose site was renamed in the rates stays that client (its ID and filled details are kept).
  SELECT array_agg(lc.unit_id ORDER BY lc.created_at) INTO spare FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = lc.unit_id AND un.customer_id = c.customer_id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(sites) s WHERE s->>'unit_id' = lc.unit_id::text);
  FOR i IN 0..coalesce(jsonb_array_length(sites), 0) - 1 LOOP
    CONTINUE WHEN sites->i ? 'unit_id' OR coalesce(cardinality(spare), 0) = 0;
    sites := jsonb_set(sites, ARRAY[i::text], jsonb_build_object('site_name', sites->i->>'site_name', 'unit_id', spare[1]));
    spare := spare[2:];
  END LOOP;
  PERFORM public.crm_build_contract_draft(_lead, _quote, jsonb_build_object('start_date', c.start_date, 'end_date', c.end_date,
    'payroll_window_id', c.payroll_window_id, 'gst_option', c.gst_option, 'billing_type_id', c.billing_type_id, 'service_type_id', c.service_type_id),
    jsonb_build_object('customer_id', c.customer_id), sites);
END $function$;
REVOKE ALL ON FUNCTION public.crm_rebuild_draft(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_save_proposal(_lead uuid, _quote uuid, _lines jsonb, _valid_until date DEFAULT NULL::date, _notes text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; r jsonb; i int := 0; total numeric := 0;
        d public.designations; ver int; qn text; made boolean := false;
BEGIN
  IF public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS FALSE AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You do not have permission to make proposals' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.id = l.approval_request_id AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer first';
  END IF;
  IF l.accepted_at IS NULL THEN RAISE EXCEPTION 'First accept this lead'; END IF;
  IF jsonb_array_length(coalesce(_lines, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add at least one line'; END IF;
  IF _quote IS NOT NULL THEN
    SELECT * INTO q FROM public.crm_quotes WHERE id = _quote AND lead_id = _lead FOR UPDATE;
    IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  END IF;
  IF q.id IS NULL OR q.status <> 'draft' THEN
    -- Older drafts are retired by the new version.
    UPDATE public.crm_quotes SET status = 'rejected', updated_at = now() WHERE lead_id = _lead AND status = 'draft';
    SELECT coalesce(max(version), 0) + 1, coalesce(max(quote_no), 'P-' || l.lead_code) INTO ver, qn FROM public.crm_quotes WHERE lead_id = _lead;
    INSERT INTO public.crm_quotes(lead_id, quote_no, version, status, created_by) VALUES (_lead, qn, ver, 'draft', auth.uid()) RETURNING * INTO q;
    made := true;
  END IF;
  -- Replacing the lines is part of an edit (checked above), so it must not need the Delete switch.
  PERFORM set_config('app.crm_deal', 'on', true);
  DELETE FROM public.crm_quote_lines WHERE quote_id = q.id;
  PERFORM set_config('app.crm_deal', 'off', true);
  FOR r IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    d := NULL;
    IF nullif(r->>'designation_id', '') IS NOT NULL THEN SELECT * INTO d FROM public.designations WHERE id = (r->>'designation_id')::uuid; END IF;
    IF d.id IS NULL THEN RAISE EXCEPTION 'Choose the role on every line'; END IF;
    IF coalesce((r->>'quantity')::int, 0) < 1 THEN RAISE EXCEPTION 'Headcount must be at least 1 (%)', d.name; END IF;
    IF coalesce((r->>'billing_rate')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'Enter the monthly rate per person for %', d.name; END IF;
    INSERT INTO public.crm_quote_lines(quote_id, designation_id, designation_label, quantity, shift_hours, paid_days, gross_salary,
      billing_rate, notes, sort_order, site_name, structure, source_resource_id)
    VALUES (q.id, d.id, d.name, (r->>'quantity')::int, coalesce(nullif(r->>'shift_hours', '')::int, 8),
      coalesce(nullif(r->>'paid_days', '')::int, 26), coalesce(nullif(r->>'gross_salary', '')::numeric, 0),
      (r->>'billing_rate')::numeric, trim(coalesce(r->>'notes', '')), i, trim(coalesce(r->>'site_name', '')),
      CASE WHEN jsonb_typeof(r->'structure') = 'object' THEN r->'structure' END, nullif(r->>'source_resource_id', '')::uuid);
    total := total + (r->>'quantity')::int * (r->>'billing_rate')::numeric;
    i := i + 1;
  END LOOP;
  UPDATE public.crm_quotes SET total_monthly = round(total, 2), valid_until = _valid_until, notes = coalesce(_notes, ''), updated_at = now() WHERE id = q.id;
  UPDATE public.crm_leads SET estimated_monthly_value = round(total, 2), last_activity_at = now() WHERE id = _lead;
  -- Timeline: every save of a proposal version (made or changed), with its total.
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (_lead, 'proposal',
    CASE WHEN made AND q.version > 1 THEN 'Proposal v' || q.version || ' made (new version)'
         WHEN made THEN 'Proposal v' || q.version || ' made' ELSE 'Proposal v' || q.version || ' changed' END,
    i || ' line' || CASE WHEN i = 1 THEN '' ELSE 's' END || ' · ₹' || to_char(round(total, 2), 'FM99,99,99,99,990') || ' / month',
    auth.uid(), public.current_user_candidate_id(),
    coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), ''));
  -- The client made for this deal follows the new rates at once (same client, same details).
  PERFORM public.crm_rebuild_draft(_lead, q.id);
  RETURN q.id;
END $function$;

CREATE OR REPLACE FUNCTION public.crm_mark_proposal_sent(_quote uuid, _sent_to text DEFAULT ''::text, _via text DEFAULT 'email'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE missing text; q public.crm_quotes; l public.crm_leads; cur public.crm_stages; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer — make a new version to send again'; END IF;
  -- Everything is made first, then it goes to the client (owner 30-Dec): client, all details, rates.
  IF q.status = 'draft' THEN
    IF NOT EXISTS (SELECT 1 FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending'
                   WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id) THEN RAISE EXCEPTION 'Create the client first, then send the proposal'; END IF;
    SELECT string_agg(DISTINCT x.d, ', ') INTO missing
      FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending' JOIN public.units un ON un.id = cc.unit_id
      CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d) WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id;
    IF missing IS NOT NULL THEN RAISE EXCEPTION 'Fill the client details first. Still needed: %', missing; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id) OR EXISTS (
      SELECT 1 FROM public.crm_lead_contracts lc JOIN public.contract_resources cr ON cr.contract_id = lc.contract_id
       WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0) THEN
      RAISE EXCEPTION 'Build the billing and salary of every role first'; END IF;
  END IF;
  UPDATE public.crm_quotes SET status = 'sent', sent_at = now(), sent_to = coalesce(_sent_to, ''), sent_via = coalesce(_via, ''), updated_at = now() WHERE id = q.id;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (q.lead_id, 'proposal', 'Proposal v' || q.version || ' sent', 'To ' || coalesce(nullif(_sent_to, ''), 'the client') || ' ' || CASE lower(coalesce(nullif(_via, ''), 'email')) WHEN 'whatsapp' THEN 'on WhatsApp' WHEN 'by hand' THEN 'by hand (in person)' ELSE 'by ' || coalesce(nullif(_via, ''), 'email') END,
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  UPDATE public.crm_leads SET last_activity_at = now(),
    stage_key = CASE WHEN cur.sort_order < 40 AND NOT cur.is_lost THEN 'quote_sent' ELSE stage_key END
  WHERE id = q.lead_id;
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
  -- The client was made before the proposal was sent: nothing to build, only the answer and the request.
  IF nullif(_contract->>'start_date', '') IS NULL AND EXISTS (SELECT 1 FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
      WHERE lc.lead_id = l.id AND lc.quote_id = q.id AND cc.approval_status = 'pending') THEN g := '';
  ELSE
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
  END IF;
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
      'start_date', cc.start_date, 'end_date', cc.end_date, 'payroll_window_id', cc.payroll_window_id, 'gst_option', cc.gst_option,
      'billing_type_id', cc.billing_type_id, 'service_type_id', cc.service_type_id,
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
END $function$;

CREATE OR REPLACE FUNCTION public.crm_save_client_setup(_unit uuid, _row jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE lead uuid := public.crm_setup_unit_allowed(_unit); cur public.units; nw public.units; gst text; new_code text;
BEGIN
  IF lead IS NULL THEN RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
  SELECT * INTO cur FROM public.units WHERE id = _unit;
  nw := jsonb_populate_record(cur, coalesce(_row, '{}'::jsonb) - 'id' - 'code' - 'status' - 'customer_id' - 'created_at'
          - 'setup_confirmed_at' - 'setup_confirmed_by' - 'coordinates_captured_by' - 'coordinates_captured_at');
  IF coalesce(trim(nw.name), '') = '' THEN RAISE EXCEPTION 'Client name is required'; END IF;
  -- The client ID is given automatically; it can be changed until the client is live.
  new_code := upper(regexp_replace(coalesce(nullif(trim(_row->>'code'), ''), cur.code), '\s', '', 'g'));
  IF new_code <> cur.code THEN
    IF cur.status::text = 'active' THEN RAISE EXCEPTION 'This client is live. Its ID is changed on the Clients page.'; END IF;
    IF new_code !~ '^[A-Z][A-Z0-9-]{1,19}$' OR new_code ~ '^TEMP' THEN RAISE EXCEPTION 'The client ID starts with a letter and has only letters, numbers or -, for example CLI5001'; END IF;
    IF EXISTS (SELECT 1 FROM public.units x WHERE upper(x.code) = new_code AND x.id <> _unit) THEN
      RAISE EXCEPTION 'Client ID % is already used by %', new_code, (SELECT x.name FROM public.units x WHERE upper(x.code) = new_code LIMIT 1); END IF;
  END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  UPDATE public.units SET
    code = new_code, name = nw.name, location = nw.location, description = nw.description, zone = nw.zone, branch_sap_code = nw.branch_sap_code,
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
  VALUES (lead, 'contract', 'Client details saved · ' || nw.code, nw.name || CASE WHEN new_code <> cur.code THEN ' · client ID changed from ' || cur.code ELSE '' END, auth.uid(), public.current_user_candidate_id(),
          coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), ''));
  RETURN public.crm_unit_details_missing(nw, gst);
END $function$;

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
         WHEN m.miss IS NOT NULL THEN 'details' WHEN NOT EXISTS (SELECT 1 FROM public.crm_quote_lines ql WHERE ql.quote_id = q.id) THEN 'rates'
         WHEN q.status = 'draft' THEN 'send' WHEN q.status = 'sent' THEN 'client' WHEN q.status = 'changes' THEN 'changes'
         WHEN r.status = 'rejected' THEN 'sent_back' ELSE 'ready' END,
    CASE WHEN l.is_lost THEN '{}'::text[] ELSE coalesce(m.miss, '{}'::text[]) END,
    CASE WHEN r.status = 'rejected' AND NOT l.is_won AND NOT l.is_lost THEN coalesce(r.decision_note, '') ELSE '' END,
    coalesce(l.won_at, l.lost_at, CASE WHEN r.status = 'pending' THEN r.created_at END, q.client_response_at, q.updated_at)
  FROM l LEFT JOIN q ON q.lead_id = l.id LEFT JOIN r ON r.entity_id = l.id
  LEFT JOIN LATERAL (SELECT array_agg(DISTINCT t.v ORDER BY t.v) AS miss FROM d CROSS JOIN LATERAL unnest(d.missing) t(v)
     WHERE d.lead_id = l.id AND CASE WHEN l.is_won THEN d.approval_status <> 'pending' ELSE d.quote_id = q.id AND d.approval_status = 'pending' END) m ON true
  WHERE (l.is_won AND l.won_at > now() - interval '60 days') OR (l.is_lost AND l.lost_at > now() - interval '60 days' AND q.status = 'signed')
     OR (NOT l.is_won AND NOT l.is_lost AND (q.status = 'signed' OR EXISTS (SELECT 1 FROM d WHERE d.lead_id = l.id AND d.approval_status = 'pending')))
  ORDER BY l.is_won, l.is_lost, 10 DESC;
$function$;
