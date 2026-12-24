-- Uniform requests never get stuck or close early (rollback test 24-Dec):
--  * calling back stock sent for a request reopens the request with the sender (it stayed "on the way" for ever);
--  * a delivery where nothing was accepted reopens the request instead of marking it done;
--  * the guard is told to collect when the items reach the field officer;
--  * a double click on "Send" for a request returns the same transfer;
--  * the sender's notice separates pieces sent back from pieces missing.
-- Function bodies are the live ones with only these changes; grants stay as they are (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.inv_transfer_cancel(_transfer_id uuid, _reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE tr public.inv_transfers; tl public.inv_transfer_lines; r public.inv_requests;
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
  -- The request this stock was for goes back to the sender, who can send again, pass it up or say no.
  SELECT * INTO r FROM public.inv_requests WHERE id = tr.request_id AND status = 'on_the_way' FOR UPDATE;
  IF FOUND THEN
    UPDATE public.inv_requests SET status = 'open', holder_type = tr.source_type, holder_id = tr.source_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'stock_called_back', tr.source_type, tr.source_id, tr.transfer_number || ': ' || trim(_reason));
    PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Items called back · ' || r.request_number,
      'The items were called back: ' || trim(_reason) || '. Your request is still open.',
      CASE WHEN r.requester_type = 'guard' THEN '/admin/my-inventory' ELSE '/admin/inventory/demands?id=' || r.id END, 'inv_request', r.id::text);
  END IF;
  RETURN 'cancelled';
END $function$;

CREATE OR REPLACE FUNCTION public.inv_request_after_transfer(_transfer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE tr public.inv_transfers; r public.inv_requests; got numeric; sent numeric;
BEGIN
  SELECT * INTO tr FROM public.inv_transfers WHERE id = _transfer_id;
  SELECT * INTO r FROM public.inv_requests WHERE id = tr.request_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'on_the_way' THEN RETURN; END IF;
  SELECT coalesce(sum(received_qty), 0), coalesce(sum(dispatched_qty), 0) INTO got, sent
    FROM public.inv_transfer_lines WHERE transfer_id = tr.id;
  IF got = 0 THEN
    -- Nothing was accepted: the request is not done, it waits with the sender again.
    UPDATE public.inv_requests SET status = 'open', holder_type = tr.source_type, holder_id = tr.source_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'stock_not_received', tr.source_type, tr.source_id, 'Nothing accepted on ' || tr.transfer_number);
    PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(tr.source_type, tr.source_id)), 'inventory_requests',
      'Request still waiting with you · ' || r.request_number, 'Nothing was accepted on ' || tr.transfer_number || '. Send the items again.',
      '/admin/inventory/demands?id=' || r.id, 'inv_request', r.id::text);
    RETURN;
  END IF;
  IF tr.destination_type = r.requester_type AND tr.destination_id = r.requester_id THEN
    UPDATE public.inv_requests SET status = 'fulfilled', closed_at = now(), holder_type = tr.destination_type, holder_id = tr.destination_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'fulfilled', tr.destination_type, tr.destination_id, 'Received on ' || tr.transfer_number
      || CASE WHEN got < sent THEN format(' (%s of %s)', got, sent) ELSE '' END);
    PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Request completed · ' || r.request_number,
      CASE WHEN got < sent THEN format('%s of %s pieces were received. Ask again for the rest.', got, sent) ELSE 'The items were received.' END, '/admin/inventory/demands?id=' || r.id, 'inv_request', r.id::text);
  ELSE
    UPDATE public.inv_requests SET status = 'open', holder_type = tr.destination_type, holder_id = tr.destination_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'stock_arrived', tr.destination_type, tr.destination_id, 'Arrived on ' || tr.transfer_number);
    PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(tr.destination_type, tr.destination_id)), 'inventory_requests',
      'Stock arrived for request · ' || r.request_number, 'Now give the items to ' || coalesce(public.inv_location_label(r.requester_type, r.requester_id), 'the guard') || ' with "Give now".',
      '/admin/inventory/demands?id=' || r.id, 'inv_request', r.id::text);
    IF r.requester_type = 'guard' AND tr.destination_type = 'field_officer' THEN
      PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Collect your uniform · ' || r.request_number,
        'Your items are with ' || coalesce(public.inv_location_label(tr.destination_type, tr.destination_id), 'your field officer') || '. Collect them and show your code.',
        '/admin/my-inventory', 'inv_request', r.id::text);
    END IF;
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.inv_transfer_receive(_transfer_id uuid, _lines jsonb, _notes text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  tr public.inv_transfers; tl public.inv_transfer_lines; l jsonb; acc numeric; rej numeric; reason text;
  total_acc numeric := 0; total_rej numeric := 0; total_missing numeric := 0; next_status text; back_type text; back_id uuid;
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
        back_type := 'scrap'; back_id := tr.source_id; total_missing := total_missing + rej;          -- never arrived: lost on the way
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
      CASE WHEN total_rej > total_missing THEN format('; %s sent back to you', total_rej - total_missing) ELSE '' END
        || CASE WHEN total_missing > 0 THEN format('; %s missing, written off', total_missing) ELSE '' END),
    '/admin/inventory/transfers?id=' || tr.id, 'inv_transfer', tr.id::text);

  IF tr.request_id IS NOT NULL AND to_regprocedure('public.inv_request_after_transfer(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.inv_request_after_transfer($1)' USING tr.id;
  END IF;
  RETURN next_status;
END $function$;

CREATE OR REPLACE FUNCTION public.inv_request_send_stock(_id uuid, _p jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.inv_requests; dt text; did uuid; t uuid;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  -- A double click or a retry gets the transfer it already made, not an error.
  SELECT x.id INTO t FROM public.inv_transfers x
   WHERE x.request_id = _id AND x.request_key = nullif(_p->>'request_key', '') AND x.dispatched_by = auth.uid();
  IF t IS NOT NULL THEN RETURN t; END IF;
  IF r.status <> 'open' THEN RAISE EXCEPTION 'This request is not waiting with you'; END IF;
  IF r.requester_type IN ('field_officer','branch') THEN
    dt := r.requester_type; did := r.requester_id;
  ELSE
    -- the party that held it just before the current holder first got it
    SELECT e.holder_type, e.holder_id INTO dt, did FROM public.inv_request_events e
     WHERE e.request_id = _id AND e.action IN ('raised','forwarded') AND e.holder_type IS NOT NULL
       AND e.at < (SELECT min(e2.at) FROM public.inv_request_events e2 WHERE e2.request_id = _id
                     AND e2.action IN ('raised','forwarded') AND e2.holder_type = r.holder_type AND e2.holder_id = r.holder_id)
     ORDER BY e.at DESC LIMIT 1;
    IF did IS NULL THEN RAISE EXCEPTION 'Give it to the guard directly with "Give now"'; END IF;
  END IF;
  t := public.inv_transfer_send(jsonb_build_object('request_key', coalesce(_p->>'request_key', ''), 'source_type', r.holder_type,
    'source_id', r.holder_id, 'destination_type', dt, 'destination_id', did, 'request_id', _id,
    'vehicle_number', coalesce(_p->>'vehicle_number', ''), 'driver_name', coalesce(_p->>'driver_name', ''),
    'driver_phone', coalesce(_p->>'driver_phone', ''), 'notes', 'For request ' || r.request_number || '. ' || coalesce(_p->>'notes', ''),
    'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'size_value', l.size_value, 'qty', l.qty) ORDER BY l.sort_order)
              FROM public.inv_request_lines l WHERE l.request_id = _id)));
  UPDATE public.inv_requests SET status = 'on_the_way' WHERE id = _id;
  PERFORM public.inv_request_event(_id, 'stock_sent', dt, did, 'Transfer ' || (SELECT transfer_number FROM public.inv_transfers WHERE id = t));
  PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Your items are on the way · ' || r.request_number,
    'Sent to ' || coalesce(public.inv_location_label(dt, did), 'your team') || '.',
    CASE WHEN r.requester_type = 'guard' THEN '/admin/my-inventory' ELSE '/admin/inventory/demands?id=' || _id END, 'inv_request', _id::text);
  RETURN t;
END $function$;
