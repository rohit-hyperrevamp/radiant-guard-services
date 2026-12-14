-- 15-Dec (owner: "fix the pending ones" + guard pay arrears)
--  1. Guard pay arrears for closed-month rate changes (employee_pay_arrears)
--  2. Admin identity from the active record only; super admin by role (no fixed phone)
--  3. Only the Super Admin may approve their own request
--  4. Hidden details in sensitive-change requests kept out of approval_requests.payload
--  5. Client contracts / rates readable only with Contracts, Payroll or Invoice view (else own units)
--  6. Additions / deductions ledgers readable by payroll people, not admins only
--  7. Anonymous callers lose EXECUTE on SECURITY DEFINER functions (identity helpers kept)
--  8. DigiLocker sessions: owner column (table closed to API roles in the follow-up migration)
--  9. Formula masters: ER ESIC 3.35% → 3.25%; duplicate HRA 10% / Paid Holiday 1% merged
-- 10. A reopened run's stale payslip showing EPF on zero wages corrected

BEGIN;

-- 1 ── guard pay arrears ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_pay_arrears (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid REFERENCES public.approval_requests(id),
  contract_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  employee_code text NOT NULL DEFAULT '',
  full_name text NOT NULL DEFAULT '',
  role_label text NOT NULL DEFAULT '',
  period_start date NOT NULL,
  period_end date NOT NULL,
  old_gross numeric NOT NULL DEFAULT 0,
  new_gross numeric NOT NULL DEFAULT 0,
  amount numeric NOT NULL,
  deductions numeric NOT NULL DEFAULT 0,
  net numeric NOT NULL DEFAULT 0,
  employer numeric NOT NULL DEFAULT 0,
  heads jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  paid_on date,
  paid_note text NOT NULL DEFAULT '',
  paid_by uuid,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employee_pay_arrears_unit_idx ON public.employee_pay_arrears (unit_id, status);
CREATE INDEX IF NOT EXISTS employee_pay_arrears_person_idx ON public.employee_pay_arrears (candidate_id);
ALTER TABLE public.employee_pay_arrears ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_pay_arrears FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.employee_pay_arrears FROM authenticated;
GRANT SELECT ON public.employee_pay_arrears TO authenticated;
DROP POLICY IF EXISTS employee_pay_arrears_read ON public.employee_pay_arrears;
CREATE POLICY employee_pay_arrears_read ON public.employee_pay_arrears FOR SELECT TO authenticated
  USING (public.current_user_module_access('payroll', 'view')
         OR candidate_id = public.current_user_candidate_id());
DROP TRIGGER IF EXISTS zz_audit ON public.employee_pay_arrears;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.employee_pay_arrears
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Payroll');

DROP FUNCTION IF EXISTS public.request_closed_month_rate_change(uuid, date, date, text, text, jsonb, text);
CREATE OR REPLACE FUNCTION public.request_closed_month_rate_change(
  _revision_id uuid, _from date, _to date, _reason text, _proof_path text, _arrears jsonb, _label text DEFAULT '',
  _pay_arrears jsonb DEFAULT '[]'::jsonb)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE rev contract_rate_revisions; info jsonb; req_id uuid; next_from date; a jsonb;
BEGIN
  IF NOT public.current_user_can_edit_contract_rates() THEN
    RAISE EXCEPTION 'You do not have permission to change contract rates' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(_reason), '') = '' THEN RAISE EXCEPTION 'Write the reason for the change'; END IF;
  IF coalesce(trim(_proof_path), '') = '' THEN RAISE EXCEPTION 'Attach the proof (client letter or wage notification)'; END IF;
  IF _from IS NULL OR _to IS NULL OR _to < _from THEN RAISE EXCEPTION 'Choose a valid applicable from / till range'; END IF;
  SELECT * INTO rev FROM contract_rate_revisions WHERE id = _revision_id FOR UPDATE;
  IF rev.id IS NULL OR rev.status <> 'new_rate' THEN RAISE EXCEPTION 'This revised rate is no longer pending'; END IF;
  IF EXISTS (SELECT 1 FROM approval_requests WHERE workflow_key = 'contract_rate_backdate' AND entity_id = rev.resource_id AND status = 'pending') THEN
    RAISE EXCEPTION 'A rate change for this role is already waiting for approval';
  END IF;
  info := public.rate_change_closed_info(rev.resource_id, _from, _to);
  IF NOT (info ->> 'closed')::boolean THEN RAISE EXCEPTION 'These months are still open — approve the rate directly'; END IF;
  SELECT min(effective_from) INTO next_from FROM contract_rate_revisions
   WHERE resource_id = rev.resource_id AND status IN ('approved', 'expired') AND effective_from IS NOT NULL AND effective_from > _from;
  IF next_from IS NOT NULL AND next_from <= _to THEN
    RAISE EXCEPTION 'Another rate already starts on % — set "applicable till" to % or earlier', to_char(next_from, 'DD Mon YYYY'), to_char(next_from - 1, 'DD Mon YYYY');
  END IF;
  IF next_from IS NOT NULL AND (info ->> 'first_open')::date <= _to THEN
    RAISE EXCEPTION 'A later rate exists — the change can only cover closed months here (till % at most)', to_char((info ->> 'first_open')::date - 1, 'DD Mon YYYY');
  END IF;
  IF jsonb_typeof(coalesce(_arrears, 'null'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Arrears calculation missing'; END IF;
  IF jsonb_typeof(coalesce(_pay_arrears, 'null'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Staff arrears calculation missing'; END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(_arrears) UNION ALL SELECT * FROM jsonb_array_elements(_pay_arrears) LOOP
    IF (a ->> 'period_end')::date < _from OR (a ->> 'period_start')::date >= (info ->> 'first_open')::date THEN
      RAISE EXCEPTION 'Arrears period % is outside the closed months', a ->> 'period_start';
    END IF;
  END LOOP;

  req_id := public.approval_create(
    'contract_rate_backdate', 'contract_resource', rev.resource_id,
    'Rate change in closed month: ' || coalesce(nullif(_label, ''), 'contract role'),
    jsonb_build_object(
      'revision_id', rev.id, 'resource_id', rev.resource_id, 'contract_id', rev.contract_id,
      'unit_id', info -> 'unit_id', 'label', _label,
      'from', _from, 'to', _to, 'first_open', info -> 'first_open', 'closed_reason', info -> 'reason',
      'proof_path', _proof_path, 'arrears', _arrears,
      'arrears_total', (SELECT coalesce(sum((x ->> 'amount')::numeric), 0) FROM jsonb_array_elements(_arrears) x),
      'pay_arrears', _pay_arrears,
      'pay_arrears_total', (SELECT coalesce(sum((x ->> 'amount')::numeric), 0) FROM jsonb_array_elements(_pay_arrears) x),
      'pay_arrears_net', (SELECT coalesce(sum((x ->> 'net')::numeric), 0) FROM jsonb_array_elements(_pay_arrears) x),
      'rate', jsonb_build_object('gross', rev.gross, 'components', rev.components, 'benefits', rev.benefits,
        'deductions', rev.deductions, 'employer_contributions', rev.employer_contributions,
        'payroll_day_base_id', rev.payroll_day_base_id, 'billing_day_base_id', rev.billing_day_base_id,
        'shift_hours', rev.shift_hours)),
    _reason);
  RETURN req_id;
END $$;
REVOKE ALL ON FUNCTION public.request_closed_month_rate_change(uuid, date, date, text, text, jsonb, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_closed_month_rate_change(uuid, date, date, text, text, jsonb, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.contract_rate_backdate_apply(_req approval_requests)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE p jsonb := _req.payload; rev contract_rate_revisions; first_open date; info jsonb; a jsonb;
  _to date := (p ->> 'to')::date;
BEGIN
  SELECT * INTO rev FROM contract_rate_revisions WHERE id = (p ->> 'revision_id')::uuid FOR UPDATE;
  IF rev.id IS NULL OR rev.status <> 'new_rate' THEN
    RAISE EXCEPTION 'The revised rate of this request was changed or discarded — ask for a new request';
  END IF;
  UPDATE contract_rate_revisions SET
    gross = (p -> 'rate' ->> 'gross')::numeric,
    components = p -> 'rate' -> 'components', benefits = p -> 'rate' -> 'benefits',
    deductions = p -> 'rate' -> 'deductions', employer_contributions = p -> 'rate' -> 'employer_contributions',
    payroll_day_base_id = nullif(p -> 'rate' ->> 'payroll_day_base_id', '')::uuid,
    billing_day_base_id = nullif(p -> 'rate' ->> 'billing_day_base_id', '')::uuid,
    shift_hours = (p -> 'rate' ->> 'shift_hours')::numeric,
    updated_at = now()
  WHERE id = rev.id;
  info := public.rate_change_closed_info(rev.resource_id, (p ->> 'from')::date, _to);
  first_open := greatest((info ->> 'first_open')::date, (p ->> 'first_open')::date);
  IF first_open <= _to THEN
    PERFORM set_config('app.rate_change_request', 'on', true);
    PERFORM public.approve_contract_rate_revision(rev.id, first_open, _to);
    PERFORM set_config('app.rate_change_request', 'off', true);
  ELSE
    UPDATE contract_rate_revisions SET status = 'discarded', updated_at = now() WHERE id = rev.id;
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'arrears', '[]'::jsonb)) LOOP
    IF coalesce((a ->> 'amount')::numeric, 0) = 0 THEN CONTINUE; END IF;
    INSERT INTO contract_rate_arrears (request_id, contract_id, resource_id, unit_id, role_label, period_start, period_end,
      old_amount, new_amount, amount, reason)
    VALUES (_req.id, rev.contract_id, rev.resource_id, (p ->> 'unit_id')::uuid, coalesce(p ->> 'label', ''),
      (a ->> 'period_start')::date, (a ->> 'period_end')::date,
      coalesce((a ->> 'old_amount')::numeric, 0), coalesce((a ->> 'new_amount')::numeric, 0), (a ->> 'amount')::numeric,
      coalesce(_req.reason, ''));
  END LOOP;
  -- Staff arrears: only people who gain (a lower rate never recovers pay already given).
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'pay_arrears', '[]'::jsonb)) LOOP
    IF coalesce((a ->> 'amount')::numeric, 0) <= 0 THEN CONTINUE; END IF;
    INSERT INTO employee_pay_arrears (request_id, contract_id, resource_id, unit_id, candidate_id, employee_code, full_name,
      role_label, period_start, period_end, old_gross, new_gross, amount, deductions, net, employer, heads, reason)
    VALUES (_req.id, rev.contract_id, rev.resource_id, (p ->> 'unit_id')::uuid, (a ->> 'candidate_id')::uuid,
      coalesce(a ->> 'employee_code', ''), coalesce(a ->> 'full_name', ''), coalesce(p ->> 'label', ''),
      (a ->> 'period_start')::date, (a ->> 'period_end')::date,
      coalesce((a ->> 'old_gross')::numeric, 0), coalesce((a ->> 'new_gross')::numeric, 0), (a ->> 'amount')::numeric,
      coalesce((a ->> 'deductions')::numeric, 0), coalesce((a ->> 'net')::numeric, 0), coalesce((a ->> 'employer')::numeric, 0),
      coalesce(a -> 'heads', '[]'::jsonb), coalesce(_req.reason, ''));
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.contract_rate_backdate_apply(approval_requests) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pay_arrears_mark_paid(_ids uuid[], _paid_on date, _note text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE n integer;
BEGIN
  IF NOT (public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit')) THEN
    RAISE EXCEPTION 'You need Payroll edit access to record arrears payments' USING ERRCODE = '42501';
  END IF;
  IF _paid_on IS NULL OR _paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Choose the date the arrears were paid'; END IF;
  IF coalesce(trim(_note), '') = '' THEN RAISE EXCEPTION 'Write the payment reference (bank batch / UTR / cash voucher)'; END IF;
  UPDATE employee_pay_arrears SET status = 'paid', paid_on = _paid_on, paid_note = trim(_note), paid_by = auth.uid(), paid_at = now()
   WHERE id = ANY (_ids) AND status = 'pending' AND paid_on IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.pay_arrears_undo_paid(_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT (public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit')) THEN
    RAISE EXCEPTION 'You need Payroll edit access' USING ERRCODE = '42501';
  END IF;
  UPDATE employee_pay_arrears SET status = 'pending', paid_on = NULL, paid_note = '', paid_by = NULL, paid_at = NULL
   WHERE id = _id AND status = 'paid';
END $$;
REVOKE ALL ON FUNCTION public.pay_arrears_mark_paid(uuid[], date, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.pay_arrears_undo_paid(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pay_arrears_mark_paid(uuid[], date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pay_arrears_undo_paid(uuid) TO authenticated;

-- 2 ── admin identity: the active record of the signed-in mobile, by role ----------------------
CREATE OR REPLACE FUNCTION public.is_admin_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(public.current_user_role_key(), '') IN ('admin', 'super_admin');
$function$;

CREATE OR REPLACE FUNCTION public.current_user_is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(public.current_user_role_key(), '') = 'super_admin';
$function$;

-- 3 ── own requests: only the Super Admin may approve them ----------------------------------------
DO $do$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.approval_decide(uuid, text, text)'::regprocedure);
  IF position('IF r.requested_by = me AND NOT sa THEN' IN src) = 0 THEN
    RAISE EXCEPTION 'approval_decide changed — self-approval rule not applied';
  END IF;
  src := replace(src, 'IF r.requested_by = me AND NOT sa THEN', 'IF r.requested_by = me AND NOT public.current_user_is_super_admin() THEN');
  EXECUTE src;
END $do$;

-- 4 ── hidden details of change requests live outside the payload --------------------------------
CREATE TABLE IF NOT EXISTS public.approval_hidden_values (
  -- No foreign key: the row is written by the BEFORE INSERT trigger, before its request exists.
  request_id uuid NOT NULL,
  field text NOT NULL,
  side text NOT NULL CHECK (side IN ('from', 'to')),
  value text,
  PRIMARY KEY (request_id, field, side)
);
ALTER TABLE public.approval_hidden_values ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.approval_hidden_values FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.mask_hidden_value(_field text, _value text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _value IS NULL OR btrim(_value) = '' THEN _value
    WHEN _field = 'date_of_birth' THEN 'XX-XX-' || coalesce(substring(_value from '(19|20)\d{2}'), 'XXXX')
    WHEN _field = 'bank_ifsc' THEN upper(left(regexp_replace(_value, '[\s-]', '', 'g'), 4)) || 'XXXXXXX'
    ELSE 'XXXX' || right(regexp_replace(_value, '[\s-]', '', 'g'), 4)
  END;
$$;

CREATE OR REPLACE FUNCTION public.approval_requests_hide_values()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE k text; sd text; v jsonb; ch jsonb;
BEGIN
  IF NEW.workflow_key <> 'employee_sensitive_change' OR jsonb_typeof(NEW.payload -> 'changes') <> 'object' THEN RETURN NEW; END IF;
  ch := NEW.payload -> 'changes';
  FOR k IN SELECT jsonb_object_keys(ch) LOOP
    IF NOT k = ANY (public.sensitive_view_fields()) THEN CONTINUE; END IF;
    FOREACH sd IN ARRAY ARRAY['from', 'to'] LOOP
      v := ch -> k -> sd;
      IF v IS NULL OR jsonb_typeof(v) = 'null' OR coalesce(ch -> k ->> 'hidden', '') = 'true' THEN CONTINUE; END IF;
      INSERT INTO approval_hidden_values (request_id, field, side, value) VALUES (NEW.id, k, sd, v #>> '{}')
      ON CONFLICT (request_id, field, side) DO UPDATE SET value = EXCLUDED.value;
      ch := jsonb_set(ch, ARRAY[k, sd], to_jsonb(public.mask_hidden_value(k, v #>> '{}')));
    END LOOP;
    ch := jsonb_set(ch, ARRAY[k, 'hidden'], 'true'::jsonb);
  END LOOP;
  NEW.payload := jsonb_set(NEW.payload, '{changes}', ch);
  RETURN NEW;
END $$;
-- BEFORE the row is written, so neither the table nor the audit log ever holds the plain value.
DROP TRIGGER IF EXISTS a0_hide_values ON public.approval_requests;
CREATE TRIGGER a0_hide_values BEFORE INSERT OR UPDATE ON public.approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.approval_requests_hide_values();
REVOKE ALL ON FUNCTION public.approval_requests_hide_values() FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approval_change_value(_req approval_requests, _field text, _side text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT CASE WHEN coalesce(_req.payload -> 'changes' -> _field ->> 'hidden', '') = 'true'
    THEN to_jsonb((SELECT h.value FROM approval_hidden_values h WHERE h.request_id = _req.id AND h.field = _field AND h.side = _side))
    ELSE _req.payload -> 'changes' -> _field -> _side END;
$$;
REVOKE ALL ON FUNCTION public.approval_change_value(approval_requests, text, text) FROM public, anon, authenticated;

DO $do$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.reveal_approval_change_value(uuid, text, text)'::regprocedure);
  IF position($q$RETURN nullif(r.payload->'changes'->_field->>_side, '');$q$ IN src) = 0 THEN
    RAISE EXCEPTION 'reveal_approval_change_value changed — hidden values not applied';
  END IF;
  src := replace(src, $q$RETURN nullif(r.payload->'changes'->_field->>_side, '');$q$,
                      $q$RETURN nullif(public.approval_change_value(r, _field, _side) #>> '{}', '');$q$);
  EXECUTE src;

  src := pg_get_functiondef('public.approval_apply(approval_requests)'::regprocedure);
  IF position($q$newv := newv || jsonb_build_object(k, _req.payload -> 'changes' -> k -> 'to');$q$ IN src) = 0 THEN
    RAISE EXCEPTION 'approval_apply changed — hidden values not applied';
  END IF;
  src := replace(src, $q$newv := newv || jsonb_build_object(k, _req.payload -> 'changes' -> k -> 'to');$q$,
                      $q$newv := newv || jsonb_build_object(k, public.approval_change_value(_req, k, 'to'));$q$);
  EXECUTE src;
END $do$;

-- 5 ── client contracts and their rates ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_sees_all_contracts()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user()
      OR public.current_user_module_access('contracts', 'view')
      OR public.current_user_module_access('payroll', 'view')
      OR public.current_user_module_access('invoice', 'view')
      OR COALESCE(public.current_user_action_allowed('attendance', 'all_units', 'view'), false);
$function$;
REVOKE ALL ON FUNCTION public.current_user_sees_all_contracts() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_sees_all_contracts() TO authenticated;

-- Everyone else: the internal (own salary) contract and the contracts of their own sites only.
DROP POLICY IF EXISTS contract_scope_gate ON public.client_contracts;
CREATE POLICY contract_scope_gate ON public.client_contracts AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_all_contracts())
         OR is_internal IS TRUE
         OR unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids()))));
DROP POLICY IF EXISTS contract_scope_gate ON public.contract_resources;
CREATE POLICY contract_scope_gate ON public.contract_resources AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_all_contracts())
         OR contract_id IN (SELECT c.id FROM public.client_contracts c));

-- 6 ── additions / deductions ledgers --------------------------------------------------------------
DROP POLICY IF EXISTS "Admins read additions" ON public.additions;
DROP POLICY IF EXISTS "Payroll read additions" ON public.additions;
CREATE POLICY "Payroll read additions" ON public.additions FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()) OR (SELECT public.current_user_module_access('payroll', 'view'))
         OR (SELECT public.current_user_module_access('invoice', 'view'))
         OR candidate_id = (SELECT public.current_user_candidate_id()));
DROP POLICY IF EXISTS "Admins read deductions" ON public.deductions;
DROP POLICY IF EXISTS "Payroll read deductions" ON public.deductions;
CREATE POLICY "Payroll read deductions" ON public.deductions FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()) OR (SELECT public.current_user_module_access('payroll', 'view'))
         OR (SELECT public.current_user_module_access('invoice', 'view'))
         OR candidate_id = (SELECT public.current_user_candidate_id()));
-- Payroll processors post the ledgers (save_payroll_posting_atomic runs as the user).
DO $do$
DECLARE t text; op text;
BEGIN
  FOREACH t IN ARRAY ARRAY['additions', 'deductions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Payroll write %1$s" ON public.%1$I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Payroll change %1$s" ON public.%1$I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Payroll remove %1$s" ON public.%1$I', t);
    EXECUTE format('CREATE POLICY "Payroll write %1$s" ON public.%1$I FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_process_payroll()))', t);
    EXECUTE format('CREATE POLICY "Payroll change %1$s" ON public.%1$I FOR UPDATE TO authenticated USING ((SELECT public.current_user_can_process_payroll())) WITH CHECK ((SELECT public.current_user_can_process_payroll()))', t);
    EXECUTE format('CREATE POLICY "Payroll remove %1$s" ON public.%1$I FOR DELETE TO authenticated USING ((SELECT public.current_user_can_process_payroll()))', t);
  END LOOP;
END $do$;

-- 7 ── anonymous callers: no SECURITY DEFINER functions except identity helpers used in policies --------
DO $do$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prokind = 'f'
       AND has_function_privilege('anon', p.oid, 'EXECUTE')
       AND p.proname !~ '^(current_user_|is_)'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f.sig);
  END LOOP;
END $do$;
-- New functions: no automatic EXECUTE for anon.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;

-- 8 ── DigiLocker sessions: who started each one -----------------------------------------------------
ALTER TABLE public.digilocker_sessions ADD COLUMN IF NOT EXISTS started_by uuid;

-- 9 ── formula masters -------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public._bak_masters_20261215 AS
  SELECT 'cost_components' AS t, to_jsonb(c) AS row FROM public.cost_components c WHERE c.id = '63470a08-e33d-4d9d-8f55-9ed9baeca17d'
  UNION ALL SELECT 'allowance_types', to_jsonb(a) FROM public.allowance_types a
   WHERE a.id IN ('548c871b-5848-434a-aa67-63f119a7ab89', '6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34');
ALTER TABLE public._bak_masters_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_masters_20261215 FROM anon, authenticated;

-- No contract uses it; the ESIC employer rate is 3.25%.
UPDATE public.cost_components
   SET name = 'ER ESIC 3.25% (Basic + DA + HRA)',
       formula_expression = jsonb_set(formula_expression::jsonb, '{percent}', '3.25')::text,
       updated_at = now()
 WHERE id = '63470a08-e33d-4d9d-8f55-9ed9baeca17d' AND formula_expression::jsonb ->> 'percent' = '3.35';

-- Same formula twice (only the default "counts in OT" differed; every contract line keeps its own
-- includeInOt): keep one master each and re-point the lines.
CREATE TABLE IF NOT EXISTS public._bak_allowance_merge_20261215 AS
  SELECT 'contract_resources' AS t, id, components FROM public.contract_resources
   WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34'
  UNION ALL SELECT 'contract_rate_revisions', id, components FROM public.contract_rate_revisions
   WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34'
  UNION ALL SELECT 'employee_wages', id, components FROM public.employee_wages
   WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34';
ALTER TABLE public._bak_allowance_merge_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_allowance_merge_20261215 FROM anon, authenticated;

UPDATE public.contract_resources SET components = replace(replace(components::text,
    '548c871b-5848-434a-aa67-63f119a7ab89', '10b07374-0106-40c2-9b83-dfa9881c9989'),
    '6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34', 'aa101120-0001-4001-8001-000000000001')::jsonb
 WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34';
UPDATE public.contract_rate_revisions SET components = replace(replace(components::text,
    '548c871b-5848-434a-aa67-63f119a7ab89', '10b07374-0106-40c2-9b83-dfa9881c9989'),
    '6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34', 'aa101120-0001-4001-8001-000000000001')::jsonb
 WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34';
UPDATE public.employee_wages SET components = replace(replace(components::text,
    '548c871b-5848-434a-aa67-63f119a7ab89', '10b07374-0106-40c2-9b83-dfa9881c9989'),
    '6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34', 'aa101120-0001-4001-8001-000000000001')::jsonb
 WHERE components::text ~ '548c871b-5848-434a-aa67-63f119a7ab89|6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34';
DELETE FROM public.allowance_types WHERE id IN ('548c871b-5848-434a-aa67-63f119a7ab89', '6d98f1d3-d5e2-46aa-b6ae-8a7b80d66e34');

-- 10 ── reopened CLI1651 Aug–Sep run: one stale payslip showed ₹1,800 EPF on zero wages (nothing was
--       deducted — net 0, nothing in the ledger). Today's payroll hides zero-day people.
CREATE TABLE IF NOT EXISTS public._bak_snapshot_14c00388_20261215 AS
  SELECT * FROM public.payroll_run_snapshots WHERE id = '14c00388-dad9-4e55-9438-ebf66fa65c52';
ALTER TABLE public._bak_snapshot_14c00388_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_snapshot_14c00388_20261215 FROM anon, authenticated;
UPDATE public.payroll_run_snapshots
   SET total_deductions = 0,
       deductions = (SELECT jsonb_agg(jsonb_set(d, '{amount}', '0'::jsonb)) FROM jsonb_array_elements(deductions) d)
 WHERE id = '14c00388-dad9-4e55-9438-ebf66fa65c52' AND gross = 0 AND paid_days = 0;

COMMIT;
