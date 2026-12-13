-- Rate changes into closed months (invoiced or payroll processed) need Leadership approval.
-- A closed month keeps the amount already billed/paid; the difference becomes "arrears" that
-- finance adds to a later invoice (as an extra charge line) or bills separately.

-- 1 ── closed-month information for one contract line ------------------------------------------
CREATE OR REPLACE FUNCTION public.rate_change_closed_info(_resource_id uuid, _from date, _to date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE r record; inv_end date; pay_end date; last_closed date; first_open date; reason text; periods jsonb;
BEGIN
  SELECT cr.id, cr.contract_id, c.unit_id, c.start_date, c.end_date INTO r
    FROM contract_resources cr JOIN client_contracts c ON c.id = cr.contract_id WHERE cr.id = _resource_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Contract role not found'; END IF;
  SELECT max(period_end) INTO inv_end FROM final_invoice_units WHERE unit_id = r.unit_id AND period_end >= _from;
  SELECT max(period_end) INTO pay_end FROM payroll_runs WHERE unit_id = r.unit_id AND payroll_status = 'processed' AND period_end >= _from;
  last_closed := greatest(inv_end, pay_end);
  IF last_closed IS NULL THEN
    RETURN jsonb_build_object('closed', false, 'first_open', _from, 'periods', '[]'::jsonb);
  END IF;
  first_open := last_closed + 1;
  reason := concat_ws(' and ',
    CASE WHEN inv_end IS NOT NULL THEN 'invoice generated up to ' || to_char(inv_end, 'DD Mon YYYY') END,
    CASE WHEN pay_end IS NOT NULL THEN 'payroll processed up to ' || to_char(pay_end, 'DD Mon YYYY') END);
  -- Every period of the site between the change date and the first open day (attendance, payroll or invoice).
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'start', p.ps, 'end', p.pe,
           'invoiced', EXISTS (SELECT 1 FROM final_invoice_units f WHERE f.unit_id = r.unit_id AND f.period_start <= p.pe AND f.period_end >= p.ps),
           'paid', EXISTS (SELECT 1 FROM payroll_runs x WHERE x.unit_id = r.unit_id AND x.payroll_status = 'processed' AND x.period_start <= p.pe AND x.period_end >= p.ps))
         ORDER BY p.ps), '[]'::jsonb)
    INTO periods
    FROM (
      SELECT DISTINCT ps, pe FROM (
        SELECT period_start ps, period_end pe FROM attendance_sheets WHERE unit_id = r.unit_id
        UNION SELECT period_start, period_end FROM payroll_runs WHERE unit_id = r.unit_id
        UNION SELECT period_start, period_end FROM final_invoice_units WHERE unit_id = r.unit_id
      ) a
      WHERE pe >= _from AND ps < first_open AND (_to IS NULL OR ps <= _to)
    ) p;
  RETURN jsonb_build_object('closed', true, 'reason', 'Closed month: ' || reason, 'first_open', first_open,
                            'unit_id', r.unit_id, 'contract_id', r.contract_id, 'periods', periods);
END $$;
REVOKE ALL ON FUNCTION public.rate_change_closed_info(uuid, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.rate_change_closed_info(uuid, date, date) TO authenticated;

-- 2 ── direct approval refuses closed months (unless the approved request applies it) -------------
CREATE OR REPLACE FUNCTION public.approve_contract_rate_revision(_id uuid, _effective_from date, _effective_to date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE rev contract_rate_revisions; res contract_resources; prev_from date; info jsonb;
  via_request boolean := coalesce(current_setting('app.rate_change_request', true), '') = 'on';
BEGIN
  IF NOT via_request AND NOT public.current_user_can_edit_contract_rates() THEN
    RAISE EXCEPTION 'Only Super Admin or Leadership can approve rates' USING ERRCODE = '42501';
  END IF;
  IF _effective_from IS NULL OR _effective_to IS NULL THEN
    RAISE EXCEPTION 'Applicable from and applicable till dates are required';
  END IF;
  IF _effective_to < _effective_from THEN
    RAISE EXCEPTION 'Applicable till date cannot be before applicable from date';
  END IF;

  SELECT * INTO rev FROM contract_rate_revisions WHERE id = _id FOR UPDATE;
  IF rev.id IS NULL OR rev.status <> 'new_rate' THEN
    RAISE EXCEPTION 'This revised rate is no longer pending';
  END IF;
  IF NOT via_request THEN
    info := public.rate_change_closed_info(rev.resource_id, _effective_from, _effective_to);
    IF (info ->> 'closed')::boolean THEN
      RAISE EXCEPTION 'CLOSED_MONTH: % — send it for approval; the difference becomes arrears on a later invoice', info ->> 'reason';
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM contract_rate_revisions
    WHERE resource_id = rev.resource_id
      AND status = 'approved'
      AND effective_from >= _effective_from
  ) THEN
    RAISE EXCEPTION 'Applicable from date must be after the present rate''s start date';
  END IF;

  SELECT * INTO res FROM contract_resources WHERE id = rev.resource_id;
  SELECT effective_from INTO prev_from
  FROM contract_rate_revisions
  WHERE resource_id = rev.resource_id AND status = 'approved'
  ORDER BY effective_from DESC
  LIMIT 1;

  IF prev_from IS NOT NULL THEN
    UPDATE contract_rate_revisions
    SET status = 'expired', effective_to = _effective_from - 1, updated_at = now()
    WHERE resource_id = rev.resource_id
      AND status = 'approved'
      AND effective_from = prev_from;
  ELSE
    INSERT INTO contract_rate_revisions (
      contract_id, resource_id, status, effective_from, effective_to,
      gross, components, benefits, deductions, employer_contributions,
      payroll_day_base_id, billing_day_base_id, shift_hours, promoted_at,
      approved_by, approved_at
    )
    VALUES (
      res.contract_id, res.id, 'expired', NULL, _effective_from - 1,
      res.gross, res.components, res.benefits, res.deductions, res.employer_contributions,
      res.payroll_day_base_id, res.billing_day_base_id, res.shift_hours, now(),
      auth.uid(), now()
    );
  END IF;

  UPDATE contract_rate_revisions
  SET status = 'approved',
      effective_from = _effective_from,
      effective_to = _effective_to,
      approved_by = auth.uid(),
      approved_at = now(),
      updated_at = now()
  WHERE id = _id;

  PERFORM public.promote_due_contract_rates();
END $function$;

-- 3 ── arrears register ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contract_rate_arrears (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid REFERENCES public.approval_requests(id),
  contract_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  role_label text NOT NULL DEFAULT '',
  period_start date NOT NULL,
  period_end date NOT NULL,
  old_amount numeric NOT NULL DEFAULT 0,
  new_amount numeric NOT NULL DEFAULT 0,
  amount numeric NOT NULL,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'added', 'separate')),
  extra_charge_id uuid,
  billed_period_start date,
  billed_period_end date,
  billed_note text NOT NULL DEFAULT '',
  deferrals jsonb NOT NULL DEFAULT '[]'::jsonb,
  billed_by uuid,
  billed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contract_rate_arrears_unit_idx ON public.contract_rate_arrears (unit_id, status);
ALTER TABLE public.contract_rate_arrears ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.contract_rate_arrears FROM anon, authenticated;
GRANT SELECT ON public.contract_rate_arrears TO authenticated;
DROP POLICY IF EXISTS contract_rate_arrears_read ON public.contract_rate_arrears;
CREATE POLICY contract_rate_arrears_read ON public.contract_rate_arrears FOR SELECT TO authenticated
  USING (public.current_user_module_access('invoice', 'view') OR public.current_user_module_access('contracts', 'view'));
DROP TRIGGER IF EXISTS zz_audit ON public.contract_rate_arrears;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.contract_rate_arrears
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');

-- 4 ── workflow (editable in Workflow Manager) ---------------------------------------------------
INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path, is_active)
VALUES ('contract_rate_backdate', 'Rate change in a closed month',
  'A contract rate change that starts in a month already invoiced or paid. On approval the closed months keep their amounts, the new rate starts from the first open month, and the difference for the closed months becomes arrears to add to a later invoice.',
  'contract_resource', '/admin/approvals', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
SELECT d.id, 1, 'leadership', 'Leadership approval', 'Check the reason, the proof and the arrears amount.', 'leadership', ARRAY['leadership'], 'Approve rate change'
FROM public.workflow_definitions d
WHERE d.key = 'contract_rate_backdate'
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

-- 5 ── send a closed-month rate change for approval ------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_closed_month_rate_change(
  _revision_id uuid, _from date, _to date, _reason text, _proof_path text, _arrears jsonb, _label text DEFAULT '')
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
  -- A later approved rate inside the window would be overwritten: those must be handled first.
  SELECT min(effective_from) INTO next_from FROM contract_rate_revisions
   WHERE resource_id = rev.resource_id AND status IN ('approved', 'expired') AND effective_from IS NOT NULL AND effective_from > _from;
  IF next_from IS NOT NULL AND next_from <= _to THEN
    RAISE EXCEPTION 'Another rate already starts on % — set "applicable till" to % or earlier', to_char(next_from, 'DD Mon YYYY'), to_char(next_from - 1, 'DD Mon YYYY');
  END IF;
  IF next_from IS NOT NULL AND (info ->> 'first_open')::date <= _to THEN
    RAISE EXCEPTION 'A later rate exists — the change can only cover closed months here (till % at most)', to_char((info ->> 'first_open')::date - 1, 'DD Mon YYYY');
  END IF;
  IF jsonb_typeof(coalesce(_arrears, 'null'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Arrears calculation missing'; END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(_arrears) LOOP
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
      'rate', jsonb_build_object('gross', rev.gross, 'components', rev.components, 'benefits', rev.benefits,
        'deductions', rev.deductions, 'employer_contributions', rev.employer_contributions,
        'payroll_day_base_id', rev.payroll_day_base_id, 'billing_day_base_id', rev.billing_day_base_id,
        'shift_hours', rev.shift_hours)),
    _reason);
  RETURN req_id;
END $$;
REVOKE ALL ON FUNCTION public.request_closed_month_rate_change(uuid, date, date, text, text, jsonb, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_closed_month_rate_change(uuid, date, date, text, text, jsonb, text) TO authenticated;

-- 6 ── apply on final approval ---------------------------------------------------------------------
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
  -- The rate the approver saw, not later edits of the draft.
  UPDATE contract_rate_revisions SET
    gross = (p -> 'rate' ->> 'gross')::numeric,
    components = p -> 'rate' -> 'components', benefits = p -> 'rate' -> 'benefits',
    deductions = p -> 'rate' -> 'deductions', employer_contributions = p -> 'rate' -> 'employer_contributions',
    payroll_day_base_id = nullif(p -> 'rate' ->> 'payroll_day_base_id', '')::uuid,
    billing_day_base_id = nullif(p -> 'rate' ->> 'billing_day_base_id', '')::uuid,
    shift_hours = (p -> 'rate' ->> 'shift_hours')::numeric,
    updated_at = now()
  WHERE id = rev.id;
  -- Closed months may have moved on since the request: start from today's first open day.
  info := public.rate_change_closed_info(rev.resource_id, (p ->> 'from')::date, _to);
  first_open := greatest((info ->> 'first_open')::date, (p ->> 'first_open')::date);
  IF first_open <= _to THEN
    PERFORM set_config('app.rate_change_request', 'on', true);
    PERFORM public.approve_contract_rate_revision(rev.id, first_open, _to);
    PERFORM set_config('app.rate_change_request', 'off', true);
  ELSE
    -- Only closed months were changed: nothing applies forward, the difference is arrears only.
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
END $$;
REVOKE ALL ON FUNCTION public.contract_rate_backdate_apply(approval_requests) FROM public, anon, authenticated;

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
        newv := newv || jsonb_build_object(k, _req.payload -> 'changes' -> k -> 'to');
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
  END IF;
END $function$;

-- 7 ── finance: add arrears to a later invoice, bill separately, or defer with a reason ---------------
CREATE OR REPLACE FUNCTION public.arrears_add_to_invoice(_id uuid, _period_start date, _period_end date)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE a contract_rate_arrears; charge uuid; lock text; n int;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access to add arrears' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM contract_rate_arrears WHERE id = _id FOR UPDATE;
  IF a.id IS NULL OR a.status <> 'pending' THEN RAISE EXCEPTION 'These arrears are no longer pending'; END IF;
  IF _period_start <= a.period_end THEN RAISE EXCEPTION 'Arrears go on a later invoice than the month they belong to'; END IF;
  lock := public.period_invoice_lock(a.unit_id, _period_start, _period_end);
  IF lock IS NOT NULL THEN RAISE EXCEPTION 'This invoice is already final (%) — add the arrears to the next one', lock; END IF;
  SELECT coalesce(max(sort_order), 0) + 1 INTO n FROM invoice_extra_charges WHERE unit_id = a.unit_id;
  INSERT INTO invoice_extra_charges (unit_id, contract_id, period_start, period_end, description, hsn_sac, quantity, rate, per_label, enabled, sort_order, calc_mode)
  VALUES (a.unit_id, a.contract_id, _period_start, _period_end,
    'Arrears for ' || to_char(a.period_start, 'DD Mon YYYY') || ' – ' || to_char(a.period_end, 'DD Mon YYYY')
      || CASE WHEN a.role_label <> '' THEN ' (' || a.role_label || ')' ELSE '' END || ' — rate revision',
    '998525', 1, a.amount, 'Lump sum', true, n, 'amount')
  RETURNING id INTO charge;
  UPDATE contract_rate_arrears SET status = 'added', extra_charge_id = charge, billed_period_start = _period_start,
    billed_period_end = _period_end, billed_by = auth.uid(), billed_at = now() WHERE id = a.id;
  RETURN charge;
END $$;

CREATE OR REPLACE FUNCTION public.arrears_remove_from_invoice(_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE a contract_rate_arrears; lock text;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM contract_rate_arrears WHERE id = _id FOR UPDATE;
  IF a.id IS NULL OR a.status = 'pending' THEN RETURN; END IF;
  IF a.status = 'added' THEN
    lock := public.period_invoice_lock(a.unit_id, a.billed_period_start, a.billed_period_end);
    IF lock IS NOT NULL THEN RAISE EXCEPTION 'Invoice % is final — reopen it first', lock; END IF;
    DELETE FROM invoice_extra_charges WHERE id = a.extra_charge_id;
  END IF;
  UPDATE contract_rate_arrears SET status = 'pending', extra_charge_id = NULL, billed_period_start = NULL,
    billed_period_end = NULL, billed_note = '', billed_by = NULL, billed_at = NULL WHERE id = a.id;
END $$;

CREATE OR REPLACE FUNCTION public.arrears_bill_separately(_id uuid, _note text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(_note), '') = '' THEN RAISE EXCEPTION 'Write the separate invoice number or a note'; END IF;
  UPDATE contract_rate_arrears SET status = 'separate', billed_note = trim(_note), billed_by = auth.uid(), billed_at = now()
   WHERE id = _id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'These arrears are no longer pending'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.arrears_defer(_ids uuid[], _period_end date, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(_reason), '') = '' THEN RAISE EXCEPTION 'Write why the arrears are not on this invoice'; END IF;
  UPDATE contract_rate_arrears
     SET deferrals = deferrals || jsonb_build_array(jsonb_build_object('invoice_period_end', _period_end, 'reason', trim(_reason), 'by', auth.uid(), 'at', now()))
   WHERE id = ANY (_ids) AND status = 'pending';
END $$;

REVOKE ALL ON FUNCTION public.arrears_add_to_invoice(uuid, date, date) FROM public, anon;
REVOKE ALL ON FUNCTION public.arrears_remove_from_invoice(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.arrears_bill_separately(uuid, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.arrears_defer(uuid[], date, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.arrears_add_to_invoice(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.arrears_remove_from_invoice(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.arrears_bill_separately(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.arrears_defer(uuid[], date, text) TO authenticated;

-- Deleting the arrears line from the invoice's extra charges puts the arrears back to pending.
CREATE OR REPLACE FUNCTION public.invoice_extra_charge_release_arrears()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  UPDATE contract_rate_arrears SET status = 'pending', extra_charge_id = NULL, billed_period_start = NULL,
    billed_period_end = NULL, billed_by = NULL, billed_at = NULL
   WHERE extra_charge_id = OLD.id AND status = 'added';
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_release_arrears ON public.invoice_extra_charges;
CREATE TRIGGER a0_release_arrears AFTER DELETE ON public.invoice_extra_charges
  FOR EACH ROW EXECUTE FUNCTION public.invoice_extra_charge_release_arrears();

-- 8 ── proof files: contract-copies bucket, rate-change-proofs/ folder ------------------------------
DROP POLICY IF EXISTS "rate change proofs read" ON storage.objects;
CREATE POLICY "rate change proofs read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'contract-copies' AND name LIKE 'rate-change-proofs/%'
         AND (public.current_user_module_access('contracts', 'view') OR public.current_user_in_workflow('contract_rate_backdate')
              OR public.current_user_sees_all_approvals()));
DROP POLICY IF EXISTS "rate change proofs write" ON storage.objects;
CREATE POLICY "rate change proofs write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'contract-copies' AND name LIKE 'rate-change-proofs/%' AND public.current_user_can_edit_contract_rates());
