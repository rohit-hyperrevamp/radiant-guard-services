-- Sales Clients → Rate revision journey (owner 15-Dec):
--   1 rep asks leadership to start a revision (workflow contract_rate_revision_access)
--   2 approved → rep drafts revised rates (contract_rate_revisions status new_rate) for that contract
--   3 rep sends the revised rates to the client (email / WhatsApp / in person) and records the answer
--     (accepted, or changes asked → edit drafts and send again)
--   4 accepted → rep submits (workflow contract_rate_revision_approval) → leadership approves →
--     every drafted rate of that contract starts on the agreed date (approve_contract_rate_revision).
-- Rates are never invented here: the drafts are what the rep built; closed months are refused (use the
-- backdated route on the contract page for those).

INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path, is_active) VALUES
 ('contract_rate_revision_access', 'Start a rate revision',
  'A Sales team member asks to start revising a client''s rates. On approval they can draft the revised billing and salary for that contract, send it to the client and record the client''s answer.',
  'crm_rate_revision', '/admin/approvals', true),
 ('contract_rate_revision_approval', 'Approve a revised rate',
  'The client has accepted the revised rates. On approval the revised rates start on the agreed date.',
  'crm_rate_revision', '/admin/approvals', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
SELECT d.id, 1, 'leadership', 'Leadership approval',
  CASE d.key WHEN 'contract_rate_revision_access' THEN 'Check why the rates need revising.' ELSE 'Check the revised rates the client accepted.' END,
  'leadership', ARRAY['leadership'],
  CASE d.key WHEN 'contract_rate_revision_access' THEN 'Allow revision' ELSE 'Approve revised rates' END
FROM public.workflow_definitions d
WHERE d.key IN ('contract_rate_revision_access', 'contract_rate_revision_approval')
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

CREATE TABLE IF NOT EXISTS public.crm_rate_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.client_contracts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','drafting','sent','changes','accepted','submitted','approved','refused','cancelled')),
  reason text NOT NULL DEFAULT '',
  effective_from date,
  round int NOT NULL DEFAULT 0,               -- how many times it was sent to the client
  sent_via text NOT NULL DEFAULT '',
  sent_to text NOT NULL DEFAULT '',
  sent_at timestamptz,
  client_note text NOT NULL DEFAULT '',
  access_request_id uuid,
  approval_request_id uuid,
  history jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{at, by, what, note}]
  created_by uuid DEFAULT public.current_user_candidate_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_rate_revisions_contract ON public.crm_rate_revisions(contract_id, created_at DESC);
-- One open revision per contract.
CREATE UNIQUE INDEX IF NOT EXISTS crm_rate_revisions_one_open ON public.crm_rate_revisions(contract_id)
  WHERE status IN ('asked','drafting','sent','changes','accepted','submitted');
ALTER TABLE public.crm_rate_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_rate_revisions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.crm_rate_revisions FROM authenticated;
GRANT SELECT ON public.crm_rate_revisions TO authenticated;
DROP POLICY IF EXISTS "crm rate revisions read" ON public.crm_rate_revisions;
CREATE POLICY "crm rate revisions read" ON public.crm_rate_revisions FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sales_sees_clients()) OR (SELECT public.current_user_can_edit_contract_rates()));
DROP TRIGGER IF EXISTS zz_audit ON public.crm_rate_revisions;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.crm_rate_revisions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('sales_marketing');

CREATE OR REPLACE FUNCTION public._crm_rr_log(_id uuid, _what text, _note text DEFAULT '') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.crm_rate_revisions SET updated_at = now(), history = history || jsonb_build_array(jsonb_build_object(
    'at', now(), 'what', _what, 'note', coalesce(_note, ''),
    'by', coalesce((SELECT full_name FROM public.candidates WHERE id = public.current_user_candidate_id()), '')))
  WHERE id = _id;
$$;
REVOKE ALL ON FUNCTION public._crm_rr_log(uuid, text, text) FROM public, anon, authenticated;

-- The person who started it may draft while it is with them (drafting / sent / changes).
CREATE OR REPLACE FUNCTION public.current_user_has_rate_revision_grant(_contract uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _contract IS NOT NULL AND EXISTS (SELECT 1 FROM public.crm_rate_revisions r
    WHERE r.contract_id = _contract AND r.status IN ('drafting','sent','changes')
      AND r.created_by = public.current_user_candidate_id());
$$;
REVOKE ALL ON FUNCTION public.current_user_has_rate_revision_grant(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_has_rate_revision_grant(uuid) TO authenticated;

DROP POLICY IF EXISTS "crr insert drafts (edit access)" ON public.contract_rate_revisions;
CREATE POLICY "crr insert drafts (edit access)" ON public.contract_rate_revisions FOR INSERT TO authenticated
  WITH CHECK (status = 'new_rate' AND ((SELECT public.current_user_has_contract_edit_grant(contract_id))
                                    OR (SELECT public.current_user_has_rate_revision_grant(contract_id))));
DROP POLICY IF EXISTS "crr update drafts (edit access)" ON public.contract_rate_revisions;
CREATE POLICY "crr update drafts (edit access)" ON public.contract_rate_revisions FOR UPDATE TO authenticated
  USING (status = 'new_rate' AND ((SELECT public.current_user_has_contract_edit_grant(contract_id))
                               OR (SELECT public.current_user_has_rate_revision_grant(contract_id))))
  WITH CHECK (status IN ('new_rate', 'discarded') AND ((SELECT public.current_user_has_contract_edit_grant(contract_id))
                                                    OR (SELECT public.current_user_has_rate_revision_grant(contract_id))));

-- 1. Ask leadership.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_ask(_contract uuid, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.client_contracts; un public.units; rr public.crm_rate_revisions; rid uuid;
BEGIN
  IF NOT public.current_user_sales_sees_clients() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 5 THEN RAISE EXCEPTION 'Write why the rates need revising'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = _contract;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Contract not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_rate_revisions WHERE contract_id = _contract
             AND status IN ('asked','drafting','sent','changes','accepted','submitted')) THEN
    RAISE EXCEPTION 'A rate revision for this contract is already open';
  END IF;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  INSERT INTO public.crm_rate_revisions(contract_id, reason) VALUES (_contract, trim(_reason)) RETURNING * INTO rr;
  rid := public.approval_create('contract_rate_revision_access', 'crm_rate_revision', rr.id,
    'Start rate revision · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
    jsonb_build_object('contract_code', c.contract_code, 'unit_code', un.code, 'unit_name', un.name,
                       'start_date', c.start_date, 'end_date', c.end_date),
    trim(_reason));
  UPDATE public.crm_rate_revisions SET access_request_id = rid WHERE id = rr.id;
  PERFORM public._crm_rr_log(rr.id, 'Asked leadership to start a rate revision', _reason);
  RETURN rr.id;
END $$;

CREATE OR REPLACE FUNCTION public._crm_rr_mine(_id uuid, _states text[]) RETURNS public.crm_rate_revisions
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _id FOR UPDATE;
  IF rr.id IS NULL THEN RAISE EXCEPTION 'Rate revision not found'; END IF;
  IF rr.created_by IS DISTINCT FROM public.current_user_candidate_id() AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Only the person who started this revision can do this' USING ERRCODE = '42501';
  END IF;
  IF NOT (rr.status = ANY (_states)) THEN RAISE EXCEPTION 'Not possible now (revision is %)', rr.status; END IF;
  RETURN rr;
END $$;
REVOKE ALL ON FUNCTION public._crm_rr_mine(uuid, text[]) FROM public, anon, authenticated;

-- 3a. Sent to the client (needs at least one drafted rate and the date it should start).
CREATE OR REPLACE FUNCTION public.crm_rate_revision_sent(_id uuid, _effective_from date, _via text, _to text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['drafting','sent','changes']);
BEGIN
  IF _effective_from IS NULL THEN RAISE EXCEPTION 'Choose the date the revised rates start'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contract_rate_revisions WHERE contract_id = rr.contract_id AND status = 'new_rate') THEN
    RAISE EXCEPTION 'Draft at least one revised rate first';
  END IF;
  UPDATE public.crm_rate_revisions SET status = 'sent', effective_from = _effective_from, round = round + 1,
    sent_via = coalesce(_via, ''), sent_to = coalesce(_to, ''), sent_at = now(), client_note = '' WHERE id = _id;
  PERFORM public._crm_rr_log(_id, 'Revised rates sent to the client (round ' || (rr.round + 1) || ')',
    'From ' || to_char(_effective_from, 'DD Mon YYYY') || ' · ' ||
    CASE lower(coalesce(_via, '')) WHEN 'whatsapp' THEN 'WhatsApp' WHEN 'by hand' THEN 'in person' ELSE 'email' END ||
    CASE WHEN coalesce(_to, '') <> '' THEN ' · ' || _to ELSE '' END);
END $$;

-- 3b. The client's answer.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_client_answer(_id uuid, _accepted boolean, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['sent']);
BEGIN
  IF NOT _accepted AND length(trim(coalesce(_note, ''))) < 3 THEN RAISE EXCEPTION 'Write what the client wants changed'; END IF;
  UPDATE public.crm_rate_revisions SET status = CASE WHEN _accepted THEN 'accepted' ELSE 'changes' END,
    client_note = coalesce(_note, '') WHERE id = _id;
  PERFORM public._crm_rr_log(_id, CASE WHEN _accepted THEN 'Client accepted the revised rates' ELSE 'Client asked for changes' END, _note);
END $$;

-- 4. Submit to leadership (closed months refused: those go through the backdated route).
CREATE OR REPLACE FUNCTION public.crm_rate_revision_submit(_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['accepted']);
  c public.client_contracts; un public.units; rid uuid; lines jsonb; v record; info jsonb;
BEGIN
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
                       'client_answer', rr.client_note, 'roles', lines),
    rr.reason);
  UPDATE public.crm_rate_revisions SET status = 'submitted', approval_request_id = rid WHERE id = _id;
  PERFORM public._crm_rr_log(_id, 'Sent to leadership for approval', '');
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.crm_rate_revision_cancel(_id uuid, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['asked','drafting','sent','changes','accepted']);
BEGIN
  UPDATE public.approval_requests SET status = 'cancelled', updated_at = now()
   WHERE id = rr.access_request_id AND status = 'pending';
  -- Drafted rates are discarded (never deleted).
  UPDATE public.contract_rate_revisions SET status = 'discarded', updated_at = now()
   WHERE contract_id = rr.contract_id AND status = 'new_rate';
  UPDATE public.crm_rate_revisions SET status = 'cancelled' WHERE id = _id;
  PERFORM public._crm_rr_log(_id, 'Rate revision cancelled', _note);
END $$;

-- Workflow hooks.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_apply(_req public.approval_requests) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions; c public.client_contracts; v record; till date;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _req.entity_id FOR UPDATE;
  IF rr.id IS NULL THEN RETURN; END IF;
  IF _req.workflow_key = 'contract_rate_revision_access' THEN
    IF rr.status = 'asked' THEN
      UPDATE public.crm_rate_revisions SET status = 'drafting' WHERE id = rr.id;
      PERFORM public._crm_rr_log(rr.id, 'Leadership allowed the revision — draft the revised rates', '');
    END IF;
    RETURN;
  END IF;
  IF rr.status <> 'submitted' THEN RAISE EXCEPTION 'This revision is not waiting for approval'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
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
END $$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_apply(public.approval_requests) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_rate_revision_refused(_req public.approval_requests, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rr public.crm_rate_revisions;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _req.entity_id FOR UPDATE;
  IF rr.id IS NULL THEN RETURN; END IF;
  IF _req.workflow_key = 'contract_rate_revision_access' THEN
    UPDATE public.crm_rate_revisions SET status = 'refused' WHERE id = rr.id AND status = 'asked';
    PERFORM public._crm_rr_log(rr.id, 'Leadership did not allow the revision', _note);
  ELSE
    -- Sent back: the rep can change the drafts and go to the client again.
    UPDATE public.crm_rate_revisions SET status = 'changes', client_note = coalesce(_note, '') WHERE id = rr.id AND status = 'submitted';
    PERFORM public._crm_rr_log(rr.id, 'Leadership sent the revised rates back', _note);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_refused(public.approval_requests, text) FROM public, anon, authenticated;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.crm_rate_revision_ask(uuid, text) FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.crm_rate_revision_ask(uuid, text) TO authenticated;
  REVOKE ALL ON FUNCTION public.crm_rate_revision_sent(uuid, date, text, text) FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.crm_rate_revision_sent(uuid, date, text, text) TO authenticated;
  REVOKE ALL ON FUNCTION public.crm_rate_revision_client_answer(uuid, boolean, text) FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.crm_rate_revision_client_answer(uuid, boolean, text) TO authenticated;
  REVOKE ALL ON FUNCTION public.crm_rate_revision_submit(uuid) FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.crm_rate_revision_submit(uuid) TO authenticated;
  REVOKE ALL ON FUNCTION public.crm_rate_revision_cancel(uuid, text) FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.crm_rate_revision_cancel(uuid, text) TO authenticated;
END $$;

-- Workflow dispatch.
CREATE OR REPLACE FUNCTION public.approval_apply(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE k text; sets text[] := '{}'; newv jsonb := '{}'::jsonb;
BEGIN
  IF _req.workflow_key = 'employee_sensitive_change' THEN
    FOR k IN SELECT jsonb_object_keys(_req.payload -> 'changes') LOOP
      IF k = ANY (public.sensitive_employee_fields()) THEN
        newv := newv || jsonb_build_object(k, public.approval_change_value(_req, k, 'to'));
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
  ELSIF _req.workflow_key = 'contract_rate_backdate' THEN
    PERFORM public.contract_rate_backdate_apply(_req);
  ELSIF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval') THEN
    PERFORM public.crm_rate_revision_apply(_req);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.approval_on_reject(_req approval_requests, _note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  ELSIF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval') THEN
    PERFORM public.crm_rate_revision_refused(_req, _note);
  END IF;
END $function$;
