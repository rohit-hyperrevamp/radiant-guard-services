-- Sales & Marketing (CRM) end-to-end — 2/3: transactional RPCs for the rep's daily work.
--   crm_me()                         who am I in sales (candidate, view-all, delete right)
--   crm_owner_options()              staff picker for the lead owner
--   crm_org_options() / crm_unit_options(customer)   client / site pickers for the contract draft
--   crm_create_lead(lead, requirements)              lead + requirement lines; sales leadership told
--   crm_update_lead(lead, patch)                     details / owner
--   crm_save_requirements(lead, rows)                replace requirement lines
--   crm_log_activity(lead, kind, outcome, note, next)  structured call / meeting outcome; may move stage
--   crm_set_stage(lead, stage, reason)               manual move (Won is refused; Lost needs a reason)
--   crm_save_proposal(lead, quote, lines, valid, notes)  edit draft or start the next version
--   crm_mark_proposal_sent(quote, to, via)           record that the proposal went to the client
--   crm_client_response(quote, response, note)       client accepted / asked for changes
--   crm_alert_rep(lead, kind, message)               leadership alert → rep notification
--   crm_ack_alert(alert, note)                       rep acknowledges → sender notified
-- Every write checks current_user_can_crm() + lead visibility (own / view_all) itself.
BEGIN;

-- Lead → leadership notices go to whoever approves deals in Workflow Manager (no fixed roles).
CREATE OR REPLACE FUNCTION public.crm_notify_user(_user uuid, _type text, _title text, _message text, _link text, _entity uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
  SELECT _user, auth.uid(), _type, _title, coalesce(_message, ''), coalesce(_link, ''), 'crm_lead', coalesce(_entity::text, '')
  WHERE _user IS NOT NULL AND _user IS DISTINCT FROM auth.uid();
$$;
REVOKE ALL ON FUNCTION public.crm_notify_user(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_notify_sales_leadership(_title text, _message text, _lead uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c uuid; s int := public.approval_first_step('sales_deal_approval');
BEGIN
  IF s IS NULL THEN RETURN; END IF;
  FOR c IN SELECT public.workflow_step_approver_ids('sales_deal_approval', s) LOOP
    PERFORM public.crm_notify_user(public.get_user_id_by_candidate(c), 'crm_lead', _title, _message,
      '/admin/sales/prospects/' || _lead, _lead);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.crm_notify_sales_leadership(text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_assert_lead(_lead uuid, _edit boolean DEFAULT true)
RETURNS public.crm_leads LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads;
BEGIN
  IF NOT public.current_user_can_crm() THEN RAISE EXCEPTION 'You do not have Sales access' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id = _lead;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found'; END IF;
  IF NOT (public.crm_view_all() OR l.owner_id = public.current_user_candidate_id() OR l.created_by = auth.uid()) THEN
    RAISE EXCEPTION 'This lead belongs to another rep' USING ERRCODE = '42501';
  END IF;
  IF _edit AND public.current_user_action_allowed('sales_marketing', 'prospects', 'edit') IS FALSE
     AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You can view leads but not change them' USING ERRCODE = '42501';
  END IF;
  RETURN l;
END $$;
REVOKE ALL ON FUNCTION public.crm_assert_lead(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Stage moves on the timeline carry the person (candidate) too.
CREATE OR REPLACE FUNCTION public.crm_leads_after_stage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _from text; _to text;
BEGIN
  IF tg_op = 'INSERT' OR new.stage_key IS DISTINCT FROM old.stage_key THEN
    SELECT label INTO _to FROM public.crm_stages WHERE key = new.stage_key;
    IF tg_op = 'UPDATE' THEN SELECT label INTO _from FROM public.crm_stages WHERE key = old.stage_key; END IF;
    INSERT INTO public.crm_activities (lead_id, activity_type, subject, details, created_by, actor_id)
    VALUES (new.id, 'stage_change',
      CASE WHEN tg_op = 'INSERT' THEN 'Created in ' || coalesce(_to, new.stage_key)
           ELSE coalesce(_from, old.stage_key) || ' → ' || coalesce(_to, new.stage_key) END,
      CASE WHEN coalesce(new.lost_reason, '') <> '' AND new.stage_key = 'lost' THEN 'Reason: ' || new.lost_reason ELSE '' END,
      auth.uid(), public.current_user_candidate_id());
  END IF;
  RETURN new;
END $$;
ALTER FUNCTION public.crm_leads_before_write() SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.crm_me()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'candidate_id', c.id, 'full_name', c.full_name,
    'can_crm', public.current_user_can_crm(),
    'view_all', public.current_user_can_crm() AND public.crm_view_all(),
    'can_delete', public.current_user_can_crm() AND public.crm_can_delete_leads(),
    'can_edit', public.current_user_can_crm() AND (public.crm_view_all() OR public.current_user_action_allowed('sales_marketing', 'prospects', 'edit') IS NOT FALSE))
  FROM (SELECT public.current_user_candidate_id() id) me LEFT JOIN public.candidates c ON c.id = me.id;
$$;

-- Working back-office staff who can own a lead (non-billable staff or anyone with a staff role).
CREATE OR REPLACE FUNCTION public.crm_owner_options()
RETURNS TABLE(id uuid, full_name text, employee_code text, designation text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id, c.full_name, c.employee_code, d.name
  FROM public.candidates c LEFT JOIN public.designations d ON d.id = c.designation_id
  WHERE public.current_user_can_crm()
    AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true) AND NOT coalesce(c.is_disabled, false)
    AND (c.non_billable OR coalesce(c.role_key, '') NOT IN ('', 'guard'))
  ORDER BY c.full_name;
$$;

CREATE OR REPLACE FUNCTION public.crm_org_options()
RETURNS TABLE(id uuid, code text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT cu.id, cu.code, cu.name FROM public.customers cu WHERE public.current_user_can_crm() ORDER BY cu.name;
$$;

CREATE OR REPLACE FUNCTION public.crm_unit_options(_customer uuid)
RETURNS TABLE(id uuid, code text, name text, status text, has_active_contract boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT u.id, u.code, u.name, u.status::text,
    EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.unit_id = u.id AND cc.record_type = 'client' AND cc.status = 'active')
  FROM public.units u WHERE public.current_user_can_crm() AND u.customer_id = _customer ORDER BY u.name;
$$;

CREATE OR REPLACE FUNCTION public.crm_insert_requirements(_lead uuid, _rows jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb; n int := 0; d public.designations;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(_rows, '[]'::jsonb)) LOOP
    d := NULL;
    IF nullif(r->>'designation_id', '') IS NOT NULL THEN
      SELECT * INTO d FROM public.designations WHERE id = (r->>'designation_id')::uuid;
    END IF;
    IF d.id IS NULL AND trim(coalesce(r->>'designation_label', '')) = '' THEN CONTINUE; END IF;
    IF coalesce((r->>'quantity')::int, 0) < 1 THEN RAISE EXCEPTION 'Headcount must be at least 1'; END IF;
    INSERT INTO public.crm_lead_requirements(lead_id, designation_id, designation_label, quantity, shift_hours, site_name, notes)
    VALUES (_lead, d.id, coalesce(d.name, trim(r->>'designation_label')), (r->>'quantity')::int,
      coalesce(nullif(r->>'shift_hours', '')::int, 8), trim(coalesce(r->>'site_name', '')), trim(coalesce(r->>'notes', '')));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.crm_insert_requirements(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_create_lead(_lead jsonb, _requirements jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads; owner uuid := nullif(_lead->>'owner_id', '')::uuid; me uuid := public.current_user_candidate_id();
        who text; n int;
BEGIN
  IF NOT public.current_user_can_crm() OR (public.current_user_action_allowed('sales_marketing', 'prospects', 'edit') IS FALSE AND NOT public.is_admin_user()) THEN
    RAISE EXCEPTION 'You do not have permission to add leads' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_lead->>'company_name', ''))) < 2 THEN RAISE EXCEPTION 'Write the client''s name'; END IF;
  IF owner IS NOT NULL AND owner IS DISTINCT FROM me AND NOT public.crm_view_all() THEN
    RAISE EXCEPTION 'Only sales leadership can give a lead to another rep';
  END IF;
  INSERT INTO public.crm_leads(company_name, contact_name, contact_title, contact_phone, contact_email, source, industry,
    service_type, address, city, state, pincode, gstin, notes, estimated_monthly_value, expected_close_date,
    next_follow_up_at, owner_id, created_by, created_by_candidate)
  VALUES (trim(_lead->>'company_name'), trim(coalesce(_lead->>'contact_name', '')), trim(coalesce(_lead->>'contact_title', '')),
    trim(coalesce(_lead->>'contact_phone', '')), trim(coalesce(_lead->>'contact_email', '')), coalesce(_lead->>'source', ''),
    trim(coalesce(_lead->>'industry', '')), trim(coalesce(_lead->>'service_type', '')), trim(coalesce(_lead->>'address', '')),
    trim(coalesce(_lead->>'city', '')), trim(coalesce(_lead->>'state', '')), trim(coalesce(_lead->>'pincode', '')),
    upper(trim(coalesce(_lead->>'gstin', ''))), trim(coalesce(_lead->>'notes', '')),
    coalesce(nullif(_lead->>'estimated_monthly_value', '')::numeric, 0), nullif(_lead->>'expected_close_date', '')::date,
    nullif(_lead->>'next_follow_up_at', '')::timestamptz, coalesce(owner, me), auth.uid(), me)
  RETURNING * INTO l;
  n := public.crm_insert_requirements(l.id, _requirements);
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public.crm_notify_sales_leadership('New lead · ' || l.company_name,
    coalesce(who, 'A rep') || ' added ' || l.company_name || coalesce(' (' || nullif(l.city, '') || ')', '')
      || CASE WHEN n > 0 THEN ' with ' || n || ' requirement line' || CASE WHEN n = 1 THEN '' ELSE 's' END ELSE '' END || '.', l.id);
  RETURN l.id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_update_lead(_lead uuid, _patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); owner uuid;
BEGIN
  IF _patch ? 'company_name' AND length(trim(coalesce(_patch->>'company_name', ''))) < 2 THEN RAISE EXCEPTION 'Write the client''s name'; END IF;
  IF _patch ? 'owner_id' THEN
    owner := nullif(_patch->>'owner_id', '')::uuid;
    IF owner IS DISTINCT FROM l.owner_id AND NOT public.crm_view_all() THEN
      RAISE EXCEPTION 'Only sales leadership can give a lead to another rep';
    END IF;
    IF owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = owner) THEN RAISE EXCEPTION 'Choose who owns this lead'; END IF;
  END IF;
  UPDATE public.crm_leads SET
    company_name = coalesce(trim(_patch->>'company_name'), company_name),
    contact_name = coalesce(trim(_patch->>'contact_name'), contact_name),
    contact_title = coalesce(trim(_patch->>'contact_title'), contact_title),
    contact_phone = coalesce(trim(_patch->>'contact_phone'), contact_phone),
    contact_email = coalesce(trim(_patch->>'contact_email'), contact_email),
    source = coalesce(_patch->>'source', source),
    industry = coalesce(trim(_patch->>'industry'), industry),
    service_type = coalesce(trim(_patch->>'service_type'), service_type),
    address = coalesce(trim(_patch->>'address'), address),
    city = coalesce(trim(_patch->>'city'), city),
    state = coalesce(trim(_patch->>'state'), state),
    pincode = coalesce(trim(_patch->>'pincode'), pincode),
    gstin = coalesce(upper(trim(_patch->>'gstin')), gstin),
    notes = coalesce(_patch->>'notes', notes),
    estimated_monthly_value = CASE WHEN _patch ? 'estimated_monthly_value' THEN coalesce(nullif(_patch->>'estimated_monthly_value', '')::numeric, 0) ELSE estimated_monthly_value END,
    expected_close_date = CASE WHEN _patch ? 'expected_close_date' THEN nullif(_patch->>'expected_close_date', '')::date ELSE expected_close_date END,
    owner_id = CASE WHEN _patch ? 'owner_id' THEN owner ELSE owner_id END
  WHERE id = _lead;
  IF _patch ? 'owner_id' AND owner IS DISTINCT FROM l.owner_id THEN
    PERFORM public.crm_notify_user(public.get_user_id_by_candidate(owner), 'crm_lead', 'Lead given to you · ' || l.company_name,
      'You now own ' || l.company_name || ' (' || l.lead_code || ').', '/admin/sales/prospects/' || _lead, _lead);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.crm_save_requirements(_lead uuid, _rows jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead);
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN
    RAISE EXCEPTION 'This deal is closed';
  END IF;
  DELETE FROM public.crm_lead_requirements WHERE lead_id = _lead;
  RETURN public.crm_insert_requirements(_lead, _rows);
END $$;

-- Stage only moves forward from an outcome (Lost excepted); manual moves use crm_set_stage.
CREATE OR REPLACE FUNCTION public.crm_outcome_stage(_outcome text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _outcome
    WHEN 'interested' THEN 'contacted'
    WHEN 'call_back' THEN 'contacted'
    WHEN 'meeting_fixed' THEN 'meeting_scheduled'
    WHEN 'wants_proposal' THEN 'meeting_scheduled'
    WHEN 'negotiating' THEN 'negotiation'
    WHEN 'not_interested' THEN 'lost'
    ELSE NULL END;
$$;

CREATE OR REPLACE FUNCTION public.crm_log_activity(_lead uuid, _kind text, _outcome text, _note text, _next_follow_up timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); id_ uuid; cur public.crm_stages; tgt public.crm_stages;
        label_ text; me uuid := public.current_user_candidate_id();
BEGIN
  IF _kind NOT IN ('call', 'meeting', 'site_visit', 'email', 'whatsapp', 'note') THEN RAISE EXCEPTION 'Choose what you did'; END IF;
  IF _kind <> 'note' AND coalesce(_outcome, '') NOT IN ('no_answer', 'call_back', 'interested', 'meeting_fixed', 'wants_proposal', 'negotiating', 'not_interested', 'other') THEN
    RAISE EXCEPTION 'Choose how it went';
  END IF;
  IF _kind = 'note' AND trim(coalesce(_note, '')) = '' THEN RAISE EXCEPTION 'Write the note'; END IF;
  IF _outcome IN ('call_back', 'meeting_fixed') AND _next_follow_up IS NULL THEN RAISE EXCEPTION 'Pick the date for the next call or meeting'; END IF;
  IF _outcome = 'not_interested' AND trim(coalesce(_note, '')) = '' THEN RAISE EXCEPTION 'Say why the client is not interested'; END IF;
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  IF cur.is_won THEN RAISE EXCEPTION 'This deal is already won'; END IF;
  label_ := CASE coalesce(_outcome, '')
    WHEN 'no_answer' THEN 'No answer' WHEN 'call_back' THEN 'Call back later' WHEN 'interested' THEN 'Interested'
    WHEN 'meeting_fixed' THEN 'Meeting / visit fixed' WHEN 'wants_proposal' THEN 'Wants a proposal'
    WHEN 'negotiating' THEN 'Discussing price' WHEN 'not_interested' THEN 'Not interested' WHEN 'other' THEN 'Other'
    ELSE 'Note' END;
  INSERT INTO public.crm_activities(lead_id, activity_type, outcome, subject, details, scheduled_at, next_follow_up_at,
    completed, created_by, actor_id, created_by_name)
  VALUES (_lead, _kind, coalesce(_outcome, ''), label_, trim(coalesce(_note, '')), NULL, _next_follow_up, true, auth.uid(), me,
    coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''))
  RETURNING id INTO id_;
  UPDATE public.crm_leads SET last_activity_at = now(),
    next_follow_up_at = CASE WHEN _next_follow_up IS NOT NULL THEN _next_follow_up
                             WHEN _outcome = 'not_interested' THEN NULL ELSE next_follow_up_at END
  WHERE id = _lead;
  SELECT * INTO tgt FROM public.crm_stages WHERE key = public.crm_outcome_stage(_outcome);
  IF tgt.key IS NOT NULL AND tgt.key <> l.stage_key AND (tgt.is_lost OR cur.is_lost OR tgt.sort_order > cur.sort_order) THEN
    IF tgt.is_lost THEN
      UPDATE public.crm_leads SET stage_key = tgt.key, lost_reason = 'Not interested: ' || trim(_note), next_follow_up_at = NULL WHERE id = _lead;
    ELSE
      UPDATE public.crm_leads SET stage_key = tgt.key, lost_reason = '' WHERE id = _lead;
    END IF;
  END IF;
  RETURN id_;
END $$;

CREATE OR REPLACE FUNCTION public.crm_set_stage(_lead uuid, _stage text, _reason text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); tgt public.crm_stages; cur public.crm_stages;
BEGIN
  SELECT * INTO tgt FROM public.crm_stages WHERE key = _stage AND is_active;
  IF tgt.key IS NULL THEN RAISE EXCEPTION 'Unknown stage'; END IF;
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  IF cur.is_won THEN RAISE EXCEPTION 'This deal is already won'; END IF;
  IF tgt.is_won THEN RAISE EXCEPTION 'A deal becomes Won only when leadership approves it — press "Send to leadership"'; END IF;
  IF tgt.is_lost AND trim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Say why the deal was lost'; END IF;
  IF l.approval_request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.id = l.approval_request_id AND r.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer or withdraw it first';
  END IF;
  UPDATE public.crm_leads SET stage_key = tgt.key,
    lost_reason = CASE WHEN tgt.is_lost THEN trim(_reason) ELSE '' END,
    next_follow_up_at = CASE WHEN tgt.is_lost THEN NULL ELSE next_follow_up_at END,
    last_activity_at = now()
  WHERE id = _lead;
END $$;

-- Proposal (quote) versions. A draft is edited in place; a sent / answered version is copied
-- into the next version so what the client saw is never changed.
CREATE OR REPLACE FUNCTION public.crm_save_proposal(_lead uuid, _quote uuid, _lines jsonb, _valid_until date DEFAULT NULL, _notes text DEFAULT '')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads := public.crm_assert_lead(_lead); q public.crm_quotes; r jsonb; i int := 0; total numeric := 0;
        d public.designations; ver int; qn text;
BEGIN
  IF public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS FALSE AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'You do not have permission to make proposals' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = l.stage_key AND (s.is_won OR s.is_lost)) THEN RAISE EXCEPTION 'This deal is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.id = l.approval_request_id AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal — wait for their answer first';
  END IF;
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
  END IF;
  DELETE FROM public.crm_quote_lines WHERE quote_id = q.id;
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
  RETURN q.id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_mark_proposal_sent(_quote uuid, _sent_to text DEFAULT '', _via text DEFAULT 'email')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q public.crm_quotes; l public.crm_leads; cur public.crm_stages; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer — make a new version to send again'; END IF;
  UPDATE public.crm_quotes SET status = 'sent', sent_at = now(), sent_to = coalesce(_sent_to, ''), sent_via = coalesce(_via, ''), updated_at = now() WHERE id = q.id;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (q.lead_id, 'proposal', 'Proposal v' || q.version || ' sent', 'To ' || coalesce(nullif(_sent_to, ''), 'the client') || ' by ' || coalesce(nullif(_via, ''), 'email'),
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  UPDATE public.crm_leads SET last_activity_at = now(),
    stage_key = CASE WHEN cur.sort_order < 40 AND NOT cur.is_lost THEN 'quote_sent' ELSE stage_key END
  WHERE id = q.lead_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_client_response(_quote uuid, _response text, _note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q public.crm_quotes; l public.crm_leads; cur public.crm_stages; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF q.status <> 'sent' THEN RAISE EXCEPTION 'Send this proposal to the client first'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_quotes x WHERE x.lead_id = q.lead_id AND x.version > q.version AND x.status <> 'rejected') THEN
    RAISE EXCEPTION 'A newer version exists — record the answer on the newest one';
  END IF;
  IF _response = 'accepted' THEN
    UPDATE public.crm_quotes SET status = 'signed', signed_at = now(), client_response_at = now(), client_response_note = coalesce(_note, ''), updated_at = now() WHERE id = q.id;
  ELSIF _response = 'changes' THEN
    IF trim(coalesce(_note, '')) = '' THEN RAISE EXCEPTION 'Write what the client wants changed'; END IF;
    UPDATE public.crm_quotes SET status = 'changes', client_response_at = now(), client_response_note = trim(_note), updated_at = now() WHERE id = q.id;
  ELSE RAISE EXCEPTION 'Unknown answer';
  END IF;
  INSERT INTO public.crm_activities(lead_id, activity_type, outcome, subject, details, created_by, actor_id, created_by_name)
  VALUES (q.lead_id, 'proposal', _response, CASE WHEN _response = 'accepted' THEN 'Client accepted proposal v' ELSE 'Client asked for changes to proposal v' END || q.version,
    coalesce(_note, ''), auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  UPDATE public.crm_leads SET last_activity_at = now(),
    stage_key = CASE WHEN cur.sort_order < 50 AND NOT cur.is_lost THEN 'negotiation' ELSE stage_key END
  WHERE id = q.lead_id;
END $$;

-- Leadership alert → the lead's owner; once per lead every 30 minutes.
CREATE OR REPLACE FUNCTION public.crm_alert_rep(_lead uuid, _kind text, _message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE l public.crm_leads; id_ uuid; me uuid := public.current_user_candidate_id(); last timestamptz; who text;
BEGIN
  IF NOT (public.current_user_can_crm() AND public.crm_view_all()) THEN RAISE EXCEPTION 'Only sales leadership can send alerts' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id = _lead;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found'; END IF;
  IF l.owner_id IS NULL THEN RAISE EXCEPTION 'This lead has no owner — give it to a rep first'; END IF;
  IF l.owner_id = me THEN RAISE EXCEPTION 'This lead is yours'; END IF;
  SELECT max(created_at) INTO last FROM public.crm_alerts WHERE lead_id = _lead;
  IF last > now() - interval '30 minutes' THEN
    RAISE EXCEPTION 'Already alerted at % — try again in a while', to_char(last AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM');
  END IF;
  INSERT INTO public.crm_alerts(lead_id, kind, message, sent_by, sent_to)
  VALUES (_lead, coalesce(nullif(_kind, ''), 'other'), coalesce(_message, ''), me, l.owner_id) RETURNING id INTO id_;
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public.crm_notify_user(public.get_user_id_by_candidate(l.owner_id), 'crm_alert',
    'Alert · ' || l.company_name, coalesce(who, 'Leadership') || ': ' || coalesce(nullif(_message, ''), 'Please update this lead.') || ' Open it and press Acknowledge.',
    '/admin/sales/prospects/' || _lead, _lead);
  RETURN id_;
END $$;

CREATE OR REPLACE FUNCTION public.crm_ack_alert(_alert uuid, _note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE a public.crm_alerts; me uuid := public.current_user_candidate_id(); l public.crm_leads; who text;
BEGIN
  SELECT * INTO a FROM public.crm_alerts WHERE id = _alert FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Alert not found'; END IF;
  IF a.sent_to IS DISTINCT FROM me THEN RAISE EXCEPTION 'This alert was sent to someone else' USING ERRCODE = '42501'; END IF;
  IF a.acknowledged_at IS NOT NULL THEN RETURN; END IF;
  UPDATE public.crm_alerts SET acknowledged_at = now(), ack_note = coalesce(_note, '') WHERE id = a.id;
  SELECT * INTO l FROM public.crm_leads WHERE id = a.lead_id;
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public.crm_notify_user(public.get_user_id_by_candidate(a.sent_by), 'crm_alert',
    'Acknowledged · ' || l.company_name, coalesce(who, 'The rep') || ' acknowledged your alert' || coalesce(': ' || nullif(_note, ''), '.'),
    '/admin/sales/prospects/' || a.lead_id, a.lead_id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['crm_me()', 'crm_owner_options()', 'crm_org_options()', 'crm_unit_options(uuid)',
    'crm_create_lead(jsonb,jsonb)', 'crm_update_lead(uuid,jsonb)', 'crm_save_requirements(uuid,jsonb)',
    'crm_log_activity(uuid,text,text,text,timestamptz)', 'crm_set_stage(uuid,text,text)',
    'crm_save_proposal(uuid,uuid,jsonb,date,text)', 'crm_mark_proposal_sent(uuid,text,text)',
    'crm_client_response(uuid,text,text)', 'crm_alert_rep(uuid,text,text)', 'crm_ack_alert(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
