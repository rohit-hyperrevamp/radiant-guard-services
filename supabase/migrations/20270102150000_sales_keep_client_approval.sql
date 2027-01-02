-- Sales journey (owner 2-Jan-2027): "Send to leadership" disappeared when sales only corrected a date after the client had approved,
-- because every save made a new proposal version. A save that changes nothing the client sees now keeps the client's answer.
-- And rebuilding the draft ("Change client") no longer drops rates the contracts team filled by hand.

CREATE OR REPLACE FUNCTION public._crm_same_for_client(_quote uuid, _lines jsonb)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH a AS (SELECT row_number() OVER (ORDER BY sort_order) n, * FROM public.crm_quote_lines WHERE quote_id = _quote),
  b AS (SELECT n, r FROM jsonb_array_elements(coalesce(_lines, '[]'::jsonb)) WITH ORDINALITY x(r, n)),
  bill AS (SELECT s.n, s.side, jsonb_agg(jsonb_build_array(l->>'name', round(coalesce(nullif(l->>'amount', '')::numeric, 0), 2)) ORDER BY l->>'name', l->>'amount') lines
    FROM (SELECT n, 'a' side, structure->'resource' res FROM a UNION ALL SELECT n, 'b', r->'structure'->'resource' FROM b) s
    CROSS JOIN LATERAL jsonb_array_elements((CASE WHEN jsonb_typeof(s.res->'components') = 'array' THEN s.res->'components' ELSE '[]' END)
      || (CASE WHEN jsonb_typeof(s.res->'benefits') = 'array' THEN s.res->'benefits' ELSE '[]' END)
      || (CASE WHEN jsonb_typeof(s.res->'employer_contributions') = 'array' THEN s.res->'employer_contributions' ELSE '[]' END)) l
    WHERE coalesce(nullif(l->>'amount', '')::numeric, 0) <> 0 GROUP BY 1, 2)
  SELECT count(*) > 0 AND bool_and(coalesce(
      a.designation_id = nullif(b.r->>'designation_id', '')::uuid
      AND a.quantity = (b.r->>'quantity')::int
      AND a.shift_hours = coalesce(nullif(b.r->>'shift_hours', '')::int, 8)
      AND round(a.billing_rate, 2) = round((b.r->>'billing_rate')::numeric, 2)
      AND public.crm_site_key(a.site_name) = public.crm_site_key(b.r->>'site_name')
      -- An older proposal had only the price: its breakup is filled in now, at the same price.
      AND (jsonb_typeof(a.structure->'resource') IS DISTINCT FROM 'object'
           OR (SELECT x.lines FROM bill x WHERE x.n = a.n AND x.side = 'a') IS NOT DISTINCT FROM (SELECT x.lines FROM bill x WHERE x.n = b.n AND x.side = 'b')), false))
  FROM a FULL JOIN b ON b.n = a.n
$function$;
REVOKE ALL ON FUNCTION public._crm_same_for_client(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_save_proposal(_lead uuid, _quote uuid, _lines jsonb, _valid_until date DEFAULT NULL::date, _notes text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; r jsonb; i int := 0; total numeric := 0;
        d public.designations; ver int; qn text; made boolean := false; kept boolean := false; cur public.crm_quotes;
BEGIN
  IF public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS FALSE AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You do not have permission to make proposals' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.id = l.approval_request_id AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer first';
  END IF;
  IF l.accepted_at IS NULL THEN RAISE EXCEPTION 'First write that the client is interested'; END IF;
  IF jsonb_array_length(coalesce(_lines, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add at least one line'; END IF;
  IF _quote IS NOT NULL THEN
    SELECT * INTO q FROM public.crm_quotes WHERE id = _quote AND lead_id = _lead FOR UPDATE;
    IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  END IF;
  -- Nothing the client sees has changed (roles, people, hours, price): only dates or the salary side. The client's answer stays.
  IF q.id IS NULL OR q.status <> 'draft' THEN
    SELECT * INTO cur FROM public.crm_quotes WHERE lead_id = _lead AND status <> 'rejected' ORDER BY version DESC LIMIT 1;
    IF cur.status IN ('sent', 'signed') AND public._crm_same_for_client(cur.id, _lines) THEN q := cur; kept := true; END IF;
  END IF;
  IF NOT kept AND (q.id IS NULL OR q.status <> 'draft') THEN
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
         WHEN kept THEN 'Contract changed, same price for the client (v' || q.version || ')'
         WHEN made THEN 'Proposal v' || q.version || ' made' ELSE 'Proposal v' || q.version || ' changed' END,
    i || ' line' || CASE WHEN i = 1 THEN '' ELSE 's' END || ' · ₹' || to_char(round(total, 2), 'FM99,99,99,99,990') || ' / month',
    auth.uid(), public.current_user_candidate_id(),
    coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), ''));
  -- The client made for this deal follows the new rates at once (same client, same details).
  PERFORM public.crm_rebuild_draft(_lead, q.id);
  RETURN q.id;
END $function$;

CREATE OR REPLACE FUNCTION public.crm_build_contract_draft(_lead uuid, _quote uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; newest uuid; cust uuid; made_cust boolean := false;
        site jsonb; u public.units; made_unit boolean; cid uuid; pcode text; ql record; src public.contract_resources;
        out jsonb := '[]'::jsonb; old_units uuid[] := '{}'; old_cust uuid[] := '{}'; x uuid; i int; me uuid := public.current_user_candidate_id();
        pdb uuid; bdb uuid; o jsonb := coalesce(_org->'new', '{}'::jsonb); sk text; seen text[] := '{}'; uname text; no_lines boolean; files jsonb; hand jsonb; old jsonb; bill jsonb;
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
  -- Dates and window are chosen with the rates; until then the draft has none (crm_save_deal_contract, checked before sending).
  IF start_d IS NULL AND q.status <> 'draft' THEN RAISE EXCEPTION 'Pick the contract start date'; END IF;
  IF end_d IS NOT NULL AND end_d < start_d THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF nullif(_contract->>'payroll_window_id', '') IS NULL AND q.status <> 'draft' THEN RAISE EXCEPTION 'Pick the payroll window'; END IF;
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
  -- Rates filled by hand in Client Contracts (the proposal line has none of its own) are kept for the same role at the same site.
  SELECT coalesce(jsonb_agg(jsonb_build_object('sk', public.crm_site_key(lc.site_name), 'row', to_jsonb(cr)) ORDER BY cr.sort_order), '[]'::jsonb) INTO hand
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.contract_resources cr ON cr.contract_id = cc.id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect' AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) > 0;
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
      bill := CASE WHEN trim(coalesce(o->>'address', '')) <> '' THEN o ELSE site->'new' END;
      INSERT INTO public.units(code, name, customer_id, branch_id, location, pan_number, gst_number, billing_name,
        billing_address1, billing_city, billing_state, billing_pincode, client_address, client_city, client_state, client_pincode,
        emergency_contact_name, emergency_contact_mobile, status)
      VALUES (public.crm_next_code('units', 'CLI'), uname, cust, nullif(site->'new'->>'branch_id', '')::uuid,
        concat_ws(', ', nullif(trim(coalesce(site->'new'->>'city', '')), ''), nullif(trim(coalesce(site->'new'->>'state', '')), '')),
        upper(trim(coalesce(o->>'pan', ''))), coalesce(nullif(upper(trim(coalesce(o->>'gstin', ''))), ''), l.gstin),
        coalesce((SELECT name FROM public.customers WHERE id = cust), l.company_name),
        trim(coalesce(bill->>'address', '')), trim(coalesce(bill->>'city', '')), trim(coalesce(bill->>'state', '')),
        trim(coalesce(bill->>'pincode', '')), trim(coalesce(site->'new'->>'address', '')), trim(coalesce(site->'new'->>'city', '')),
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
      nullif(_contract->>'service_type_id', '')::uuid, nullif(_contract->>'payroll_window_id', '')::uuid,
      nullif(_contract->>'billing_type_id', '')::uuid, coalesce(_contract->>'gst_option', 'csgst'),
      'prospect', pcode, 'inactive', 'pending', 'new', auth.uid())
    RETURNING id INTO cid;

    i := 0;
    FOR ql IN SELECT * FROM public.crm_quote_lines WHERE quote_id = q.id AND public.crm_site_key(site_name) = sk ORDER BY sort_order LOOP
      src := NULL;
      SELECT e->'row' INTO old FROM jsonb_array_elements(hand) e WHERE e->>'sk' = sk AND (e->'row'->>'designation_id')::uuid = ql.designation_id AND (e->'row'->>'shift_hours')::int = ql.shift_hours LIMIT 1;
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
      ELSIF old IS NOT NULL THEN
        INSERT INTO public.contract_resources SELECT (jsonb_populate_record(NULL::public.contract_resources,
          old || jsonb_build_object('id', gen_random_uuid(), 'contract_id', cid, 'quantity', ql.quantity, 'sort_order', i, 'created_at', now(), 'updated_at', now()))).*;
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
  SELECT _lead, 'contract', CASE WHEN no_lines THEN 'Organisation and client added' ELSE 'Contract draft built from proposal v' || q.version END,
    string_agg((e->>'prospect_code') || ' · ' || coalesce(nullif(e->>'site_name', ''), l.company_name), ', '),
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), '')
  FROM jsonb_array_elements(out) e;
  UPDATE public.crm_leads SET last_activity_at = now() WHERE id = _lead;
  PERFORM set_config('app.crm_deal', 'off', true);
  RETURN out;
END $function$;
