-- Check round 12 (2-Jan-2027): duty kept without signal meets its own duty and person; old months open with the right dates and
-- list clients with attendance only; a changed proposal text asks the client again; old salaries follow the person's own sites.
DROP FUNCTION IF EXISTS public.self_punch_from_phone(text, timestamptz, timestamptz, double precision, double precision, double precision, text, text, uuid);
CREATE OR REPLACE FUNCTION public.self_punch_from_phone(_kind text, _at timestamptz, _sent_at timestamptz, _lat double precision, _lng double precision,
  _accuracy double precision, _photo text DEFAULT NULL, _place text DEFAULT NULL, _unit uuid DEFAULT NULL,
  _person uuid DEFAULT NULL, _duty uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); t timestamptz; d date; p public.self_attendance_punches; _note text;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  -- A shared phone: another person's press stays on the phone until that person is signed in.
  IF _person IS NOT NULL AND _person <> me THEN RAISE EXCEPTION 'This duty belongs to another person.' USING ERRCODE = '55000'; END IF;
  IF _kind NOT IN ('in', 'out') OR _at IS NULL OR _sent_at IS NULL OR _sent_at < _at THEN RAISE EXCEPTION 'This duty time cannot be used.' USING ERRCODE = 'P0001'; END IF;
  t := now() - (_sent_at - _at);
  IF t < now() - interval '16 hours' THEN RAISE EXCEPTION 'This was pressed more than 16 hours ago. Please call your officer.' USING ERRCODE = 'P0001'; END IF;
  _note := left('No signal at ' || to_char(t AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || ', sent ' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || coalesce(' · ' || nullif(btrim(_place), ''), ''), 300);
  PERFORM pg_advisory_xact_lock(hashtextextended('punch:' || me, 0));
  IF _kind = 'in' THEN
    d := public._punch_day_now(me, t);
    SELECT * INTO p FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.punch_date = d AND x.check_in_at IS NOT NULL;
    IF p.id IS NOT NULL THEN RETURN jsonb_build_object('id', p.id, 'already', true); END IF;
    IF EXISTS (SELECT 1 FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.check_in_at <= t AND x.check_out_at > t) THEN
      RAISE EXCEPTION 'You were already on duty at that time.' USING ERRCODE = 'P0001'; END IF;
    PERFORM set_config('app.punch_at', t::text, true);
    INSERT INTO public.self_attendance_punches AS x (candidate_id, punch_date, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_in_photo_path, check_in_place, unit_id)
    VALUES (me, d, t, _lat, _lng, _accuracy, _photo, _note, _unit)
    ON CONFLICT (candidate_id, punch_date) DO UPDATE SET check_in_at = excluded.check_in_at, check_in_lat = excluded.check_in_lat, check_in_lng = excluded.check_in_lng,
      check_in_accuracy = excluded.check_in_accuracy, check_in_photo_path = excluded.check_in_photo_path, check_in_place = excluded.check_in_place, unit_id = excluded.unit_id
    RETURNING * INTO p;
  ELSE
    -- The very duty the person ended; without it only one that can still be running (the app shows a duty for 16 hours).
    SELECT * INTO p FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.check_in_at <= t
       AND CASE WHEN _duty IS NOT NULL THEN x.id = _duty ELSE x.check_in_at > t - interval '16 hours' END ORDER BY x.check_in_at DESC LIMIT 1;
    IF p.id IS NULL THEN RAISE EXCEPTION 'Start duty first, then end it.' USING ERRCODE = 'P0001'; END IF;
    IF p.check_out_at IS NOT NULL THEN
      -- Closed by the system because nobody answered, while this press waited for signal: the real end with its photo takes its place.
      IF p.check_out_photo_path IS NULL AND EXISTS (SELECT 1 FROM public.self_duty_days s WHERE s.punch_id = p.id AND s.closed_reason IN ('no_answer', 'midnight')
           AND t >= (SELECT max(k.start_at) FROM public.self_duty_parts k WHERE k.punch_id = p.id)) THEN
        PERFORM set_config('app.flex_duty', 'on', true);
        UPDATE public.self_attendance_punches SET check_out_at = NULL WHERE id = p.id;
        PERFORM set_config('app.flex_duty', '', true);
      ELSE RETURN jsonb_build_object('id', p.id, 'already', true); END IF;
    END IF;
    PERFORM set_config('app.punch_at', t::text, true);
    UPDATE public.self_attendance_punches SET check_out_at = t, check_out_lat = _lat, check_out_lng = _lng, check_out_accuracy = _accuracy, check_out_photo_path = _photo, check_out_place = _note
     WHERE id = p.id RETURNING * INTO p;
  END IF;
  PERFORM set_config('app.punch_at', '', true);
  RETURN jsonb_build_object('id', p.id, 'already', false, 'at', CASE WHEN _kind = 'in' THEN p.check_in_at ELSE p.check_out_at END);
END $function$;
REVOKE ALL ON FUNCTION public.self_punch_from_phone(text, timestamptz, timestamptz, double precision, double precision, double precision, text, text, uuid, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.self_punch_from_phone(text, timestamptz, timestamptz, double precision, double precision, double precision, text, text, uuid, uuid, uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.temporary_punch_days() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE today date := (coalesce(nullif(current_setting('app.punch_at', true), '')::timestamptz, now()) AT TIME ZONE 'Asia/Kolkata')::date; t record; c record;
BEGIN
  SELECT x.employee_code, x.status, x.is_enabled INTO c FROM public.candidates x WHERE x.id = NEW.candidate_id;
  IF auth.uid() IS NULL OR coalesce(c.employee_code, '') !~ '^TEMP[0-9]+$' THEN RETURN NEW; END IF;
  IF c.status NOT IN ('active', 'approved') OR NOT coalesce(c.is_enabled, true) THEN RAISE EXCEPTION 'Your app access is switched off. Please call your field officer.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.temporary_access x WHERE x.candidate_id = NEW.candidate_id;
  IF NOT FOUND OR t.stopped_at IS NOT NULL OR today > t.ends_on THEN RAISE EXCEPTION 'Your temporary duty days are over. Please call your field officer.' USING ERRCODE = '42501'; END IF;
  IF today < t.starts_on THEN RAISE EXCEPTION 'Your duty starts on %.', to_char(t.starts_on, 'DD Mon YYYY') USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;

create or replace function public.old_client_months(_client text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _code text; _unit uuid;
begin
  if not (public._old_month_access('attendance') or public._old_month_access('payroll') or public._old_month_access('invoice')) then return '[]'::jsonb; end if;
  _code := public._old_month_client(_client);
  if _code is null then return '[]'::jsonb; end if;
  select id into _unit from public.units where code = _code;
  return coalesce((
    with p as (select period_year y, period_month m, min(period_start) s, max(period_end) e from public.pages_payslip_archive where client_code = _code group by 1, 2),
    a as (select distinct period_year::int y, period_month::int m from public.pages_attendance_archive where client_code = _code and total > 0),
    k as (
      select y, m, s, e from p
      -- attendance without a payslip: its days sit in no other period of this client
      union all select a.y, a.m, make_date(a.y, a.m, 1), (make_date(a.y, a.m, 1) + interval '1 month - 1 day')::date from a
        where not exists (select 1 from p where p.y = a.y and p.m = a.m)
          and not exists (select 1 from p where p.s <= (make_date(a.y, a.m, 1) + interval '1 month - 1 day')::date and p.e >= make_date(a.y, a.m, 1))
    )
    select jsonb_agg(jsonb_build_object('y', k.y, 'm', k.m, 'start', coalesce(o.s, k.s), 'end', coalesce(o.e, k.e), 'own', o.s is not null) order by k.y, k.m)
      -- Radiant's own sheet opens with its own dates, or the live page finds no sheet and no payroll for them.
      from k left join lateral (select sh.period_start s, sh.period_end e from public.attendance_sheets sh where sh.unit_id = _unit
        and sh.period_end between make_date(k.y, k.m, 1) and (make_date(k.y, k.m, 1) + interval '1 month - 1 day')::date
        and exists (select 1 from public.attendance_entries t where t.unit_id = _unit and t.entry_date between sh.period_start and sh.period_end)
        order by sh.period_end desc limit 1) o on true), '[]'::jsonb);
end $$;

create or replace function public.old_month_sites(_year int, _month int, _what text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _reach uuid[]; _from date := make_date(_year, _month, 1); _to date := (make_date(_year, _month, 1) + interval '1 month - 1 day')::date;
begin
  if not public._old_month_access(_what) then raise exception 'Not allowed' using errcode = '42501'; end if;
  _reach := public._old_month_reach();
  return coalesce((
    with p as (
      select p.client_code c, max(p.client_name) n, min(p.period_start) s, max(p.period_end) e, count(distinct p.employee_code) people, sum(p.duty + p.ot) duties,
        case when _what = 'payroll' then sum(p.gross) end gross, case when _what = 'payroll' then sum(p.net_pay) end net,
        case when _what = 'invoice' then sum(b.grand_total) end bill
      from public.pages_payslip_archive p left join public.pages_payslip_bills b on _what = 'invoice' and b.payslip_id = p.id
      where p.period_year = _year and p.period_month = _month group by 1
      -- attendance without a payslip: its days sit in no other period of this client (same rule as old_client_months)
      union all select a.* from (
        select a.client_code, max(a.client_name) n, _from s, _to e, count(distinct a.employee_code) people, sum(a.duty + a.ot) duties, null::numeric gross, null::numeric net, null::numeric bill from public.pages_attendance_archive a
        where _what = 'attendance' and a.period_year = _year and a.period_month = _month and a.total > 0 group by 1) a
        where not exists (select 1 from public.pages_payslip_archive x where x.client_code = a.client_code and x.period_start <= _to and x.period_end >= _from
          and (x.period_year, x.period_month) between (extract(year from _from - 1)::int, extract(month from _from - 1)::int) and (extract(year from _to + 1)::int, extract(month from _to + 1)::int))
    ), own as (
      select distinct on (sh.unit_id) sh.unit_id, sh.period_start s, sh.period_end e from public.attendance_sheets sh
      where sh.period_end between _from and _to and exists (select 1 from public.attendance_entries t where t.unit_id = sh.unit_id and t.entry_date between sh.period_start and sh.period_end)
      order by sh.unit_id, sh.period_end desc
    ), r as (
      select u.id, p.c code, coalesce(u.name, p.n) name, u.alias_name, coalesce(o.s, p.s) s, coalesce(o.e, p.e) e, p.people, p.duties, p.gross, p.net, p.bill, (o.unit_id is not null) own from p
        left join public.units u on u.code = p.c left join own o on o.unit_id = u.id
      union all
      select u.id, u.code, u.name, u.alias_name, o.s, o.e, null, null, null, null, null, true from own o join public.units u on u.id = o.unit_id
        where not exists (select 1 from p where p.c = u.code)
    )
    select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'alias', r.alias_name, 'org', cu.name, 'state', coalesce(nullif(u.client_state, ''), u.billing_state),
      'start', r.s, 'end', r.e, 'people', r.people, 'duties', r.duties, 'gross', r.gross, 'net', r.net, 'bill', r.bill, 'own', r.own) order by r.name)
    from r left join public.units u on u.id = r.id left join public.customers cu on cu.id = u.customer_id
    where _reach is null or r.id = any(_reach)), '[]'::jsonb);
end $$;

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
    IF cur.status IN ('sent', 'signed') AND public._crm_same_for_client(cur.id, _lines)
       -- the notes and the date are printed on the proposal too
       AND btrim(coalesce(cur.notes, '')) = btrim(coalesce(_notes, '')) AND cur.valid_until IS NOT DISTINCT FROM _valid_until
       AND (SELECT coalesce(jsonb_agg(btrim(coalesce(x.notes, '')) ORDER BY x.sort_order), '[]') FROM public.crm_quote_lines x WHERE x.quote_id = cur.id)
         = (SELECT coalesce(jsonb_agg(btrim(coalesce(y.v->>'notes', '')) ORDER BY y.n), '[]') FROM jsonb_array_elements(_lines) WITH ORDINALITY y(v, n)) THEN q := cur; kept := true; END IF;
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
      SELECT e->'row' INTO old FROM jsonb_array_elements(hand) e WHERE e->>'sk' = sk AND (e->'row'->>'designation_id')::uuid = ql.designation_id AND (e->'row'->>'shift_hours')::int = ql.shift_hours
        -- two lines of one role: the second line takes the second saved rate
        ORDER BY (e->'row'->>'sort_order')::int NULLS LAST OFFSET (SELECT count(*) FROM public.crm_quote_lines z WHERE z.quote_id = q.id AND public.crm_site_key(z.site_name) = sk AND z.designation_id = ql.designation_id AND z.shift_hours = ql.shift_hours AND z.sort_order < ql.sort_order) LIMIT 1;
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

-- The client codes of the caller's own sites; NULL = every site.
create or replace function public.old_month_codes() returns text[]
language sql stable security definer set search_path to 'public' as $$
  select case when public._old_month_reach() is null then null else coalesce((select array_agg(u.code) from public.units u where u.id = any(public._old_month_reach())), '{}'::text[]) end;
$$;
revoke all on function public.old_month_codes() from public, anon; grant execute on function public.old_month_codes() to authenticated;
drop policy if exists "old payslips own sites" on public.pages_payslip_archive;
create policy "old payslips own sites" on public.pages_payslip_archive as restrictive for select to authenticated
  using ((select public.old_month_codes()) is null or client_code = any((select public.old_month_codes())::text[]));
drop policy if exists "old attendance own sites" on public.pages_attendance_archive;
create policy "old attendance own sites" on public.pages_attendance_archive as restrictive for select to authenticated
  using ((select public.old_month_codes()) is null or client_code = any((select public.old_month_codes())::text[]));
notify pgrst, 'reload schema';
