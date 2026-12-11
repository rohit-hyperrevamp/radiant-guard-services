-- Hidden employee details (Aadhaar, PAN, bank account, IFSC, UAN, ESIC number, date of birth).
--
--  1. Screens show these masked (XXXX XXXX 1234). The eye reveals the real value only through
--     reveal_sensitive_value(), which checks permission and writes one row per reveal to
--     sensitive_reveal_log (who, whose, which field, when).
--  2. Permission = Access Control switch employees::view_sensitive (View). Default ON only for
--     Leadership / Admin / Super Admin (data rows below, editable in Access Control; nothing in code).
--     Employees may always reveal their own details.
--  3. Everyone else asks: request_sensitive_view() opens an approval in the shared engine
--     (workflow "employee_sensitive_view", default step Leadership, editable in Workflow Manager).
--     approval_decide notifies approvers / the requester (reject needs a reason, already enforced).
--     An approved request lets that person reveal that one field of that one person for
--     sensitive_view_grant_hours() hours.
--  4. Approval requests that change sensitive details carry from/to values; those are masked on
--     screen too and revealed through reveal_approval_change_value() under the same rules.
-- Runs inside the caller's transaction (db/tests/sensitive-view.test.py wraps it; ROLLBACK unless --apply).

-- 1 ── fields, window, permission ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sensitive_view_fields()
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['aadhaar_number','pan_number','bank_account_number','bank_ifsc','uan','esic_number','date_of_birth'];
$$;

CREATE OR REPLACE FUNCTION public.sensitive_view_grant_hours()
RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT 24 $$;

CREATE OR REPLACE FUNCTION public.current_user_can_view_sensitive()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.is_admin_user() OR coalesce(public.current_user_role_key(),'') IN ('admin','super_admin')
    OR coalesce(public.current_user_explicit_permission('employees','view_sensitive','view'), false));
$$;
REVOKE ALL ON FUNCTION public.current_user_can_view_sensitive() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_view_sensitive() TO authenticated;

-- Access Control rows: one explicit row per role (every role already lists employees sub-rows,
-- so adding one more does not change how their other employee switches resolve).
INSERT INTO public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'employees', 'view_sensitive', r.key IN ('leadership','admin','super_admin'), false, false, false
FROM public.roles r
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;

-- 2 ── reveal log --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sensitive_reveal_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid,
  actor_candidate_id uuid,
  subject_kind text NOT NULL CHECK (subject_kind IN ('employee','recruit','approval')),
  subject_id uuid NOT NULL,
  subject_name text NOT NULL DEFAULT '',
  field text NOT NULL,
  basis text NOT NULL CHECK (basis IN ('self','permission','grant')),
  approval_request_id uuid,
  context text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sensitive_reveal_log_subject_idx ON public.sensitive_reveal_log(subject_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sensitive_reveal_log_actor_idx ON public.sensitive_reveal_log(actor_candidate_id, created_at DESC);
ALTER TABLE public.sensitive_reveal_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sensitive_reveal_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sensitive_reveal_log TO authenticated;
DROP POLICY IF EXISTS sensitive_reveal_log_read ON public.sensitive_reveal_log;
-- Readers: people who may see hidden details anyway, approval overseers, and each person their own reveals.
CREATE POLICY sensitive_reveal_log_read ON public.sensitive_reveal_log FOR SELECT TO authenticated
  USING ((SELECT public.current_user_can_view_sensitive()) OR (SELECT public.current_user_sees_all_approvals())
         OR actor_candidate_id = (SELECT public.current_user_candidate_id()));

-- 3 ── grants (approved requests) ------------------------------------------------------------------------
-- Active grant for the caller: approved employee_sensitive_view request for this person + field.
CREATE OR REPLACE FUNCTION public.sensitive_view_grant_id(_kind text, _id uuid, _field text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT r.id FROM public.approval_requests r
  WHERE r.workflow_key = 'employee_sensitive_view' AND r.status = 'approved'
    AND r.requested_by = public.current_user_candidate_id() AND r.requested_by IS NOT NULL
    AND r.entity_id = _id AND coalesce(r.payload->>'kind','employee') = _kind AND r.payload->>'field' = _field
    AND r.decided_at > now() - make_interval(hours => public.sensitive_view_grant_hours())
  ORDER BY r.decided_at DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.sensitive_view_grant_id(text, uuid, text) FROM PUBLIC, anon, authenticated;

-- The caller's own access requests (pending, active or recently refused), for the eye buttons.
CREATE OR REPLACE FUNCTION public.my_sensitive_access()
RETURNS TABLE(request_id uuid, kind text, subject_id uuid, field text, status text, expires_at timestamptz,
              decision_note text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT r.id, coalesce(r.payload->>'kind','employee'), r.entity_id, r.payload->>'field',
         CASE WHEN r.status = 'approved' AND r.decided_at <= now() - make_interval(hours => public.sensitive_view_grant_hours())
              THEN 'expired' ELSE r.status END,
         CASE WHEN r.status = 'approved' THEN r.decided_at + make_interval(hours => public.sensitive_view_grant_hours()) END,
         r.decision_note, r.created_at
  FROM public.approval_requests r
  WHERE r.workflow_key = 'employee_sensitive_view' AND r.requested_by = public.current_user_candidate_id()
    AND r.requested_by IS NOT NULL AND r.created_at > now() - interval '14 days'
  ORDER BY r.created_at DESC LIMIT 500;
$$;
REVOKE ALL ON FUNCTION public.my_sensitive_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_sensitive_access() TO authenticated;

-- 4 ── reveal ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reveal_sensitive_value(_kind text, _id uuid, _field text, _context text DEFAULT '')
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); basis text; grant_id uuid; val text; nm text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF NOT (_field = ANY (public.sensitive_view_fields())) THEN RAISE EXCEPTION 'Field % is not a hidden detail', _field; END IF;
  IF _kind NOT IN ('employee','recruit') THEN RAISE EXCEPTION 'Unknown record type %', _kind; END IF;
  IF _kind = 'employee' AND me IS NOT NULL AND _id = me THEN basis := 'self';
  ELSIF public.current_user_can_view_sensitive() THEN basis := 'permission';
  ELSE
    grant_id := public.sensitive_view_grant_id(_kind, _id, _field);
    IF grant_id IS NOT NULL THEN basis := 'grant'; END IF;
  END IF;
  IF basis IS NULL THEN
    RAISE EXCEPTION 'You need permission to see this detail. Use "Request access".' USING ERRCODE = '42501';
  END IF;
  IF _kind = 'employee' THEN
    SELECT CASE _field WHEN 'uan' THEN c.compliance->>'uan' WHEN 'esic_number' THEN c.compliance->>'esic_number'
                       ELSE to_jsonb(c)->>_field END, c.full_name
      INTO val, nm FROM public.candidates c WHERE c.id = _id;
  ELSE
    SELECT coalesce(r.employee_details->>_field, CASE WHEN _field = 'uan' THEN r.employee_details->>'uan_number' END), r.full_name
      INTO val, nm FROM public.rec_candidates r WHERE r.id = _id;
  END IF;
  IF nm IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  INSERT INTO public.sensitive_reveal_log(actor_user_id, actor_candidate_id, subject_kind, subject_id, subject_name, field, basis, approval_request_id, context)
  VALUES (auth.uid(), me, _kind, _id, coalesce(nm,''), _field, basis, grant_id, left(coalesce(_context,''), 200));
  RETURN nullif(val, '');
END $$;
REVOKE ALL ON FUNCTION public.reveal_sensitive_value(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_sensitive_value(text, uuid, text, text) TO authenticated;

-- From/to values inside a change-of-details approval request.
CREATE OR REPLACE FUNCTION public.reveal_approval_change_value(_request uuid, _field text, _side text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); r public.approval_requests; basis text; grant_id uuid; nm text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF _side NOT IN ('from','to') THEN RAISE EXCEPTION 'Unknown side %', _side; END IF;
  IF NOT (_field = ANY (public.sensitive_view_fields())) THEN RAISE EXCEPTION 'Field % is not a hidden detail', _field; END IF;
  SELECT * INTO r FROM public.approval_requests WHERE id = _request;
  IF NOT FOUND OR r.workflow_key <> 'employee_sensitive_change' THEN RAISE EXCEPTION 'Request not found'; END IF;
  -- Same people who can open the request (approval_requests_select policy).
  IF NOT (r.requested_by = me OR public.current_user_sees_all_approvals() OR public.current_user_in_workflow(r.workflow_key)) THEN
    RAISE EXCEPTION 'Request not found';
  END IF;
  IF me IS NOT NULL AND r.entity_id = me THEN basis := 'self';
  ELSIF public.current_user_can_view_sensitive() THEN basis := 'permission';
  ELSE
    grant_id := public.sensitive_view_grant_id('employee', r.entity_id, _field);
    IF grant_id IS NOT NULL THEN basis := 'grant'; END IF;
  END IF;
  IF basis IS NULL THEN
    RAISE EXCEPTION 'You need permission to see this detail. Use "Request access".' USING ERRCODE = '42501';
  END IF;
  SELECT full_name INTO nm FROM public.candidates WHERE id = r.entity_id;
  INSERT INTO public.sensitive_reveal_log(actor_user_id, actor_candidate_id, subject_kind, subject_id, subject_name, field, basis, approval_request_id, context)
  VALUES (auth.uid(), me, 'approval', coalesce(r.entity_id, r.id), coalesce(nm,''), _field, basis, coalesce(grant_id, r.id), 'change request · ' || _side);
  RETURN nullif(r.payload->'changes'->_field->>_side, '');
END $$;
REVOKE ALL ON FUNCTION public.reveal_approval_change_value(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_approval_change_value(uuid, text, text) TO authenticated;

-- 5 ── request access (shared approval engine) --------------------------------------------------------------
INSERT INTO public.workflow_definitions(key, name, description, entity_type, route_path, is_active)
VALUES ('employee_sensitive_view', 'See hidden employee details',
        'Someone without the "See hidden details" switch asks to see one masked detail (Aadhaar, PAN, bank, UAN, ESIC, date of birth) of one person. Approval opens it to them for 24 hours; every look is logged.',
        'candidate', '/admin/approvals', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.workflow_steps(workflow_id, step_order, key, name, description, approver_role_key, action_label, is_active)
SELECT d.id, 1, 'leadership_review', 'Leadership review', 'Check the reason and allow the detail for 24 hours.', 'leadership', 'Allow for 24 hours', true
FROM public.workflow_definitions d WHERE d.key = 'employee_sensitive_view'
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

CREATE OR REPLACE FUNCTION public.request_sensitive_view(_kind text, _id uuid, _field text, _reason text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); nm text; code text; existing uuid; lbl text;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF NOT (_field = ANY (public.sensitive_view_fields())) THEN RAISE EXCEPTION 'Field % is not a hidden detail', _field; END IF;
  IF _kind NOT IN ('employee','recruit') THEN RAISE EXCEPTION 'Unknown record type %', _kind; END IF;
  IF coalesce(length(trim(_reason)), 0) < 5 THEN RAISE EXCEPTION 'Please say why you need to see this'; END IF;
  IF NOT public.current_user_is_backoffice() THEN RAISE EXCEPTION 'Only office staff can ask for hidden details' USING ERRCODE = '42501'; END IF;
  IF public.current_user_can_view_sensitive() OR public.sensitive_view_grant_id(_kind, _id, _field) IS NOT NULL THEN
    RAISE EXCEPTION 'You can already see this detail — press the eye';
  END IF;
  IF _kind = 'employee' THEN
    SELECT full_name, coalesce(employee_code, candidate_code) INTO nm, code FROM public.candidates WHERE id = _id;
  ELSE
    SELECT full_name, rec_candidates.code INTO nm, code FROM public.rec_candidates WHERE id = _id;
  END IF;
  IF nm IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  SELECT r.id INTO existing FROM public.approval_requests r
   WHERE r.workflow_key = 'employee_sensitive_view' AND r.status = 'pending' AND r.requested_by = me
     AND r.entity_id = _id AND coalesce(r.payload->>'kind','employee') = _kind AND r.payload->>'field' = _field LIMIT 1;
  IF existing IS NOT NULL THEN RETURN existing; END IF;
  lbl := CASE _field WHEN 'aadhaar_number' THEN 'Aadhaar' WHEN 'pan_number' THEN 'PAN' WHEN 'bank_account_number' THEN 'bank account number'
                     WHEN 'bank_ifsc' THEN 'IFSC' WHEN 'uan' THEN 'UAN' WHEN 'esic_number' THEN 'ESIC number'
                     WHEN 'date_of_birth' THEN 'date of birth' ELSE _field END;
  RETURN public.approval_create('employee_sensitive_view', CASE _kind WHEN 'employee' THEN 'candidate' ELSE 'rec_candidate' END, _id,
    'See ' || lbl || ' of ' || nm || coalesce(' (' || nullif(code,'') || ')', ''),
    jsonb_build_object('kind', _kind, 'field', _field, 'field_label', lbl, 'employee_name', nm, 'employee_code', code,
                       'hours', public.sensitive_view_grant_hours()),
    trim(_reason));
END $$;
REVOKE ALL ON FUNCTION public.request_sensitive_view(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_sensitive_view(text, uuid, text, text) TO authenticated;
