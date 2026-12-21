-- Rate revision → "Send to client" wizard (owner 21-Dec):
--   leadership allows → the requester is told and the link opens the rates pop-up (…?revise=1)
--   → draft revised rates → Send to client: 1 editable email, 2 attachments (current vs revised vs difference
--   comparison PDF, generated from the drafts; plus any number of government / statutory notification files),
--   3 client email(s) + internal people to inform (leadership + invoice team ticked by default, anyone else added)
--   → client answers (accepted / changes) → leadership approves → rates start on the chosen date (unchanged).
-- Files live in the private contract-copies bucket under rate-revision-files/<revision id>/….
BEGIN;

ALTER TABLE public.crm_rate_revisions
  ADD COLUMN IF NOT EXISTS email_subject text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS email_body text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS client_emails text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS cc_emails text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS comparison_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS notice_files jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{path, name, size}]
  ADD COLUMN IF NOT EXISTS notify_ids uuid[] NOT NULL DEFAULT '{}',           -- candidates told inside Radiant
  ADD COLUMN IF NOT EXISTS email_delivery text NOT NULL DEFAULT '',           -- 'radiant' (sent by the app) | 'own_mail'
  ADD COLUMN IF NOT EXISTS email_message_id text NOT NULL DEFAULT '';

-- People who can be told about a revised rate: office staff (not guards / field officers / drivers).
-- default_pick = leadership + the invoice team (Accounts, Finance) — the wizard ticks them, the rep may untick.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_people()
RETURNS TABLE(candidate_id uuid, full_name text, department text, role_key text, default_pick boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id, c.full_name, coalesce(d.name, ''), coalesce(c.role_key, ''),
         (c.role_key IN ('leadership') OR d.name IN ('Leadership', 'Accounts', 'Finance') OR c.role_key IN ('finance', 'accounts'))
    FROM public.candidates c
    LEFT JOIN public.departments d ON d.id = c.department_id
   WHERE (public.current_user_sales_sees_clients() OR public.current_user_module_access('contracts', 'view'))
     AND c.status = 'active' AND c.is_enabled
     AND coalesce(c.role_key, '') NOT IN ('', 'guard', 'field_officer', 'driver')
     AND public.get_user_id_by_candidate(c.id) IS NOT NULL
   ORDER BY 5 DESC, 3, 2;
$$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_people() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_rate_revision_people() TO authenticated;

-- The wizard's send: records the email, attachments and recipients, marks it sent and tells the chosen people.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_send(
  _id uuid, _effective_from date, _subject text, _body text, _to text[], _cc text[],
  _comparison text, _files jsonb, _notify uuid[], _delivery text, _message_id text DEFAULT ''
) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['drafting','sent','changes']);
  c public.client_contracts; un public.units; e text; to_clean text[] := '{}'; cc_clean text[] := '{}';
  f jsonb; files jsonb := '[]'::jsonb; who uuid; uid uuid; told int := 0; me text; link text; prefix text := 'rate-revision-files/' || _id::text || '/';
BEGIN
  IF _effective_from IS NULL THEN RAISE EXCEPTION 'Choose the date the revised rates start'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contract_rate_revisions WHERE contract_id = rr.contract_id AND status = 'new_rate') THEN
    RAISE EXCEPTION 'Draft at least one revised rate first';
  END IF;
  IF length(trim(coalesce(_subject, ''))) < 3 OR length(trim(coalesce(_body, ''))) < 10 THEN
    RAISE EXCEPTION 'Write the email subject and message';
  END IF;
  FOREACH e IN ARRAY coalesce(_to, '{}') LOOP
    e := lower(trim(e));
    IF e = '' THEN CONTINUE; END IF;
    IF e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Not an email address: %', e; END IF;
    IF NOT e = ANY (to_clean) THEN to_clean := to_clean || e; END IF;
  END LOOP;
  IF cardinality(to_clean) = 0 THEN RAISE EXCEPTION 'Type the client''s email address'; END IF;
  FOREACH e IN ARRAY coalesce(_cc, '{}') LOOP
    e := lower(trim(e));
    IF e = '' THEN CONTINUE; END IF;
    IF e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Not an email address: %', e; END IF;
    IF NOT e = ANY (cc_clean) AND NOT e = ANY (to_clean) THEN cc_clean := cc_clean || e; END IF;
  END LOOP;
  IF coalesce(_comparison, '') NOT LIKE prefix || '%' THEN RAISE EXCEPTION 'The rate comparison attachment is missing'; END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(_files, '[]'::jsonb)) LOOP
    IF coalesce(f ->> 'path', '') NOT LIKE prefix || '%' THEN RAISE EXCEPTION 'Attachment not uploaded for this revision'; END IF;
    files := files || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', coalesce(f ->> 'name', 'Document'),
                                                           'size', coalesce((f ->> 'size')::bigint, 0)));
  END LOOP;

  UPDATE public.crm_rate_revisions SET status = 'sent', effective_from = _effective_from, round = round + 1,
    sent_via = 'email', sent_to = array_to_string(to_clean, ', '), sent_at = now(), client_note = '',
    email_subject = trim(_subject), email_body = _body, client_emails = to_clean, cc_emails = cc_clean,
    comparison_path = _comparison, notice_files = files, notify_ids = coalesce(_notify, '{}'),
    email_delivery = CASE WHEN _delivery = 'radiant' THEN 'radiant' ELSE 'own_mail' END,
    email_message_id = coalesce(_message_id, '')
  WHERE id = _id;

  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  SELECT full_name INTO me FROM public.candidates WHERE id = public.current_user_candidate_id();
  link := '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id;
  FOREACH who IN ARRAY coalesce(_notify, '{}') LOOP
    uid := public.get_user_id_by_candidate(who);
    IF uid IS NULL OR uid IS NOT DISTINCT FROM auth.uid() THEN CONTINUE; END IF;
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    VALUES (uid, auth.uid(), 'revised_rates:sent',
      'Revised rates sent to ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
      'From ' || to_char(_effective_from, 'DD Mon YYYY') || ' · sent by ' || coalesce(me, 'the team') || ' to ' || array_to_string(to_clean, ', ')
        || CASE WHEN jsonb_array_length(files) > 0 THEN ' · ' || jsonb_array_length(files) || ' notification document(s) attached' ELSE '' END
        || ' · reason: ' || rr.reason,
      link, 'crm_rate_revision', _id::text);
    told := told + 1;
  END LOOP;

  PERFORM public._crm_rr_log(_id, 'Revised rates emailed to the client (round ' || (rr.round + 1) || ')',
    'From ' || to_char(_effective_from, 'DD Mon YYYY') || ' · to ' || array_to_string(to_clean, ', ')
    || CASE WHEN cardinality(cc_clean) > 0 THEN ' · cc ' || array_to_string(cc_clean, ', ') ELSE '' END
    || ' · ' || (1 + jsonb_array_length(files)) || ' attachment(s)'
    || CASE WHEN _delivery = 'radiant' THEN ' · sent from Radiant' ELSE ' · sent from own email' END
    || CASE WHEN told > 0 THEN ' · ' || told || ' colleague(s) informed' ELSE '' END);
  RETURN told;
END $$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_send(uuid, date, text, text, text[], text[], text, jsonb, uuid[], text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_rate_revision_send(uuid, date, text, text, text[], text[], text, jsonb, uuid[], text, text) TO authenticated;

-- After the client asked for changes and the drafts were changed as agreed, the rep may go straight to leadership.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_submit(_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['accepted','changes']);
  c public.client_contracts; un public.units; rid uuid; lines jsonb; v record; info jsonb;
BEGIN
  IF rr.effective_from IS NULL OR rr.round = 0 THEN RAISE EXCEPTION 'Send the revised rates to the client first'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  FOR v IN SELECT id, resource_id FROM public.contract_rate_revisions WHERE contract_id = rr.contract_id AND status = 'new_rate' LOOP
    info := public.rate_change_closed_info(v.resource_id, rr.effective_from, coalesce(c.end_date, date '2099-12-31'));
    IF (info ->> 'closed')::boolean THEN
      RAISE EXCEPTION 'The start date falls in a month already invoiced or paid (%). Choose a later date and send it to the client again.', info ->> 'reason';
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object('revision_id', n.id, 'role', coalesce(d.name, ''), 'shift_hours', n.shift_hours,
           'quantity', res.quantity) ORDER BY d.name), '[]'::jsonb)
    INTO lines
    FROM public.contract_rate_revisions n JOIN public.contract_resources res ON res.id = n.resource_id
    LEFT JOIN public.designations d ON d.id = res.designation_id
   WHERE n.contract_id = rr.contract_id AND n.status = 'new_rate';
  IF jsonb_array_length(lines) = 0 THEN RAISE EXCEPTION 'No revised rate to approve'; END IF;
  rid := public.approval_create('contract_rate_revision_approval', 'crm_rate_revision', rr.id,
    'Revised rates · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, '') || ' · from ' || to_char(rr.effective_from, 'DD Mon YYYY'),
    jsonb_build_object('contract_id', c.id, 'contract_code', c.contract_code, 'unit_code', un.code, 'unit_name', un.name,
                       'effective_from', rr.effective_from, 'effective_to', coalesce(c.end_date, date '2099-12-31'),
                       'client_answer', CASE WHEN rr.status = 'changes' THEN 'Changes made as the client asked: ' || rr.client_note ELSE rr.client_note END,
                       'sent_to', rr.sent_to, 'comparison_path', rr.comparison_path, 'notice_files', rr.notice_files, 'roles', lines),
    rr.reason);
  UPDATE public.crm_rate_revisions SET status = 'submitted', approval_request_id = rid WHERE id = _id;
  PERFORM public._crm_rr_log(_id, CASE WHEN rr.status = 'changes' THEN 'Changed as the client asked — sent to leadership for approval'
                                       ELSE 'Sent to leadership for approval' END, '');
  RETURN rid;
END $function$;

-- Leadership allowed the revision: tell the requester with a link that opens the rates pop-up directly.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_apply(_req approval_requests)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE rr public.crm_rate_revisions; c public.client_contracts; un public.units; v record; till date; uid uuid;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _req.entity_id FOR UPDATE;
  IF rr.id IS NULL THEN RETURN; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
  IF _req.workflow_key = 'contract_rate_revision_access' THEN
    IF rr.status = 'asked' THEN
      UPDATE public.crm_rate_revisions SET status = 'drafting' WHERE id = rr.id;
      PERFORM public._crm_rr_log(rr.id, 'Leadership allowed the revision — draft the revised rates', '');
      SELECT * INTO un FROM public.units WHERE id = c.unit_id;
      uid := public.get_user_id_by_candidate(rr.created_by);
      IF uid IS NOT NULL AND uid IS DISTINCT FROM auth.uid() THEN
        INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
        VALUES (uid, auth.uid(), 'revised_rates:allowed',
          'Rate revision allowed · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
          'Open it to enter the revised rates for each role, then send them to the client.',
          '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id || '&revise=1', 'crm_rate_revision', rr.id::text);
      END IF;
    END IF;
    RETURN;
  END IF;
  IF rr.status <> 'submitted' THEN RAISE EXCEPTION 'This revision is not waiting for approval'; END IF;
  till := coalesce(c.end_date, date '2099-12-31');
  PERFORM set_config('app.rate_change_request', 'on', true);
  FOR v IN SELECT id, resource_id FROM public.contract_rate_revisions WHERE contract_id = rr.contract_id AND status = 'new_rate' LOOP
    IF ((public.rate_change_closed_info(v.resource_id, rr.effective_from, till)) ->> 'closed')::boolean THEN
      RAISE EXCEPTION 'The start date now falls in a month already invoiced or paid — send it back so the rep picks a later date';
    END IF;
    PERFORM public.approve_contract_rate_revision(v.id, rr.effective_from, till);
  END LOOP;
  PERFORM set_config('app.rate_change_request', 'off', true);
  UPDATE public.crm_rate_revisions SET status = 'approved' WHERE id = rr.id;
  PERFORM public._crm_rr_log(rr.id, 'Leadership approved — revised rates start ' || to_char(rr.effective_from, 'DD Mon YYYY'), '');
END $function$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_apply(public.approval_requests) FROM public, anon, authenticated;

-- Files: the person running the revision uploads while it is with them; revision readers and approvers read.
CREATE OR REPLACE FUNCTION public.current_user_can_upload_rate_revision_file(_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.crm_rate_revisions r
    WHERE r.id::text = split_part(_name, '/', 2) AND r.status IN ('drafting','sent','changes')
      AND (r.created_by = public.current_user_candidate_id() OR public.is_admin_user()));
$$;
REVOKE ALL ON FUNCTION public.current_user_can_upload_rate_revision_file(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_upload_rate_revision_file(text) TO authenticated;

DROP POLICY IF EXISTS "rate revision files write" ON storage.objects;
CREATE POLICY "rate revision files write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'contract-copies' AND name LIKE 'rate-revision-files/%'
              AND (SELECT public.current_user_can_upload_rate_revision_file(name)));
DROP POLICY IF EXISTS "rate revision files read" ON storage.objects;
CREATE POLICY "rate revision files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'rate-revision-files/%'
         AND ((SELECT public.current_user_sales_sees_clients()) OR (SELECT public.current_user_module_access('contracts','view'))
              OR (SELECT public.current_user_in_workflow('contract_rate_revision_approval')) OR (SELECT public.current_user_sees_all_approvals())));
DROP POLICY IF EXISTS "rate revision files delete" ON storage.objects;
CREATE POLICY "rate revision files delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'rate-revision-files/%'
         AND (SELECT public.current_user_can_upload_rate_revision_file(name)));

COMMIT;
