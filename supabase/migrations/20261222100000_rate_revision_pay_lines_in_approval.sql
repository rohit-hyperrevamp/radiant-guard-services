-- Leadership's approval shows the staff arrears person by person (owner 22-Dec): the submit payload
-- carries pay_arrears_lines (employee, role, period, gross, take-home). Same function otherwise.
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
                                           FROM jsonb_array_elements(arr) e, jsonb_array_elements(e -> 'lines') x),
                       'pay_arrears_lines', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                               'employee_code', x ->> 'employee_code', 'full_name', x ->> 'full_name', 'role', e ->> 'label',
                                               'period_start', x ->> 'period_start', 'period_end', x ->> 'period_end',
                                               'amount', (x ->> 'amount')::numeric, 'net', (x ->> 'net')::numeric)
                                               ORDER BY e ->> 'label', x ->> 'employee_code'), '[]'::jsonb)
                                           FROM jsonb_array_elements(arr) e, jsonb_array_elements(e -> 'pay_lines') x
                                          WHERE (x ->> 'amount')::numeric > 0)),
    rr.reason);
  UPDATE public.crm_rate_revisions SET status = 'submitted', approval_request_id = rid,
    arrears = CASE WHEN closed_any THEN arr ELSE NULL END, first_open = CASE WHEN closed_any THEN fo ELSE NULL END
   WHERE id = _id;
  PERFORM public._crm_rr_log(_id, CASE WHEN rr.status = 'changes' THEN 'Changed as the client asked — sent to leadership for approval'
                                       ELSE 'Sent to leadership for approval' END,
    CASE WHEN closed_any THEN 'Backdated: new rate from ' || to_char(fo, 'DD Mon YYYY') || ', arrears ₹' || round(client_total, 2) || ' (client), ₹' || round(staff_total, 2) || ' (staff)' ELSE '' END);
  RETURN rid;
END $$;
