-- Sales builds the full billing + salary structure in the prospect (owner 15-Dec): crm_quote_lines.structure.resource
-- holds the contract_resources row built with the contract role editor; the draft copies it exactly (salary included;
-- an empty salary is filled with a billing copy by a01_salary_structure_default_copy).
CREATE OR REPLACE FUNCTION public.crm_build_contract_draft(_lead uuid, _quote uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      IF jsonb_typeof(ql.structure->'resource') = 'object' THEN
        -- Structure BUILT in the prospect with the contract role editor (billing + salary): copied exactly as built.
        INSERT INTO public.contract_resources(contract_id, designation_id, service_type_id, quantity, components, gross, sort_order,
          payroll_day_base_id, benefits, deductions, employer_contributions, role_key, shift_hours, billing_day_base_id,
          round_off_final, round_off_totals, ot_multiplier, ot_basis, ot_formula, ot_esi, ot_hourly_rate, ot_hourly_esic,
          invoice_present_cap, invoice_ed_rate_formula, invoice_ed_per_hour, invoice_ed_label, invoice_day_rate_formula, salary_structure)
        SELECT cid, ql.designation_id, coalesce(nullif(_contract->>'service_type_id', '')::uuid, nullif(b->>'service_type_id', '')::uuid), ql.quantity,
          coalesce(b->'components', '[]'::jsonb), coalesce((b->>'gross')::numeric, ql.gross_salary), i,
          nullif(b->>'payroll_day_base_id', '')::uuid, coalesce(b->'benefits', '[]'::jsonb), coalesce(b->'deductions', '[]'::jsonb),
          coalesce(b->'employer_contributions', '[]'::jsonb), nullif(b->>'role_key', ''), ql.shift_hours,
          nullif(b->>'billing_day_base_id', '')::uuid, coalesce((b->>'round_off_final')::boolean, false), coalesce(b->'round_off_totals', '{}'::jsonb),
          coalesce((b->>'ot_multiplier')::numeric, 1), coalesce(b->>'ot_basis', 'components'), nullif(b->>'ot_formula', ''),
          CASE WHEN jsonb_typeof(b->'ot_esi') = 'object' THEN b->'ot_esi' END, (b->>'ot_hourly_rate')::numeric, (b->>'ot_hourly_esic')::numeric,
          coalesce((b->>'invoice_present_cap')::boolean, false), nullif(b->>'invoice_ed_rate_formula', ''), coalesce((b->>'invoice_ed_per_hour')::boolean, false),
          nullif(b->>'invoice_ed_label', ''), nullif(b->>'invoice_day_rate_formula', ''),
          CASE WHEN jsonb_typeof(b->'salary_structure') = 'object' AND b->'salary_structure' <> '{}'::jsonb THEN b->'salary_structure' END
        FROM (SELECT ql.structure->'resource' AS b) x;
      ELSIF src.id IS NOT NULL THEN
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
END $function$;
