-- Reopening an approved attendance, an approved payroll or a generated invoice, and undoing a client payment, needs a
-- reason and the approval of leadership / Super Admin (owner 24-Dec). Approvers are the workflow's (Workflow Manager);
-- they may do it directly, still with a reason. One approval opens everything above in order:
-- invoice -> payroll -> attendance. Payroll that is already paid is never reopened (amendment).
INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path)
SELECT 'period_reopen', 'Reopen a closed period', 'Reopen approved attendance or payroll, a generated invoice, or undo a payment', 'period', '/admin/approvals'
WHERE NOT EXISTS (SELECT 1 FROM public.workflow_definitions WHERE key = 'period_reopen');
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
SELECT d.id, 1, 'leadership', 'Leadership approval', 'Leadership or Super Admin', 'leadership', ARRAY['leadership','super_admin'], 'Approve'
  FROM public.workflow_definitions d
 WHERE d.key = 'period_reopen' AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

CREATE OR REPLACE FUNCTION public.current_user_reopens_directly()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.current_user_is_super_admin() OR EXISTS (
    SELECT 1 FROM public.workflow_step_approver_ids('period_reopen', public.approval_first_step('period_reopen')) a
     WHERE a = public.current_user_candidate_id());
$$;

-- One place that really reopens an invoice (not callable by users).
CREATE OR REPLACE FUNCTION public._reopen_final_invoice(_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE f public.final_invoices%rowtype; units jsonb;
BEGIN
  SELECT * INTO f FROM public.final_invoices WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  SELECT jsonb_agg(DISTINCT fu.unit_id) INTO units FROM public.final_invoice_units fu WHERE fu.final_invoice_id = f.id;
  IF units IS NULL THEN RAISE EXCEPTION 'Invoice % is already reopened', f.invoice_no; END IF;
  INSERT INTO public.final_invoice_reopens (final_invoice_id, invoice_no, unit_ids, period_start, period_end, part_key, snapshot, reason, reopened_by)
  VALUES (f.id, f.invoice_no, units, f.period_start, f.period_end, coalesce(f.part_key, 'main'), to_jsonb(f), btrim(_reason), auth.uid());
  DELETE FROM public.final_invoice_units WHERE final_invoice_id = f.id;
  UPDATE public.final_invoices SET reopened_at = now(), reopened_by = auth.uid(), reopen_reason = btrim(_reason),
         reopen_count = reopen_count + 1, updated_at = now() WHERE id = f.id;
  RETURN f.invoice_no;
END $$;

CREATE OR REPLACE FUNCTION public.reopen_final_invoice(_final_invoice_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.current_user_reopens_directly() THEN
    RAISE EXCEPTION 'Reopening an invoice needs leadership approval. Use "Ask to reopen".' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Enter a reason for reopening this invoice'; END IF;
  RETURN public._reopen_final_invoice(_final_invoice_id, _reason);
END $$;

CREATE OR REPLACE FUNCTION public.period_reopen_apply(_req public.approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t text := _req.payload->>'target'; uid uuid := (_req.payload->>'unit_id')::uuid;
        s date := (_req.payload->>'period_start')::date; e date := (_req.payload->>'period_end')::date; f record;
BEGIN
  PERFORM set_config('app.period_reopen', 'on', true);
  IF t = 'payment' THEN
    DELETE FROM public.invoice_payments WHERE id = (_req.payload->>'payment_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'This payment is already removed'; END IF;
  ELSE
    IF t IN ('payroll', 'attendance') AND EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.unit_id = uid AND r.period_start = s
         AND r.period_end = e AND r.payroll_status = 'processed') THEN
      RAISE EXCEPTION 'Payroll for this period is already paid. Use an amendment instead of reopening.';
    END IF;
    FOR f IN SELECT DISTINCT fu.final_invoice_id AS id FROM public.final_invoice_units fu
              WHERE fu.unit_id = uid AND fu.period_start <= e AND fu.period_end >= s
                AND (t <> 'invoice' OR _req.payload->>'final_invoice_id' IS NULL OR fu.final_invoice_id = (_req.payload->>'final_invoice_id')::uuid) LOOP
      PERFORM public._reopen_final_invoice(f.id, _req.reason);
    END LOOP;
    IF t IN ('payroll', 'attendance') THEN
      UPDATE public.payroll_runs SET status = 'draft', submitted_at = NULL, submitted_by = NULL, approved_at = NULL, approved_by = NULL,
             rejection_reason = NULL, updated_at = now()
       WHERE unit_id = uid AND period_start = s AND period_end = e AND status <> 'draft';
    END IF;
    IF t = 'attendance' THEN
      UPDATE public.attendance_sheets SET status = 'draft', rejection_reason = '', review_proof_url = NULL, updated_at = now()
       WHERE unit_id = uid AND period_start = s AND period_end = e AND status = 'approved';
    END IF;
  END IF;
  PERFORM set_config('app.period_reopen', 'off', true);
END $$;

-- Ask (or, for an approver, do it at once). Returns 'done' or 'requested'.
CREATE OR REPLACE FUNCTION public.period_reopen_request(_target text, _unit uuid, _start date, _end date, _reason text, _payment uuid DEFAULT NULL, _invoice uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE u public.units; p public.invoice_payments; inv text; title text; pl jsonb; ent uuid; rid uuid; r public.approval_requests; me uuid := public.current_user_candidate_id();
BEGIN
  IF _target NOT IN ('attendance', 'payroll', 'invoice', 'payment') THEN RAISE EXCEPTION 'Unknown request'; END IF;
  IF length(btrim(coalesce(_reason, ''))) < 5 THEN RAISE EXCEPTION 'Write the reason first'; END IF;
  IF NOT coalesce(public.current_user_module_access(CASE WHEN _target = 'payment' THEN 'invoice' ELSE _target END, 'edit'), false)
     AND NOT public.current_user_reopens_directly() THEN
    RAISE EXCEPTION 'You do not have access to change this %', _target USING ERRCODE = '42501';
  END IF;
  IF _target = 'payment' THEN
    SELECT * INTO p FROM public.invoice_payments WHERE id = _payment;
    IF p.id IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
    inv := coalesce((SELECT invoice_no FROM public.final_invoices WHERE id = p.final_invoice_id), (SELECT invoice_no FROM public.arrears_invoices WHERE id = p.arrears_invoice_id));
    _unit := coalesce(_unit, p.unit_id); ent := p.id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.units x WHERE x.id = _unit) THEN RAISE EXCEPTION 'Site not found'; END IF;
    IF _target <> 'payment' AND NOT public.current_user_reopens_directly()
       AND NOT (coalesce(public.current_user_office_all_sites(), false) OR _unit = ANY (coalesce(public.current_user_unit_ids(), '{}'))) THEN
      RAISE EXCEPTION 'This is not one of your sites' USING ERRCODE = '42501';
    END IF;
    inv := public.period_invoice_lock(_unit, _start, _end); ent := _unit;
    -- A state-wise invoice opens alone; from the site page every part of the site's invoice opens together.
    IF _target = 'invoice' AND _invoice IS NOT NULL THEN
      SELECT f.invoice_no INTO inv FROM public.final_invoices f JOIN public.final_invoice_units fu ON fu.final_invoice_id = f.id AND fu.unit_id = _unit WHERE f.id = _invoice LIMIT 1;
      ent := _invoice;
    END IF;
    IF _target = 'invoice' AND inv IS NULL THEN RAISE EXCEPTION 'There is no generated invoice to reopen'; END IF;
    IF _target = 'payroll' AND NOT EXISTS (SELECT 1 FROM public.payroll_runs x WHERE x.unit_id = _unit AND x.period_start = _start AND x.period_end = _end AND x.status <> 'draft') THEN
      RAISE EXCEPTION 'This payroll is already open';
    END IF;
    IF _target = 'attendance' AND NOT EXISTS (SELECT 1 FROM public.attendance_sheets x WHERE x.unit_id = _unit AND x.period_start = _start AND x.period_end = _end AND x.status = 'approved') THEN
      RAISE EXCEPTION 'This attendance is not approved, so it is already open';
    END IF;
    IF _target IN ('payroll', 'attendance') AND EXISTS (SELECT 1 FROM public.payroll_runs x WHERE x.unit_id = _unit AND x.period_start = _start AND x.period_end = _end AND x.payroll_status = 'processed') THEN
      RAISE EXCEPTION 'Payroll for this period is already paid. Use an amendment instead of reopening.';
    END IF;
  END IF;
  SELECT * INTO u FROM public.units WHERE id = _unit;
  pl := jsonb_strip_nulls(jsonb_build_object('target', _target, 'unit_id', _unit, 'unit_code', u.code, 'unit_name', u.name,
        'period_start', _start, 'period_end', _end, 'invoice_no', inv, 'payment_id', p.id, 'final_invoice_id', coalesce(p.final_invoice_id, CASE WHEN _target = 'invoice' THEN _invoice END),
        'amount', p.amount, 'tds', p.tds, 'received_on', p.received_on, 'reference', p.reference, 'proof_path', p.proof_path));
  title := CASE _target WHEN 'payment' THEN 'Undo payment' ELSE 'Reopen ' || _target END || ' · ' || coalesce(u.code || ' ' || u.name, 'client') || coalesce(' · ' || inv, '');
  PERFORM pg_advisory_xact_lock(hashtextextended('period_reopen' || ent::text || _target, 0));
  IF public.current_user_reopens_directly() THEN
    INSERT INTO public.approval_requests (workflow_key, entity_type, entity_id, title, payload, reason, requested_by, status, current_step, decided_by, decision_note, decided_at)
    VALUES ('period_reopen', 'period', ent, title, pl, btrim(_reason), me, 'approved', public.approval_first_step('period_reopen'), me, 'Done directly by an approver', now()) RETURNING * INTO r;
    INSERT INTO public.approval_request_events (request_id, actor_id, step_order, action, note) VALUES (r.id, me, r.current_step, 'approved', btrim(_reason));
    PERFORM public.period_reopen_apply(r);
    RETURN 'done';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.workflow_key = 'period_reopen' AND a.status = 'pending' AND a.entity_id = ent
       AND a.payload->>'target' = _target AND a.payload->>'period_start' IS NOT DISTINCT FROM _start::text) THEN
    RAISE EXCEPTION 'A request is already waiting for leadership';
  END IF;
  rid := public.approval_create('period_reopen', 'period', ent, title, pl, btrim(_reason));
  RETURN 'requested';
END $$;

-- What the pages need: may I do it directly, and what is already waiting.
CREATE OR REPLACE FUNCTION public.period_reopen_state(_unit uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN NOT coalesce(public.current_user_is_backoffice(), false) THEN '{"direct":false,"pending":[]}'::jsonb ELSE
    jsonb_build_object('direct', public.current_user_reopens_directly(), 'pending', coalesce((
      SELECT jsonb_agg(jsonb_build_object('target', a.payload->>'target', 'payment_id', a.payload->>'payment_id', 'invoice_id', a.payload->>'final_invoice_id',
        'start', a.payload->>'period_start', 'end', a.payload->>'period_end', 'by', c.full_name, 'at', a.created_at))
        FROM public.approval_requests a LEFT JOIN public.candidates c ON c.id = a.requested_by
       WHERE a.workflow_key = 'period_reopen' AND a.status = 'pending' AND a.payload->>'unit_id' = _unit::text), '[]'::jsonb)) END;
$$;

-- The database refuses every other way back.
CREATE OR REPLACE FUNCTION public.guard_period_reopen()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(current_setting('app.period_reopen', true), '') = 'on' THEN RETURN NEW; END IF;
  IF OLD.status = 'approved' AND NEW.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'This is approved. Use "Ask to reopen" and give a reason; leadership decides.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a3_attendance_sheet_reopen_gate ON public.attendance_sheets;
CREATE TRIGGER a3_attendance_sheet_reopen_gate BEFORE UPDATE OF status ON public.attendance_sheets FOR EACH ROW EXECUTE FUNCTION public.guard_period_reopen();
DROP TRIGGER IF EXISTS a3_payroll_run_reopen_gate ON public.payroll_runs;
CREATE TRIGGER a3_payroll_run_reopen_gate BEFORE UPDATE OF status ON public.payroll_runs FOR EACH ROW EXECUTE FUNCTION public.guard_period_reopen();

CREATE OR REPLACE FUNCTION public.invoice_payment_delete(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  RAISE EXCEPTION 'A saved payment is undone only with a reason and leadership approval. Refresh the page and use "Undo".' USING ERRCODE = '42501';
END $$;

-- Hook into the approval engine; for this workflow only leadership / Super Admin decide (not the admin role).
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.approval_apply(public.approval_requests)'::regprocedure);
  IF position('period_reopen' IN d) = 0 THEN
    n := replace(d, $a$  ELSIF _req.workflow_key IN ('contract_rate_revision_access'$a$, $a$  ELSIF _req.workflow_key = 'period_reopen' THEN
    PERFORM public.period_reopen_apply(_req);
  ELSIF _req.workflow_key IN ('contract_rate_revision_access'$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_apply not patched'; END IF;
    EXECUTE n;
  END IF;
  d := pg_get_functiondef('public.approval_decide(uuid,text,text)'::regprocedure);
  IF position('period_reopen' IN d) = 0 THEN
    n := replace(d, $a$  IF _decision = 'cancel' THEN$a$, $a$  IF r.workflow_key = 'period_reopen' THEN sa := public.current_user_is_super_admin(); END IF;
  IF _decision = 'cancel' THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_decide not patched'; END IF;
    EXECUTE n;
  END IF;
  d := pg_get_functiondef('public.guard_attendance_sheet_actions()'::regprocedure);
  IF position('period_reopen' IN d) = 0 THEN
    n := replace(d, 'IF auth.uid() IS NULL OR', $a$IF auth.uid() IS NULL OR coalesce(current_setting('app.period_reopen', true), '') = 'on' OR$a$);
    IF n = d THEN RAISE EXCEPTION 'guard_attendance_sheet_actions not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;

REVOKE ALL ON FUNCTION public._reopen_final_invoice(uuid, text), public.period_reopen_apply(public.approval_requests), public.guard_period_reopen() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.current_user_reopens_directly(), public.period_reopen_request(text, uuid, date, date, text, uuid, uuid), public.period_reopen_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_reopens_directly(), public.period_reopen_request(text, uuid, date, date, text, uuid, uuid), public.period_reopen_state(uuid) TO authenticated;
