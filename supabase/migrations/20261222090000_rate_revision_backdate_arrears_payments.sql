-- Rate revision journey, end to end (owner 22-Dec):
--  1. Backdated revisions: the client may ask for a start date in a month already invoiced / paid.
--     The rep's browser works out the arrears with the invoice + payroll engines when sending to
--     leadership (frozen on the revision); on approval the new rate starts on the first open day and
--     the closed days become client arrears (contract_rate_arrears) and staff arrears
--     (employee_pay_arrears) — closed months keep their amounts.
--  2. Arrears are settled ONE way each: client arrears → "arrears invoice now" (own number series,
--     printable) or "add to the next invoice"; staff arrears → "pay separately now" (existing
--     mark-paid) or "add to the next payroll" (an Arrears addition on the next open payroll).
--     Choosing one way locks the other (status).
--  3. Invoice payments: proof of the client's payment against a final invoice or an arrears invoice
--     closes the loop ("Paid — complete").
--  4. rate_revision_board() feeds the dashboard card; my_pending_items gets the rep's next step and
--     arrears waiting for a decision.

-- ── 1. Columns ───────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.crm_rate_revisions
  ADD COLUMN IF NOT EXISTS arrears jsonb,
  ADD COLUMN IF NOT EXISTS first_open date;

ALTER TABLE public.employee_pay_arrears
  ADD COLUMN IF NOT EXISTS addition_id uuid,
  ADD COLUMN IF NOT EXISTS added_period_start date,
  ADD COLUMN IF NOT EXISTS added_period_end date;
ALTER TABLE public.employee_pay_arrears DROP CONSTRAINT IF EXISTS employee_pay_arrears_status_check;
ALTER TABLE public.employee_pay_arrears ADD CONSTRAINT employee_pay_arrears_status_check
  CHECK (status IN ('pending', 'paid', 'added'));

-- ── 2. Arrears invoices (own series ARR/<FY>/0001) ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.arrears_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no text NOT NULL UNIQUE,
  fiscal_year text NOT NULL,
  sequence integer NOT NULL,
  unit_id uuid NOT NULL REFERENCES public.units(id),
  contract_id uuid REFERENCES public.client_contracts(id),
  invoice_date date NOT NULL,
  taxable numeric(14,2) NOT NULL,
  cgst numeric(14,2) NOT NULL DEFAULT 0,
  sgst numeric(14,2) NOT NULL DEFAULT 0,
  igst numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  rounding numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL,
  intra_state boolean NOT NULL,
  gst_enabled boolean NOT NULL,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'cancelled')),
  cancel_reason text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  UNIQUE (fiscal_year, sequence)
);
CREATE INDEX IF NOT EXISTS arrears_invoices_unit_idx ON public.arrears_invoices (unit_id, status);
ALTER TABLE public.arrears_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arrears_invoices FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.arrears_invoices FROM authenticated;
GRANT SELECT ON public.arrears_invoices TO authenticated;
DROP POLICY IF EXISTS arrears_invoices_read ON public.arrears_invoices;
CREATE POLICY arrears_invoices_read ON public.arrears_invoices FOR SELECT TO authenticated
  USING (public.current_user_module_access('invoice', 'view'));
DROP TRIGGER IF EXISTS zz_audit ON public.arrears_invoices;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.arrears_invoices
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');

ALTER TABLE public.contract_rate_arrears
  ADD COLUMN IF NOT EXISTS arrears_invoice_id uuid REFERENCES public.arrears_invoices(id);

-- ── 3. Invoice payments ──────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  final_invoice_id uuid REFERENCES public.final_invoices(id) ON DELETE CASCADE,
  arrears_invoice_id uuid REFERENCES public.arrears_invoices(id) ON DELETE CASCADE,
  unit_id uuid REFERENCES public.units(id),
  received_on date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  tds numeric(14,2) NOT NULL DEFAULT 0 CHECK (tds >= 0),
  reference text NOT NULL DEFAULT '',
  proof_path text NOT NULL,
  closes_invoice boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(final_invoice_id, arrears_invoice_id) = 1)
);
CREATE INDEX IF NOT EXISTS invoice_payments_final_idx ON public.invoice_payments (final_invoice_id);
CREATE INDEX IF NOT EXISTS invoice_payments_arrears_idx ON public.invoice_payments (arrears_invoice_id);
ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_payments FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.invoice_payments FROM authenticated;
GRANT SELECT ON public.invoice_payments TO authenticated;
DROP POLICY IF EXISTS invoice_payments_read ON public.invoice_payments;
CREATE POLICY invoice_payments_read ON public.invoice_payments FOR SELECT TO authenticated
  USING (public.current_user_module_access('invoice', 'view'));
DROP TRIGGER IF EXISTS zz_audit ON public.invoice_payments;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.invoice_payments
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('invoice-payments', 'invoice-payments', false, 20971520)
ON CONFLICT (id) DO UPDATE SET public = false;
DROP POLICY IF EXISTS "invoice payments upload" ON storage.objects;
CREATE POLICY "invoice payments upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'invoice-payments' AND public.current_user_module_access('invoice', 'edit'));
DROP POLICY IF EXISTS "invoice payments read" ON storage.objects;
CREATE POLICY "invoice payments read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'invoice-payments' AND public.current_user_module_access('invoice', 'view'));
DROP POLICY IF EXISTS "invoice payments delete" ON storage.objects;
CREATE POLICY "invoice payments delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'invoice-payments' AND public.current_user_module_access('invoice', 'edit'));

-- ── 4. Closed-month check for a whole contract (the send wizard's date note) ───────────────────
CREATE OR REPLACE FUNCTION public.crm_contract_closed_info(_contract uuid, _from date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE rid uuid;
BEGIN
  IF NOT (public.current_user_sales_sees_clients() OR public.current_user_module_access('contracts', 'view')) THEN
    RAISE EXCEPTION 'You cannot see this contract' USING ERRCODE = '42501';
  END IF;
  IF _from IS NULL THEN RETURN jsonb_build_object('closed', false); END IF;
  SELECT id INTO rid FROM public.contract_resources WHERE contract_id = _contract ORDER BY created_at LIMIT 1;
  IF rid IS NULL THEN RETURN jsonb_build_object('closed', false); END IF;
  RETURN public.rate_change_closed_info(rid, _from, NULL);
END $$;
REVOKE ALL ON FUNCTION public.crm_contract_closed_info(uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_contract_closed_info(uuid, date) TO authenticated;

-- ── 5. Send to leadership, with frozen arrears and the comparison ──────────────────────────────
-- _arrears: [{resource_id, label, first_open, lines:[{period_start,period_end,old_amount,new_amount,amount}],
--             pay_lines:[PayArrearsLine]}] — required for every drafted role whose start date is closed.
-- _compare: [{role, quantity, current, revised, rows:[...]}] — what leadership reads side by side.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_submit(_id uuid, _arrears jsonb, _compare jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rr public.crm_rate_revisions := public._crm_rr_mine(_id, ARRAY['accepted','changes']);
  c public.client_contracts; un public.units; rid uuid; lines jsonb; v record; info jsonb; a jsonb; l jsonb;
  closed_any boolean := false; fo date; client_total numeric := 0; staff_total numeric := 0; staff_net numeric := 0;
  staff_people int := 0; arr jsonb := '[]'::jsonb;
BEGIN
  IF rr.effective_from IS NULL OR rr.round = 0 THEN RAISE EXCEPTION 'Send the revised rates to the client first'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  FOR v IN SELECT id, resource_id FROM public.contract_rate_revisions WHERE contract_id = rr.contract_id AND status = 'new_rate' LOOP
    info := public.rate_change_closed_info(v.resource_id, rr.effective_from, coalesce(c.end_date, date '2099-12-31'));
    IF NOT (info ->> 'closed')::boolean THEN CONTINUE; END IF;
    closed_any := true;
    fo := (info ->> 'first_open')::date;
    SELECT e INTO a FROM jsonb_array_elements(coalesce(_arrears, '[]'::jsonb)) e WHERE e ->> 'resource_id' = v.resource_id::text LIMIT 1;
    IF a IS NULL THEN
      RAISE EXCEPTION 'The start date % is in a closed month (%) — the arrears must be worked out first. Reload the page and press Send to leadership again.',
        to_char(rr.effective_from, 'DD Mon YYYY'), replace(info ->> 'reason', 'Closed month: ', '');
    END IF;
    IF (a ->> 'first_open')::date IS DISTINCT FROM fo THEN
      RAISE EXCEPTION 'Another month was closed meanwhile — reload the page and send again so the arrears are worked out again';
    END IF;
    IF jsonb_typeof(a -> 'lines') <> 'array' OR jsonb_typeof(a -> 'pay_lines') <> 'array' THEN
      RAISE EXCEPTION 'Arrears calculation missing';
    END IF;
    FOR l IN SELECT * FROM jsonb_array_elements(a -> 'lines') UNION ALL SELECT * FROM jsonb_array_elements(a -> 'pay_lines') LOOP
      IF (l ->> 'period_end')::date < rr.effective_from OR (l ->> 'period_start')::date >= fo THEN
        RAISE EXCEPTION 'Arrears period % is outside the closed months', l ->> 'period_start';
      END IF;
    END LOOP;
    client_total := client_total + (SELECT coalesce(sum((x ->> 'amount')::numeric), 0) FROM jsonb_array_elements(a -> 'lines') x);
    staff_total := staff_total + (SELECT coalesce(sum((x ->> 'amount')::numeric), 0) FROM jsonb_array_elements(a -> 'pay_lines') x WHERE (x ->> 'amount')::numeric > 0);
    staff_net := staff_net + (SELECT coalesce(sum((x ->> 'net')::numeric), 0) FROM jsonb_array_elements(a -> 'pay_lines') x WHERE (x ->> 'amount')::numeric > 0);
    arr := arr || jsonb_build_array(a || jsonb_build_object('revision_id', v.id));
  END LOOP;
  IF closed_any THEN
    SELECT count(DISTINCT x ->> 'candidate_id') INTO staff_people
      FROM jsonb_array_elements(arr) e, jsonb_array_elements(e -> 'pay_lines') x WHERE (x ->> 'amount')::numeric > 0;
  END IF;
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
                       'sent_to', rr.sent_to, 'comparison_path', rr.comparison_path, 'notice_files', rr.notice_files, 'roles', lines,
                       'compare', coalesce(_compare, '[]'::jsonb),
                       'backdated', closed_any, 'first_open', fo,
                       'arrears_total', round(client_total, 2), 'pay_arrears_total', round(staff_total, 2),
                       'pay_arrears_net', round(staff_net, 2), 'pay_arrears_people', staff_people,
                       'arrears_lines', (SELECT coalesce(jsonb_agg(x || jsonb_build_object('role', e ->> 'label')), '[]'::jsonb)
                                           FROM jsonb_array_elements(arr) e, jsonb_array_elements(e -> 'lines') x)),
    rr.reason);
  UPDATE public.crm_rate_revisions SET status = 'submitted', approval_request_id = rid,
    arrears = CASE WHEN closed_any THEN arr ELSE NULL END, first_open = CASE WHEN closed_any THEN fo ELSE NULL END
   WHERE id = _id;
  PERFORM public._crm_rr_log(_id, CASE WHEN rr.status = 'changes' THEN 'Changed as the client asked — sent to leadership for approval'
                                       ELSE 'Sent to leadership for approval' END,
    CASE WHEN closed_any THEN 'Backdated: new rate from ' || to_char(fo, 'DD Mon YYYY') || ', arrears ₹' || round(client_total, 2) || ' (client), ₹' || round(staff_total, 2) || ' (staff)' ELSE '' END);
  RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_submit(uuid, jsonb, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_rate_revision_submit(uuid, jsonb, jsonb) TO authenticated;

-- Old one-argument call (pages still open on the previous version): same rules, no arrears.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_submit(_id uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.crm_rate_revision_submit(_id, NULL::jsonb, NULL::jsonb);
$$;

-- ── 6. Approval: open months get the new rate, closed days become arrears ─────────────────────
CREATE OR REPLACE FUNCTION public.crm_rate_revision_apply(_req approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rr public.crm_rate_revisions; c public.client_contracts; un public.units; v record; till date; uid uuid;
  info jsonb; a jsonb; l jsonb; fo date; starts date := NULL; client_total numeric := 0; staff_total numeric := 0;
  who uuid; msg text; lnk text;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _req.entity_id FOR UPDATE;
  IF rr.id IS NULL THEN RETURN; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = rr.contract_id;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  IF _req.workflow_key = 'contract_rate_revision_access' THEN
    IF rr.status = 'asked' THEN
      UPDATE public.crm_rate_revisions SET status = 'drafting' WHERE id = rr.id;
      PERFORM public._crm_rr_log(rr.id, 'Leadership allowed the revision — draft the revised rates', '');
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
    info := public.rate_change_closed_info(v.resource_id, rr.effective_from, till);
    IF NOT (info ->> 'closed')::boolean THEN
      PERFORM public.approve_contract_rate_revision(v.id, rr.effective_from, till);
      starts := least(coalesce(starts, rr.effective_from), rr.effective_from);
      CONTINUE;
    END IF;
    fo := (info ->> 'first_open')::date;
    SELECT e INTO a FROM jsonb_array_elements(coalesce(rr.arrears, '[]'::jsonb)) e WHERE e ->> 'resource_id' = v.resource_id::text LIMIT 1;
    IF a IS NULL OR (a ->> 'first_open')::date IS DISTINCT FROM fo THEN
      RAISE EXCEPTION 'Since this was sent, another month was closed (%) — send it back so the arrears are worked out again',
        replace(info ->> 'reason', 'Closed month: ', '');
    END IF;
    IF fo <= till THEN
      PERFORM public.approve_contract_rate_revision(v.id, fo, till);
      starts := least(coalesce(starts, fo), fo);
    ELSE
      UPDATE public.contract_rate_revisions SET status = 'discarded', updated_at = now() WHERE id = v.id;
    END IF;
    FOR l IN SELECT * FROM jsonb_array_elements(coalesce(a -> 'lines', '[]'::jsonb)) LOOP
      IF coalesce((l ->> 'amount')::numeric, 0) = 0 THEN CONTINUE; END IF;
      INSERT INTO public.contract_rate_arrears (request_id, contract_id, resource_id, unit_id, role_label, period_start, period_end,
        old_amount, new_amount, amount, reason)
      VALUES (_req.id, rr.contract_id, v.resource_id, c.unit_id, coalesce(a ->> 'label', ''),
        (l ->> 'period_start')::date, (l ->> 'period_end')::date,
        coalesce((l ->> 'old_amount')::numeric, 0), coalesce((l ->> 'new_amount')::numeric, 0), (l ->> 'amount')::numeric,
        coalesce(rr.reason, ''));
      client_total := client_total + (l ->> 'amount')::numeric;
    END LOOP;
    FOR l IN SELECT * FROM jsonb_array_elements(coalesce(a -> 'pay_lines', '[]'::jsonb)) LOOP
      IF coalesce((l ->> 'amount')::numeric, 0) <= 0 THEN CONTINUE; END IF;
      INSERT INTO public.employee_pay_arrears (request_id, contract_id, resource_id, unit_id, candidate_id, employee_code, full_name,
        role_label, period_start, period_end, old_gross, new_gross, amount, deductions, net, employer, heads, reason)
      VALUES (_req.id, rr.contract_id, v.resource_id, c.unit_id, (l ->> 'candidate_id')::uuid,
        coalesce(l ->> 'employee_code', ''), coalesce(l ->> 'full_name', ''), coalesce(a ->> 'label', ''),
        (l ->> 'period_start')::date, (l ->> 'period_end')::date,
        coalesce((l ->> 'old_gross')::numeric, 0), coalesce((l ->> 'new_gross')::numeric, 0), (l ->> 'amount')::numeric,
        coalesce((l ->> 'deductions')::numeric, 0), coalesce((l ->> 'net')::numeric, 0), coalesce((l ->> 'employer')::numeric, 0),
        coalesce(l -> 'heads', '[]'::jsonb), coalesce(rr.reason, ''));
      staff_total := staff_total + (l ->> 'amount')::numeric;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.rate_change_request', 'off', true);
  UPDATE public.crm_rate_revisions SET status = 'approved' WHERE id = rr.id;
  PERFORM public._crm_rr_log(rr.id, 'Leadership approved — revised rates start ' || to_char(coalesce(starts, rr.effective_from), 'DD Mon YYYY'),
    CASE WHEN client_total <> 0 OR staff_total <> 0
         THEN 'Arrears for the closed days: client ₹' || round(client_total, 2) || ', staff ₹' || round(staff_total, 2) ELSE '' END);

  -- Tell the rep and everyone they kept informed (leadership + invoice team by default).
  msg := 'The revised rates apply from ' || to_char(coalesce(starts, rr.effective_from), 'DD Mon YYYY') || '.'
    || CASE WHEN client_total <> 0 OR staff_total <> 0
            THEN ' Arrears for the closed days — client ₹' || to_char(round(client_total, 2), 'FM99,99,99,990.00')
                 || ', staff ₹' || to_char(round(staff_total, 2), 'FM99,99,99,990.00')
                 || '. Choose: bill / pay now, or add to the next invoice / payroll.'
            ELSE '' END;
  lnk := CASE WHEN client_total <> 0 OR staff_total <> 0 THEN '/admin/dashboard?arrears=' || c.unit_id
              ELSE '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id END;
  FOR who IN SELECT DISTINCT x FROM unnest(array_append(coalesce(rr.notify_ids, '{}'::uuid[]), rr.created_by)) x WHERE x IS NOT NULL LOOP
    uid := public.get_user_id_by_candidate(who);
    IF uid IS NULL OR uid IS NOT DISTINCT FROM auth.uid() THEN CONTINUE; END IF;
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    VALUES (uid, auth.uid(), 'revised_rates:approved',
      'Revised rates approved · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
      msg, lnk, 'crm_rate_revision', rr.id::text);
  END LOOP;
END $$;

-- ── 7. Client arrears: add to the next invoice (no period to pick) ────────────────────────────
CREATE OR REPLACE FUNCTION public.arrears_next_invoice_period(_unit uuid, _after date)
RETURNS TABLE(period_start date, period_end date) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    SELECT greatest(coalesce((SELECT max(f.period_end) FROM public.final_invoice_units f WHERE f.unit_id = _unit), _after), _after) + 1 AS d
  )
  SELECT s.d, ((s.d + interval '1 month')::date - 1) FROM s;
$$;
REVOKE ALL ON FUNCTION public.arrears_next_invoice_period(uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.arrears_next_invoice_period(uuid, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.arrears_add_to_next_invoice(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.contract_rate_arrears; p record; n integer := 0;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access to add arrears' USING ERRCODE = '42501';
  END IF;
  FOR a IN SELECT * FROM public.contract_rate_arrears WHERE id = ANY (_ids) ORDER BY period_start LOOP
    IF a.status <> 'pending' THEN RAISE EXCEPTION 'Arrears for % are already settled another way', to_char(a.period_start, 'Mon YYYY'); END IF;
    SELECT * INTO p FROM public.arrears_next_invoice_period(a.unit_id, a.period_end);
    PERFORM public.arrears_add_to_invoice(a.id, p.period_start, p.period_end);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.arrears_add_to_next_invoice(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.arrears_add_to_next_invoice(uuid[]) TO authenticated;

-- ── 8. Client arrears: an arrears invoice now ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.arrears_make_invoice(_ids uuid[], _intra_state boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE unit uuid; contract uuid; taxable numeric; gst_on boolean; round_on boolean; cg numeric := 0; sg numeric := 0; ig numeric := 0;
  tax numeric; grand numeric; rnd numeric := 0; fy text; seq int; d date := (now() AT TIME ZONE 'Asia/Kolkata')::date; inv uuid; no text; cnt int;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access to make an arrears invoice' USING ERRCODE = '42501';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN RAISE EXCEPTION 'Pick the arrears to bill'; END IF;
  PERFORM 1 FROM public.contract_rate_arrears WHERE id = ANY (_ids) FOR UPDATE;
  SELECT count(*), min(unit_id::text)::uuid, count(DISTINCT unit_id) INTO cnt, unit, seq FROM public.contract_rate_arrears WHERE id = ANY (_ids);
  IF cnt <> cardinality(_ids) THEN RAISE EXCEPTION 'Some arrears were not found'; END IF;
  IF seq <> 1 THEN RAISE EXCEPTION 'An arrears invoice is for one client site'; END IF;
  IF EXISTS (SELECT 1 FROM public.contract_rate_arrears WHERE id = ANY (_ids) AND status <> 'pending') THEN
    RAISE EXCEPTION 'Some of these arrears are already settled another way';
  END IF;
  SELECT contract_id INTO contract FROM public.contract_rate_arrears WHERE id = ANY (_ids) ORDER BY period_end DESC LIMIT 1;
  SELECT round(sum(amount), 2) INTO taxable FROM public.contract_rate_arrears WHERE id = ANY (_ids);
  IF taxable <= 0 THEN RAISE EXCEPTION 'These arrears add up to ₹% — nothing to bill', taxable; END IF;
  SELECT coalesce(gst_option, '') <> 'none' INTO gst_on FROM public.client_contracts WHERE id = contract;
  gst_on := coalesce(gst_on, true);
  round_on := EXISTS (SELECT 1 FROM public.contract_resources WHERE contract_id = contract AND round_off_final IS TRUE)
           OR EXISTS (SELECT 1 FROM public.contract_rate_revisions WHERE contract_id = contract AND round_off_final IS TRUE AND status IN ('approved', 'expired'));
  IF gst_on AND _intra_state THEN cg := round(taxable * 0.09, 2); sg := round(taxable * 0.09, 2);
  ELSIF gst_on THEN ig := round(taxable * 0.18, 2); END IF;
  tax := cg + sg + ig;
  grand := round(taxable + tax, 2);
  IF round_on THEN rnd := round(grand) - grand; grand := round(grand); END IF;
  fy := CASE WHEN extract(month FROM d) >= 4 THEN to_char(d, 'YYYY') || '-' || to_char((d + interval '1 year'), 'YY')
             ELSE to_char((d - interval '1 year'), 'YYYY') || '-' || to_char(d, 'YY') END;
  PERFORM pg_advisory_xact_lock(hashtext('arrears_invoice_no:' || fy));
  SELECT coalesce(max(sequence), 0) + 1 INTO seq FROM public.arrears_invoices WHERE fiscal_year = fy;
  no := 'ARR/' || fy || '/' || lpad(seq::text, 4, '0');
  INSERT INTO public.arrears_invoices (invoice_no, fiscal_year, sequence, unit_id, contract_id, invoice_date, taxable, cgst, sgst, igst,
    tax_total, rounding, total, intra_state, gst_enabled, lines)
  SELECT no, fy, seq, unit, contract, d, taxable, cg, sg, ig, tax, rnd, grand, _intra_state, gst_on,
    jsonb_agg(jsonb_build_object('id', a.id, 'period_start', a.period_start, 'period_end', a.period_end, 'role', a.role_label,
      'old_amount', a.old_amount, 'new_amount', a.new_amount, 'amount', a.amount, 'reason', a.reason) ORDER BY a.period_start, a.role_label)
  FROM public.contract_rate_arrears a WHERE a.id = ANY (_ids)
  RETURNING id INTO inv;
  UPDATE public.contract_rate_arrears SET status = 'separate', arrears_invoice_id = inv, billed_note = no,
    billed_by = auth.uid(), billed_at = now() WHERE id = ANY (_ids);
  RETURN inv;
END $$;
REVOKE ALL ON FUNCTION public.arrears_make_invoice(uuid[], boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.arrears_make_invoice(uuid[], boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.arrears_invoice_cancel(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inv public.arrears_invoices;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(_reason), '') = '' THEN RAISE EXCEPTION 'Write why this arrears invoice is cancelled'; END IF;
  SELECT * INTO inv FROM public.arrears_invoices WHERE id = _id FOR UPDATE;
  IF inv.id IS NULL OR inv.status <> 'issued' THEN RAISE EXCEPTION 'This arrears invoice is not open'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoice_payments WHERE arrears_invoice_id = _id) THEN
    RAISE EXCEPTION 'A payment is recorded against this invoice — remove it first';
  END IF;
  UPDATE public.arrears_invoices SET status = 'cancelled', cancel_reason = trim(_reason), cancelled_by = auth.uid(), cancelled_at = now() WHERE id = _id;
  UPDATE public.contract_rate_arrears SET status = 'pending', arrears_invoice_id = NULL, billed_note = '', billed_by = NULL, billed_at = NULL
   WHERE arrears_invoice_id = _id;
END $$;
REVOKE ALL ON FUNCTION public.arrears_invoice_cancel(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.arrears_invoice_cancel(uuid, text) TO authenticated;

-- The old "bill separately" (mark only, no document) is replaced by the real arrears invoice.
CREATE OR REPLACE FUNCTION public.arrears_bill_separately(_id uuid, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Use "Arrears invoice now" — it makes the separate arrears invoice with its own number';
END $$;

-- ── 9. Staff arrears: add to the next payroll ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pay_arrears_add_to_next_payroll(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.employee_pay_arrears; s date; e date; add_id uuid; n integer := 0;
  arrears_type uuid := (SELECT id FROM public.addition_types WHERE code = 'arrears' LIMIT 1);
BEGIN
  IF NOT (public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit')) THEN
    RAISE EXCEPTION 'You need Payroll edit access to add arrears to payroll' USING ERRCODE = '42501';
  END IF;
  IF arrears_type IS NULL THEN RAISE EXCEPTION 'The "Arrears" addition type is missing'; END IF;
  FOR r IN SELECT * FROM public.employee_pay_arrears WHERE id = ANY (_ids) ORDER BY period_start FOR UPDATE LOOP
    IF r.status <> 'pending' THEN RAISE EXCEPTION '% — arrears for % are already settled another way', r.full_name, to_char(r.period_start, 'Mon YYYY'); END IF;
    s := greatest(coalesce((SELECT max(period_end) FROM public.payroll_runs WHERE unit_id = r.unit_id AND payroll_status = 'processed'), r.period_end), r.period_end) + 1;
    e := (s + interval '1 month')::date - 1;
    INSERT INTO public.additions (candidate_id, addition_type_id, addition_date, addition_name, calculation_type, amount, installments,
      description, status, unit_id, source_kind, source_ref, counts_for_pf, counts_for_esi)
    VALUES (r.candidate_id, arrears_type, s,
      'Arrears — rate revision ' || to_char(r.period_start, 'DD Mon') || ' – ' || to_char(r.period_end, 'DD Mon YYYY'),
      'fixed', r.amount, 1, coalesce(r.reason, ''), 'active', r.unit_id, 'rate_arrears', r.id::text,
      EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.heads, '[]'::jsonb)) h WHERE h ->> 'side' = 'deduction' AND (h ->> 'name') ~* '(pf|provident)' AND (h ->> 'amount')::numeric > 0),
      EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.heads, '[]'::jsonb)) h WHERE h ->> 'side' = 'deduction' AND (h ->> 'name') ~* 'esi' AND (h ->> 'amount')::numeric > 0))
    RETURNING id INTO add_id;
    UPDATE public.employee_pay_arrears SET status = 'added', addition_id = add_id, added_period_start = s, added_period_end = e,
      paid_note = 'Added to payroll ' || to_char(s, 'DD Mon') || ' – ' || to_char(e, 'DD Mon YYYY'), paid_by = auth.uid(), paid_at = now()
     WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pay_arrears_add_to_next_payroll(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pay_arrears_add_to_next_payroll(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.pay_arrears_remove_from_payroll(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.employee_pay_arrears; n integer := 0;
BEGIN
  IF NOT (public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit')) THEN
    RAISE EXCEPTION 'You need Payroll edit access' USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT * FROM public.employee_pay_arrears WHERE id = ANY (_ids) AND status = 'added' FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.payroll_runs WHERE unit_id = r.unit_id AND payroll_status = 'processed'
                 AND period_start <= r.added_period_end AND period_end >= r.added_period_start) THEN
      RAISE EXCEPTION 'The payroll % – % is already processed — these arrears were paid in it',
        to_char(r.added_period_start, 'DD Mon'), to_char(r.added_period_end, 'DD Mon YYYY');
    END IF;
    DELETE FROM public.additions WHERE id = r.addition_id;
    UPDATE public.employee_pay_arrears SET status = 'pending', addition_id = NULL, added_period_start = NULL, added_period_end = NULL,
      paid_note = '', paid_by = NULL, paid_at = NULL WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pay_arrears_remove_from_payroll(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pay_arrears_remove_from_payroll(uuid[]) TO authenticated;

-- ── 10. Payments ────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.invoice_payment_record(_final_invoice uuid, _arrears_invoice uuid, _received_on date,
  _amount numeric, _tds numeric, _reference text, _proof_path text, _closes boolean, _note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pid uuid; unit uuid;
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access to record a payment' USING ERRCODE = '42501';
  END IF;
  IF num_nonnulls(_final_invoice, _arrears_invoice) <> 1 THEN RAISE EXCEPTION 'Pick the invoice the payment is for'; END IF;
  IF _received_on IS NULL OR _received_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Choose the date the money was received'; END IF;
  IF coalesce(_amount, 0) <= 0 THEN RAISE EXCEPTION 'Enter the amount received'; END IF;
  IF coalesce(_tds, 0) < 0 THEN RAISE EXCEPTION 'TDS cannot be negative'; END IF;
  IF coalesce(trim(_proof_path), '') = '' OR _proof_path NOT LIKE 'payments/%' THEN RAISE EXCEPTION 'Attach the payment proof'; END IF;
  IF _final_invoice IS NOT NULL THEN
    SELECT u.unit_id INTO unit FROM public.final_invoice_units u WHERE u.final_invoice_id = _final_invoice LIMIT 1;
    IF NOT EXISTS (SELECT 1 FROM public.final_invoices WHERE id = _final_invoice) THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  ELSE
    SELECT unit_id INTO unit FROM public.arrears_invoices WHERE id = _arrears_invoice AND status = 'issued';
    IF unit IS NULL THEN RAISE EXCEPTION 'Arrears invoice not found or cancelled'; END IF;
  END IF;
  INSERT INTO public.invoice_payments (final_invoice_id, arrears_invoice_id, unit_id, received_on, amount, tds, reference, proof_path, closes_invoice, note)
  VALUES (_final_invoice, _arrears_invoice, unit, _received_on, round(_amount, 2), round(coalesce(_tds, 0), 2),
    coalesce(trim(_reference), ''), _proof_path, coalesce(_closes, false), coalesce(trim(_note), ''))
  RETURNING id INTO pid;
  RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.invoice_payment_record(uuid, uuid, date, numeric, numeric, text, text, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.invoice_payment_record(uuid, uuid, date, numeric, numeric, text, text, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.invoice_payment_delete(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.current_user_module_access('invoice', 'edit') THEN
    RAISE EXCEPTION 'You need Invoice edit access' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.invoice_payments WHERE id = _id;
END $$;
REVOKE ALL ON FUNCTION public.invoice_payment_delete(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.invoice_payment_delete(uuid) TO authenticated;

-- ── 11. Dashboard feed (reads under each table's own row security) ─────────────────────────
CREATE OR REPLACE FUNCTION public.rate_revision_board()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'revisions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'status', r.status, 'contract_id', r.contract_id, 'contract_code', c.contract_code,
        'unit_id', c.unit_id, 'unit_code', u.code, 'unit_name', u.name, 'effective_from', r.effective_from,
        'reason', r.reason, 'updated_at', r.updated_at, 'created_at', r.created_at,
        'mine', r.created_by = public.current_user_candidate_id(),
        'by', (SELECT full_name FROM public.candidates WHERE id = r.created_by)) ORDER BY r.updated_at DESC)
      FROM public.crm_rate_revisions r
      JOIN public.client_contracts c ON c.id = r.contract_id
      JOIN public.units u ON u.id = c.unit_id
      WHERE r.status IN ('asked', 'drafting', 'sent', 'changes', 'accepted', 'submitted')), '[]'::jsonb),
    'arrears', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'unit_name') FROM (
        SELECT jsonb_build_object('unit_id', u.id, 'unit_code', u.code, 'unit_name', u.name,
          'client_pending', coalesce(ca.pending_total, 0), 'client_pending_count', coalesce(ca.pending_count, 0),
          'client_next', coalesce(ca.added_total, 0),
          'invoices_unpaid', coalesce(ai.unpaid, 0), 'invoices_unpaid_total', coalesce(ai.unpaid_total, 0),
          'staff_pending', coalesce(sa.pending_total, 0), 'staff_pending_people', coalesce(sa.pending_people, 0),
          'staff_next', coalesce(sa.added_total, 0)) AS x
        FROM public.units u
        LEFT JOIN (
          SELECT unit_id, sum(amount) FILTER (WHERE status = 'pending') pending_total, count(*) FILTER (WHERE status = 'pending') pending_count,
                 sum(amount) FILTER (WHERE status = 'added' AND NOT EXISTS (
                   SELECT 1 FROM public.final_invoice_units f WHERE f.unit_id = a.unit_id AND f.period_start = a.billed_period_start)) added_total
          FROM public.contract_rate_arrears a GROUP BY unit_id) ca ON ca.unit_id = u.id
        LEFT JOIN (
          SELECT i.unit_id, count(*) unpaid, sum(i.total) unpaid_total FROM public.arrears_invoices i
          WHERE i.status = 'issued' AND NOT EXISTS (
            SELECT 1 FROM public.invoice_payments p WHERE p.arrears_invoice_id = i.id
            GROUP BY p.arrears_invoice_id HAVING bool_or(p.closes_invoice) OR sum(p.amount + p.tds) >= i.total - 1)
          GROUP BY i.unit_id) ai ON ai.unit_id = u.id
        LEFT JOIN (
          SELECT unit_id, sum(amount) FILTER (WHERE status = 'pending') pending_total,
                 count(DISTINCT candidate_id) FILTER (WHERE status = 'pending') pending_people,
                 sum(amount) FILTER (WHERE status = 'added' AND NOT EXISTS (
                   SELECT 1 FROM public.payroll_runs pr WHERE pr.unit_id = s.unit_id AND pr.payroll_status = 'processed'
                     AND pr.period_start <= s.added_period_end AND pr.period_end >= s.added_period_start)) added_total
          FROM public.employee_pay_arrears s GROUP BY unit_id) sa ON sa.unit_id = u.id
        WHERE coalesce(ca.pending_total, 0) <> 0 OR coalesce(ca.added_total, 0) <> 0 OR coalesce(ai.unpaid, 0) > 0
           OR coalesce(sa.pending_total, 0) <> 0 OR coalesce(sa.added_total, 0) <> 0
      ) t), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.rate_revision_board() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.rate_revision_board() TO authenticated;
