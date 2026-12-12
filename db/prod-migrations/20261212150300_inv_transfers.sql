-- Uniform Manager 4/7: stock transfers between HQ, branches and field officers
-- (both directions) with a challan, an in-transit state and receiver accept /
-- partial reject.
--
--   send    : stock leaves the sender at once (status in_transit)
--   receive : receiver counts what arrived — accepted qty is added to the
--             receiver; rejected qty goes back to the sender (to the sender's
--             damaged-stock shelf when the reason is damaged/defective/torn;
--             written off as lost when the reason starts with "Missing")
--   cancel  : the sender may call back a transfer still in transit
-- Guards are not transfer parties — they get stock by OTP hand-over (file 5).

ALTER TABLE public.inv_transfer_lines ADD COLUMN IF NOT EXISTS rejected_qty numeric NOT NULL DEFAULT 0;
ALTER TABLE public.inv_transfer_lines ADD COLUMN IF NOT EXISTS reject_reason text NOT NULL DEFAULT '';
ALTER TABLE public.inv_transfers ADD COLUMN IF NOT EXISTS request_id uuid;
ALTER TABLE public.inv_transfers ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE public.inv_transfers ADD COLUMN IF NOT EXISTS cancel_reason text NOT NULL DEFAULT '';
ALTER TABLE public.inv_transfers ADD COLUMN IF NOT EXISTS receive_notes text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.inv_transfer_party_ok(_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT _type IN ('warehouse','branch','field_officer') $$;

-- Send stock. Payload:
-- {request_key, source_type, source_id, destination_type, destination_id,
--  vehicle_number, driver_name, driver_phone, notes, request_id?, transport_cost?,
--  lines:[{item_id, size_value, qty}]}
CREATE OR REPLACE FUNCTION public.inv_transfer_send(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t uuid; key text := nullif(_p->>'request_key', ''); l jsonb; qty numeric; sort int := 0; n text;
  st text := _p->>'source_type'; sid uuid := nullif(_p->>'source_id', '')::uuid;
  dt text := _p->>'destination_type'; did uuid := nullif(_p->>'destination_id', '')::uuid;
  pieces numeric := 0; cost numeric := nullif(_p->>'transport_cost', '')::numeric;
BEGIN
  IF key IS NOT NULL THEN
    SELECT x.id INTO t FROM public.inv_transfers x WHERE x.request_key = key;
    IF t IS NOT NULL THEN RETURN t; END IF;
  END IF;
  IF NOT (public.inv_transfer_party_ok(st) AND public.inv_transfer_party_ok(dt)) OR sid IS NULL OR did IS NULL THEN
    RAISE EXCEPTION 'Choose where the stock comes from and where it goes';
  END IF;
  IF st = dt AND sid = did THEN RAISE EXCEPTION 'From and To cannot be the same place'; END IF;
  IF NOT public.inv_can_act_for(st, sid, 'transfers') THEN RAISE EXCEPTION 'You cannot send stock from this place'; END IF;
  IF jsonb_array_length(coalesce(_p->'lines', '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;

  n := public.inv_next_number('public.inv_transfer_number_seq', 'TR', 'inv_transfers', 'transfer_number');
  INSERT INTO public.inv_transfers (transfer_number, source_type, source_id, destination_type, destination_id, transfer_date, status,
    vehicle_number, driver_name, driver_phone, dispatched_by, dispatched_at, notes, request_key, request_id)
  VALUES (n, st, sid, dt, did, CURRENT_DATE, 'in_transit', coalesce(_p->>'vehicle_number', ''), coalesce(_p->>'driver_name', ''),
    coalesce(_p->>'driver_phone', ''), auth.uid(), now(), coalesce(_p->>'notes', ''), key, nullif(_p->>'request_id', '')::uuid)
  RETURNING id INTO t;

  FOR l IN SELECT * FROM jsonb_array_elements(_p->'lines') LOOP
    qty := coalesce((l->>'qty')::numeric, 0);
    IF qty <= 0 THEN CONTINUE; END IF;
    sort := sort + 1; pieces := pieces + qty;
    INSERT INTO public.inv_transfer_lines (transfer_id, item_id, size_value, dispatched_qty, sort_order)
    VALUES (t, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, sort);
    PERFORM public.inv_post('TRANSFER_OUT', st, sid, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), -qty,
      'transfer', t, 'Sent on ' || n || ' to ' || coalesce(public.inv_location_label(dt, did), dt));
  END LOOP;
  IF sort = 0 THEN RAISE EXCEPTION 'Type a quantity for at least one item'; END IF;

  IF coalesce(cost, 0) > 0 AND public.inv_can_view_costs() THEN
    INSERT INTO public.inv_cost_entries (kind, amount, note, ref_type, ref_id, branch_id)
    VALUES ('transport', cost, 'Transport for ' || n, 'transfer', t, CASE WHEN dt = 'branch' THEN did WHEN st = 'branch' THEN sid END);
  END IF;

  PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(dt, did)), 'inventory_transfers',
    'Stock on the way · ' || n,
    format('%s pieces from %s. Check them when they arrive and press Receive.', pieces, coalesce(public.inv_location_label(st, sid), st)),
    '/admin/inventory/transfers?id=' || t, 'inv_transfer', t::text);
  RETURN t;
END $$;

-- Receive a transfer. _lines: [{line_id, accepted_qty, rejected_qty, reject_reason}]
-- Every dispatched piece must be counted (accepted + rejected = sent).
CREATE OR REPLACE FUNCTION public.inv_transfer_receive(_transfer_id uuid, _lines jsonb, _notes text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  tr public.inv_transfers; tl public.inv_transfer_lines; l jsonb; acc numeric; rej numeric; reason text;
  total_acc numeric := 0; total_rej numeric := 0; next_status text; back_type text; back_id uuid;
BEGIN
  SELECT * INTO tr FROM public.inv_transfers WHERE id = _transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found'; END IF;
  IF tr.status IN ('received', 'partially_received') THEN RETURN tr.status; END IF;
  IF tr.status <> 'in_transit' THEN RAISE EXCEPTION 'This transfer is not on the way any more'; END IF;
  IF NOT public.inv_can_act_for(tr.destination_type, tr.destination_id, 'transfers') THEN
    RAISE EXCEPTION 'Only the receiving side can receive this transfer';
  END IF;

  FOR tl IN SELECT * FROM public.inv_transfer_lines x WHERE x.transfer_id = _transfer_id ORDER BY x.sort_order FOR UPDATE LOOP
    SELECT e INTO l FROM jsonb_array_elements(coalesce(_lines, '[]'::jsonb)) e WHERE e->>'line_id' = tl.id::text LIMIT 1;
    acc := coalesce((l->>'accepted_qty')::numeric, tl.dispatched_qty);
    rej := coalesce((l->>'rejected_qty')::numeric, tl.dispatched_qty - acc);
    reason := trim(coalesce(l->>'reject_reason', ''));
    IF acc < 0 OR rej < 0 OR acc + rej <> tl.dispatched_qty THEN
      RAISE EXCEPTION 'Accepted + rejected must equal the % sent for every item', tl.dispatched_qty;
    END IF;
    IF rej > 0 AND reason = '' THEN RAISE EXCEPTION 'Give a reason for every rejected quantity'; END IF;
    UPDATE public.inv_transfer_lines SET received_qty = acc, rejected_qty = rej, reject_reason = reason, variance_reason = reason WHERE id = tl.id;
    PERFORM public.inv_post('TRANSFER_IN', tr.destination_type, tr.destination_id, tl.item_id, tl.size_value, acc,
      'transfer', tr.id, 'Received on ' || tr.transfer_number);
    IF rej > 0 THEN
      IF lower(reason) LIKE 'missing%' THEN
        back_type := 'scrap'; back_id := tr.source_id;          -- never arrived: lost on the way
      ELSIF lower(reason) LIKE '%damag%' OR lower(reason) LIKE '%defect%' OR lower(reason) LIKE '%torn%' THEN
        back_type := 'defective'; back_id := tr.source_id;
      ELSE
        back_type := tr.source_type; back_id := tr.source_id;
      END IF;
      PERFORM public.inv_post('TRANSFER_REJECTED', back_type, back_id, tl.item_id, tl.size_value, rej,
        'transfer', tr.id, 'Rejected by receiver on ' || tr.transfer_number || ': ' || reason);
    END IF;
    total_acc := total_acc + acc; total_rej := total_rej + rej;
  END LOOP;

  next_status := CASE WHEN total_rej > 0 THEN 'partially_received' ELSE 'received' END;
  UPDATE public.inv_transfers SET status = next_status, received_by = auth.uid(), received_at = now(),
    receive_notes = coalesce(_notes, ''),
    acknowledgement = jsonb_build_object('accepted', total_acc, 'rejected', total_rej, 'at', now())
   WHERE id = tr.id;

  PERFORM public.inv_notify(ARRAY(SELECT tr.dispatched_by UNION SELECT public.inv_location_user_ids(tr.source_type, tr.source_id)),
    'inventory_transfers',
    CASE WHEN total_rej > 0 THEN 'Transfer partly rejected · ' ELSE 'Transfer received · ' END || tr.transfer_number,
    format('%s accepted by %s%s.', total_acc, coalesce(public.inv_location_label(tr.destination_type, tr.destination_id), 'receiver'),
      CASE WHEN total_rej > 0 THEN format('; %s sent back to you', total_rej) ELSE '' END),
    '/admin/inventory/transfers?id=' || tr.id, 'inv_transfer', tr.id::text);

  IF tr.request_id IS NOT NULL AND to_regprocedure('public.inv_request_after_transfer(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.inv_request_after_transfer($1)' USING tr.id;
  END IF;
  RETURN next_status;
END $$;

-- Call back a transfer that is still on the way (sender side only).
CREATE OR REPLACE FUNCTION public.inv_transfer_cancel(_transfer_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE tr public.inv_transfers; tl public.inv_transfer_lines;
BEGIN
  SELECT * INTO tr FROM public.inv_transfers WHERE id = _transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found'; END IF;
  IF tr.status = 'cancelled' THEN RETURN tr.status; END IF;
  IF tr.status <> 'in_transit' THEN RAISE EXCEPTION 'Only a transfer still on the way can be cancelled'; END IF;
  IF NOT public.inv_can_act_for(tr.source_type, tr.source_id, 'transfers') THEN RAISE EXCEPTION 'Only the sender can cancel this transfer'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write a short reason'; END IF;
  FOR tl IN SELECT * FROM public.inv_transfer_lines x WHERE x.transfer_id = tr.id LOOP
    PERFORM public.inv_post('TRANSFER_CANCELLED', tr.source_type, tr.source_id, tl.item_id, tl.size_value, tl.dispatched_qty,
      'transfer', tr.id, 'Called back ' || tr.transfer_number || ': ' || trim(_reason));
  END LOOP;
  UPDATE public.inv_transfers SET status = 'cancelled', cancelled_at = now(), cancel_reason = trim(_reason) WHERE id = tr.id;
  PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(tr.destination_type, tr.destination_id)), 'inventory_transfers',
    'Transfer called back · ' || tr.transfer_number, trim(_reason), '/admin/inventory/transfers?id=' || tr.id, 'inv_transfer', tr.id::text);
  RETURN 'cancelled';
END $$;

-- Suggestion when sending to a branch: guards there and open requests.
CREATE OR REPLACE FUNCTION public.inv_branch_requirement(_branch_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.inv_can('transfers', 'view') THEN jsonb_build_object(
    'active_guards', (SELECT count(*) FROM public.candidates c JOIN public.units u ON u.id = c.unit_id
                       WHERE u.branch_id = _branch_id AND c.role_key IN ('guard','security_guard') AND c.status = 'active'),
    'field_officers', (SELECT count(DISTINCT s.candidate_id) FROM public.field_officer_scope s WHERE s.branch_id = _branch_id),
    'stock_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b WHERE b.location_type = 'branch' AND b.location_id = _branch_id)
  ) END;
$$;

REVOKE ALL ON FUNCTION public.inv_transfer_send(jsonb), public.inv_transfer_receive(uuid, jsonb, text),
  public.inv_transfer_cancel(uuid, text), public.inv_branch_requirement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_transfer_send(jsonb), public.inv_transfer_receive(uuid, jsonb, text),
  public.inv_transfer_cancel(uuid, text), public.inv_branch_requirement(uuid) TO authenticated;
