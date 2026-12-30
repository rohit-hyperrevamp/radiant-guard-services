-- Prospect to client, in the owner's order (31-Dec): organisation -> client -> is the client interested -> contract and
-- rates (one window) -> email to the client with both documents, colleagues told -> the client's answer -> leadership -> client.

ALTER TABLE public.crm_quotes ADD COLUMN IF NOT EXISTS email_to text[] NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS email_cc text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS email_subject text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS email_body text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sent_files jsonb NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS inform uuid[] NOT NULL DEFAULT '{}';

-- Organisation, client(s) and the prospect in one save: all of it, or nothing.
CREATE OR REPLACE FUNCTION public.crm_create_prospect(_lead jsonb, _org jsonb, _sites jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE id uuid := public.crm_create_lead(_lead, '[]'::jsonb);
BEGIN
  PERFORM public.crm_start_client(id, '{}'::jsonb, _org, _sites);
  RETURN id;
END $function$;

CREATE OR REPLACE FUNCTION public._crm_deal_terms_ready(_lead uuid, _quote uuid)
 RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending'
      WHERE lc.lead_id = _lead AND lc.quote_id = _quote AND (cc.start_date IS NULL OR cc.payroll_window_id IS NULL)) THEN
    RAISE EXCEPTION 'Choose the contract start date and the payroll window first'; END IF;
END $function$;

-- Everything the client is sent must be made first: client, contract dates, all details, billing and salary of every role.
CREATE OR REPLACE FUNCTION public._crm_proposal_ready(_quote uuid)
 RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; missing text;
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote;
  IF (SELECT accepted_at FROM public.crm_leads WHERE id = q.lead_id) IS NULL THEN RAISE EXCEPTION 'First write that the client is interested'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending'
                 WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id) THEN RAISE EXCEPTION 'Create the client first, then send the proposal'; END IF;
  PERFORM public._crm_deal_terms_ready(q.lead_id, q.id);
  SELECT string_agg(DISTINCT x.d, ', ') INTO missing
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending' JOIN public.units un ON un.id = cc.unit_id
    CROSS JOIN LATERAL unnest(public.crm_unit_setup_missing(un, cc.gst_option)) x(d) WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'Fill the client details first. Still needed: %', missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_quote_lines WHERE quote_id = q.id) OR EXISTS (
    SELECT 1 FROM public.crm_lead_contracts lc JOIN public.contract_resources cr ON cr.contract_id = lc.contract_id
     WHERE lc.lead_id = q.lead_id AND lc.quote_id = q.id AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0) THEN
    RAISE EXCEPTION 'Build the billing and salary of every role first'; END IF;
END $function$;

-- "Contract and rates", first two pages: dates, window and GST on the deal's contract(s), and what the office needs on its new
-- client(s). Only the keys sent are changed. Returns what is still missing.
CREATE OR REPLACE FUNCTION public.crm_save_deal_contract(_lead uuid, _terms jsonb, _units jsonb DEFAULT '[]'::jsonb, _checked boolean DEFAULT false)
 RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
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
      gst_number = CASE WHEN r ? 'gst_number' THEN g ELSE u.gst_number END, gst_payable = CASE WHEN r ? 'gst_number' THEN g <> '' ELSE u.gst_payable END,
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

-- ── sending ────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_find_people(_words text[])
 RETURNS TABLE(id uuid, name text, code text, note text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.id, trim(c.full_name), c.employee_code, concat_ws(' · ', g.name, d.name)
    FROM public.candidates c LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.departments d ON d.id = c.department_id
   WHERE public.current_user_can_crm() AND c.status = 'active' AND coalesce(c.is_enabled, true) AND c.id IS DISTINCT FROM public.current_user_candidate_id()
     AND (coalesce(c.non_billable, false) OR coalesce(c.role_key, '') NOT IN ('', 'guard', 'field_officer', 'driver', 'employee'))
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(_words, '{}')) w WHERE position(lower(w) IN lower(concat_ws(' ', c.full_name, c.employee_code, g.name, d.name))) = 0)
   ORDER BY c.full_name LIMIT 30;
$function$;

-- Who can look after a client (names only). Sales people cannot read employee records, so the HR executive and payroll
-- manager lists were empty for them and the client details could never be finished.
CREATE OR REPLACE FUNCTION public.crm_office_people()
 RETURNS TABLE(id uuid, name text, code text, role_key text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.id, trim(c.full_name), c.employee_code, c.role_key FROM public.candidates c
   WHERE public.current_user_can_crm() AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true) AND c.role_key IN ('hr', 'hr_executive', 'payroll')
   ORDER BY c.full_name;
$function$;

-- Who is told by default: as this sales person chose last time, else those who approve deals (Workflow Manager).
CREATE OR REPLACE FUNCTION public.crm_proposal_form(_quote uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; me uuid := public.current_user_candidate_id(); ids uuid[]; mail text;
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  PERFORM public.crm_assert_lead(q.lead_id);
  SELECT x.inform INTO ids FROM public.crm_quotes x WHERE x.sent_at IS NOT NULL AND x.email_subject <> '' AND (x.lead_id = q.lead_id OR x.created_by = auth.uid())
   ORDER BY x.lead_id = q.lead_id DESC, x.sent_at DESC LIMIT 1;
  IF ids IS NULL THEN SELECT array_agg(DISTINCT a) INTO ids FROM public.workflow_step_approver_ids('sales_deal_approval', 1) a; END IF;
  SELECT lower(trim(c.email)) INTO mail FROM public.candidates c WHERE c.id = me AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND lower(c.email) <> lower(c.employee_code) || '@radiantguards.com';
  RETURN jsonb_build_object('reply_to', coalesce(mail, ''), 'inform', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', trim(c.full_name), 'note', d.name) ORDER BY c.full_name), '[]')
    FROM public.candidates c LEFT JOIN public.designations d ON d.id = c.designation_id WHERE c.id = ANY (ids) AND c.status = 'active' AND coalesce(c.is_enabled, true) AND c.id IS DISTINCT FROM me));
END $function$;

-- Saves the email exactly as it will go out. The server then sends what is saved here, never what a page tells it.
CREATE OR REPLACE FUNCTION public.crm_proposal_prepare(_quote uuid, _to text[], _cc text[], _subject text, _body text, _files jsonb, _inform uuid[])
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; e text; t text[] := '{}'; c text[] := '{}'; f jsonb; files jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  PERFORM public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer — make a new version to send again'; END IF;
  PERFORM public._crm_proposal_ready(q.id);
  FOREACH e IN ARRAY coalesce(_to, '{}') || coalesce(_cc, '{}') LOOP
    IF trim(e) !~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$' THEN RAISE EXCEPTION 'Not an email address: %', e; END IF;
  END LOOP;
  SELECT coalesce(array_agg(DISTINCT lower(trim(x))), '{}') INTO t FROM unnest(_to) x;
  SELECT coalesce(array_agg(DISTINCT lower(trim(x))), '{}') INTO c FROM unnest(_cc) x WHERE NOT lower(trim(x)) = ANY (t);
  IF cardinality(t) > 10 OR cardinality(c) > 20 THEN RAISE EXCEPTION 'Too many email addresses'; END IF;
  IF length(trim(coalesce(_subject, ''))) < 3 OR length(trim(coalesce(_body, ''))) < 10 THEN RAISE EXCEPTION 'Write the email subject and message'; END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(_files, '[]'::jsonb)) LOOP
    IF coalesce(f->>'path', '') NOT LIKE 'proposals/' || q.id || '/%' OR f->>'path' LIKE '%..%' THEN RAISE EXCEPTION 'Attachment not made for this proposal'; END IF;
    files := files || jsonb_build_object('path', f->>'path', 'name', left(coalesce(nullif(f->>'name', ''), 'Document.pdf'), 200));
  END LOOP;
  IF jsonb_array_length(files) = 0 THEN RAISE EXCEPTION 'The proposal and rate structure are not attached'; END IF;
  UPDATE public.crm_quotes SET email_to = t, email_cc = c, email_subject = trim(_subject), email_body = _body, sent_files = files,
    inform = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_inform, '{}')) x JOIN public.candidates p ON p.id = x AND p.status = 'active'), updated_at = now() WHERE id = q.id;
END $function$;

CREATE OR REPLACE FUNCTION public.crm_proposal_to_send(_quote uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes;
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  PERFORM public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer'; END IF;
  PERFORM public._crm_proposal_ready(q.id);
  IF cardinality(q.email_to) = 0 THEN RAISE EXCEPTION 'Type the client''s email address'; END IF;
  RETURN jsonb_build_object('to', q.email_to, 'cc', q.email_cc, 'subject', q.email_subject, 'body', q.email_body, 'files', q.sent_files,
    'reply_to', public.crm_proposal_form(q.id)->>'reply_to');
END $function$;

CREATE OR REPLACE FUNCTION public._crm_tell_proposal_sent(_quote uuid)
 RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; l public.crm_leads; me text; n int; ttl text; msg text; lnk text := '/admin/proposal/' || _quote;
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote; SELECT * INTO l FROM public.crm_leads WHERE id = q.lead_id;
  SELECT trim(full_name) INTO me FROM public.candidates WHERE id = public.current_user_candidate_id();
  ttl := 'Proposal sent to ' || l.company_name;
  msg := 'Sent by ' || coalesce(me, 'the sales team') || ' · ₹' || to_char(q.total_monthly, 'FM99,99,99,99,990.00') || ' a month. Open it to see the message and the attached rates.';
  WITH who AS (SELECT DISTINCT public.get_user_id_by_candidate(x) uid FROM unnest(q.inform) x),
  bell AS (INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT uid, auth.uid(), 'own_proposal_sent', ttl, msg, lnk, 'crm_quote', q.id::text FROM who WHERE uid IS NOT NULL AND uid IS DISTINCT FROM auth.uid() RETURNING 1),
  push AS (INSERT INTO public.presence_check_pushes(user_id, title, body, link, alarm)
    SELECT uid, ttl, left(msg, 180), lnk, false FROM who WHERE uid IS DISTINCT FROM auth.uid() AND EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = who.uid) RETURNING 1)
  SELECT count(*) INTO n FROM bell;
  RETURN n;
END $function$;

-- One sent proposal, for the people it was shared with (and whoever may see the deal).
CREATE OR REPLACE FUNCTION public._crm_can_see_proposal(_quote text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.crm_quotes q WHERE q.id::text = _quote AND (public.crm_lead_visible(q.lead_id)
    OR (q.sent_at IS NOT NULL AND public.is_current_employee_active() AND public.current_user_candidate_id() = ANY (q.inform))));
$function$;

CREATE OR REPLACE FUNCTION public.crm_proposal_view(_quote uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public._crm_can_see_proposal(_quote::text) THEN RAISE EXCEPTION 'This proposal is not shared with you.' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object('id', q.id, 'lead_id', l.id, 'can_open_deal', public.crm_lead_visible(l.id), 'company', l.company_name, 'by', l.owner_name, 'version', q.version,
      'status', q.status, 'answer', q.client_response_note, 'total', q.total_monthly, 'sent_at', q.sent_at, 'to', q.email_to, 'subject', q.email_subject, 'body', q.email_body, 'files', q.sent_files,
      'won', EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND s.is_won),
      'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('role', x.designation_label, 'site', x.site_name, 'people', x.quantity, 'hours', x.shift_hours, 'rate', x.billing_rate) ORDER BY x.sort_order), '[]')
        FROM public.crm_quote_lines x WHERE x.quote_id = q.id)) FROM public.crm_quotes q JOIN public.crm_leads l ON l.id = q.lead_id WHERE q.id = _quote);
END $function$;

CREATE OR REPLACE FUNCTION public.current_user_can_upload_proposal_file(_name text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.crm_quotes q JOIN public.crm_leads l ON l.id = q.lead_id WHERE q.id::text = split_part(_name, '/', 2) AND q.status IN ('draft', 'sent')
    AND public.current_user_can_crm() AND (public.crm_view_all() OR l.owner_id = public.current_user_candidate_id() OR l.created_by = auth.uid()));
$function$;
CREATE OR REPLACE FUNCTION public.current_user_can_read_proposal_file(_name text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT public._crm_can_see_proposal(split_part(_name, '/', 2)); $function$;

DROP POLICY IF EXISTS "proposal files write" ON storage.objects;
CREATE POLICY "proposal files write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'contract-copies' AND name LIKE 'proposals/%' AND public.current_user_can_upload_proposal_file(name));
DROP POLICY IF EXISTS "proposal files read" ON storage.objects;
CREATE POLICY "proposal files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'proposals/%' AND public.current_user_can_read_proposal_file(name));

REVOKE ALL ON FUNCTION public._crm_deal_terms_ready(uuid, uuid), public._crm_proposal_ready(uuid), public._crm_tell_proposal_sent(uuid), public._crm_can_see_proposal(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_create_prospect(jsonb, jsonb, jsonb), public.crm_save_deal_contract(uuid, jsonb, jsonb, boolean), public.crm_find_people(text[]), public.crm_office_people(), public.crm_proposal_form(uuid),
  public.crm_proposal_prepare(uuid, text[], text[], text, text, jsonb, uuid[]), public.crm_proposal_to_send(uuid), public.crm_proposal_view(uuid),
  public.current_user_can_upload_proposal_file(text), public.current_user_can_read_proposal_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_create_prospect(jsonb, jsonb, jsonb), public.crm_save_deal_contract(uuid, jsonb, jsonb, boolean), public.crm_find_people(text[]), public.crm_office_people(), public.crm_proposal_form(uuid),
  public.crm_proposal_prepare(uuid, text[], text[], text, text, jsonb, uuid[]), public.crm_proposal_to_send(uuid), public.crm_proposal_view(uuid),
  public.current_user_can_upload_proposal_file(text), public.current_user_can_read_proposal_file(text) TO authenticated;

-- ── the earlier steps, in the new order ────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.crm_build_contract_draft(_lead uuid, _quote uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; newest uuid; cust uuid; made_cust boolean := false;
        site jsonb; u public.units; made_unit boolean; cid uuid; pcode text; ql record; src public.contract_resources;
        out jsonb := '[]'::jsonb; old_units uuid[] := '{}'; old_cust uuid[] := '{}'; x uuid; i int; me uuid := public.current_user_candidate_id();
        pdb uuid; bdb uuid; o jsonb := coalesce(_org->'new', '{}'::jsonb); sk text; seen text[] := '{}'; uname text; no_lines boolean; files jsonb; bill jsonb;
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
  SELECT _lead, 'contract', CASE WHEN no_lines THEN 'Organisation and client added' ELSE 'Contract draft built from proposal v' || q.version END,
    string_agg((e->>'prospect_code') || ' · ' || coalesce(nullif(e->>'site_name', ''), l.company_name), ', '),
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), '')
  FROM jsonb_array_elements(out) e;
  UPDATE public.crm_leads SET last_activity_at = now() WHERE id = _lead;
  PERFORM set_config('app.crm_deal', 'off', true);
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.crm_start_client(_lead uuid, _contract jsonb, _org jsonb, _sites jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes;
BEGIN
  IF public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS FALSE AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You do not have permission to make proposals' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM public.crm_quotes WHERE lead_id = _lead AND status <> 'rejected' ORDER BY version DESC LIMIT 1;
  IF q.id IS NULL THEN
    INSERT INTO public.crm_quotes(lead_id, quote_no, version, status, created_by) VALUES (_lead, 'P-' || l.lead_code, 1, 'draft', auth.uid()) RETURNING * INTO q;
  END IF;
  RETURN public.crm_build_contract_draft(_lead, q.id, _contract, _org, _sites);
END $function$;

CREATE OR REPLACE FUNCTION public.crm_rebuild_draft(_lead uuid, _quote uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; sites jsonb; cust_name text; spare uuid[]; i int;
BEGIN
  SELECT cc.start_date, cc.end_date, cc.payroll_window_id, cc.gst_option, cc.billing_type_id, cc.service_type_id, un.customer_id INTO c
    FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id JOIN public.units un ON un.id = cc.unit_id
   WHERE lc.lead_id = _lead AND cc.approval_status = 'pending' AND cc.record_type = 'prospect' ORDER BY lc.created_at LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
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
  IF l.accepted_at IS NULL THEN RAISE EXCEPTION 'First write that the client is interested'; END IF;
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

CREATE OR REPLACE FUNCTION public.crm_review_lead(_lead uuid, _accepted boolean, _reason text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); me uuid := public.current_user_candidate_id();
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF NOT _accepted THEN
    IF trim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Say why the client is not interested'; END IF;
    PERFORM public.crm_set_stage(_lead, 'lost', 'Not interested: ' || trim(_reason));
    RETURN;
  END IF;
  IF l.accepted_at IS NOT NULL THEN RETURN; END IF;
  UPDATE public.crm_leads SET accepted_at = now(), accepted_by = me, last_activity_at = now() WHERE id = _lead;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (_lead, 'note', 'Client is interested', '', auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
END $function$;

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

CREATE OR REPLACE FUNCTION public.crm_mark_proposal_sent(_quote uuid, _sent_to text DEFAULT ''::text, _via text DEFAULT 'email'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; l public.crm_leads; cur public.crm_stages; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer — make a new version to send again'; END IF;
  IF q.status = 'draft' THEN PERFORM public._crm_proposal_ready(q.id); END IF;
  UPDATE public.crm_quotes SET status = 'sent', sent_at = now(), sent_to = coalesce(_sent_to, ''), sent_via = coalesce(_via, ''), updated_at = now() WHERE id = q.id;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (q.lead_id, 'proposal', 'Proposal v' || q.version || ' sent', 'To ' || coalesce(nullif(_sent_to, ''), 'the client') || ' ' || CASE lower(coalesce(nullif(_via, ''), 'email')) WHEN 'whatsapp' THEN 'on WhatsApp' WHEN 'by hand' THEN 'by hand (in person)' ELSE 'by ' || coalesce(nullif(_via, ''), 'email') END,
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  UPDATE public.crm_leads SET last_activity_at = now(),
    stage_key = CASE WHEN cur.sort_order < 40 AND NOT cur.is_lost THEN 'quote_sent' ELSE stage_key END
  WHERE id = q.lead_id;
  PERFORM public._crm_tell_proposal_sent(q.id);
END $function$;

CREATE OR REPLACE FUNCTION public.crm_closing_deals()
 RETURNS TABLE(lead_id uuid, lead_code text, company_name text, owner_id uuid, owner_name text, monthly_value numeric, state text, details_left text[], note text, since timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH l AS (
    SELECT x.*, s.is_won, s.is_lost FROM public.crm_leads x JOIN public.crm_stages s ON s.key = x.stage_key
     WHERE public.current_user_can_crm() AND (public.crm_view_all() OR x.owner_id = public.current_user_candidate_id() OR x.created_by = auth.uid())),
  q AS (SELECT DISTINCT ON (y.lead_id) y.* FROM public.crm_quotes y WHERE y.status <> 'rejected' ORDER BY y.lead_id, y.version DESC),
  d AS (
    SELECT lc.lead_id, lc.quote_id, cc.approval_status, un.id AS unit_id, cc.payroll_window_id IS NULL OR cc.start_date IS NULL AS no_terms,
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
         WHEN NOT EXISTS (SELECT 1 FROM public.crm_quote_lines ql WHERE ql.quote_id = q.id) OR EXISTS (SELECT 1 FROM d WHERE d.lead_id = l.id AND d.quote_id = q.id AND d.approval_status = 'pending' AND d.no_terms) THEN 'rates'
         WHEN m.miss IS NOT NULL THEN 'details'
         WHEN q.status = 'draft' THEN 'send' WHEN q.status = 'sent' THEN 'client' WHEN q.status = 'changes' THEN 'changes'
         WHEN r.status = 'rejected' THEN 'sent_back' ELSE 'ready' END,
    CASE WHEN l.is_lost THEN '{}'::text[] ELSE coalesce(m.miss, '{}'::text[]) END,
    CASE WHEN r.status = 'rejected' AND NOT l.is_won AND NOT l.is_lost THEN coalesce(r.decision_note, '') ELSE '' END,
    coalesce(l.won_at, l.lost_at, CASE WHEN r.status = 'pending' THEN r.created_at END, q.client_response_at, q.updated_at)
  FROM l LEFT JOIN q ON q.lead_id = l.id LEFT JOIN r ON r.entity_id = l.id
  LEFT JOIN LATERAL (SELECT array_agg(DISTINCT t.v ORDER BY t.v) AS miss FROM d CROSS JOIN LATERAL unnest(d.missing) t(v)
     WHERE d.lead_id = l.id AND CASE WHEN l.is_won THEN d.approval_status <> 'pending' ELSE d.quote_id = q.id AND d.approval_status = 'pending' END) m ON true
  WHERE (l.is_won AND l.won_at > now() - interval '60 days') OR (l.is_lost AND l.lost_at > now() - interval '60 days' AND q.status = 'signed')
     OR (NOT l.is_won AND NOT l.is_lost AND l.accepted_at IS NOT NULL AND (q.status = 'signed' OR EXISTS (SELECT 1 FROM d WHERE d.lead_id = l.id AND d.approval_status = 'pending')))
  ORDER BY l.is_won, l.is_lost, 10 DESC;
$function$;
