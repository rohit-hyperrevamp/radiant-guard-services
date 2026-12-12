-- Uniform Manager 6/7: "I need a new uniform" requests that climb the chain
--   guard → his field officer → branch → HQ
-- Each holder either fulfils from own stock or forwards up; HQ fulfils by
-- sending stock or by raising a vendor PO. Stock sent down lands with the
-- party below, who then hands it to the guard (OTP). Every step writes an
-- event, notifies the next person with a link to the exact request, and the
-- requester always sees the status.

CREATE SEQUENCE IF NOT EXISTS public.inv_request_number_seq;
CREATE TABLE IF NOT EXISTS public.inv_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number text NOT NULL UNIQUE,
  requester_type text NOT NULL CHECK (requester_type IN ('guard','field_officer','branch')),
  requester_id uuid NOT NULL,
  requester_user_id uuid DEFAULT auth.uid(),
  holder_type text NOT NULL CHECK (holder_type IN ('field_officer','branch','warehouse')),
  holder_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','on_the_way','fulfilled','rejected','cancelled')),
  reason text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  po_id uuid REFERENCES public.inv_purchase_orders(id) ON DELETE SET NULL,
  request_key text UNIQUE,
  closed_note text NOT NULL DEFAULT '',
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inv_requests_holder_idx ON public.inv_requests(holder_type, holder_id, status);
CREATE INDEX IF NOT EXISTS inv_requests_requester_idx ON public.inv_requests(requester_type, requester_id);
CREATE TABLE IF NOT EXISTS public.inv_request_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.inv_requests(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.inv_items(id),
  size_value text NOT NULL DEFAULT '',
  qty numeric NOT NULL CHECK (qty > 0),
  sort_order integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.inv_request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.inv_requests(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid DEFAULT auth.uid(),
  action text NOT NULL,
  holder_type text,
  holder_id uuid,
  note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS inv_request_events_req_idx ON public.inv_request_events(request_id, at);
DROP TRIGGER IF EXISTS set_updated_at ON public.inv_requests;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inv_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS zz_audit ON public.inv_requests;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_requests FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Requests');

ALTER TABLE public.inv_transfers DROP CONSTRAINT IF EXISTS inv_transfers_request_fk;
ALTER TABLE public.inv_transfers ADD CONSTRAINT inv_transfers_request_fk FOREIGN KEY (request_id) REFERENCES public.inv_requests(id) ON DELETE SET NULL;
ALTER TABLE public.inv_issuances DROP CONSTRAINT IF EXISTS inv_issuances_request_fk;
ALTER TABLE public.inv_issuances ADD CONSTRAINT inv_issuances_request_fk FOREIGN KEY (request_id) REFERENCES public.inv_requests(id) ON DELETE SET NULL;

-- Who may see a request: the requester, any party that held it, and
-- inventory staff with Requests view (within their branch limit).
CREATE OR REPLACE FUNCTION public.inv_request_can_see(_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.inv_requests r WHERE r.id = _id AND (
      r.requester_user_id = auth.uid()
      OR (r.requester_type IN ('guard','field_officer') AND r.requester_id = public.current_user_candidate_id())
      OR public.inv_can_act_for(r.holder_type, r.holder_id, 'demands')
      OR EXISTS (SELECT 1 FROM public.inv_request_events e WHERE e.request_id = r.id AND e.holder_type IS NOT NULL
                   AND e.holder_type <> 'warehouse' AND public.inv_can_act_for(e.holder_type, e.holder_id, 'demands'))
      OR (public.inv_can('demands', 'view') AND NOT public.current_user_has_branch_scope())));
$$;

ALTER TABLE public.inv_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inv_request_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inv_request_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inv_requests, public.inv_request_lines, public.inv_request_events FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.inv_requests, public.inv_request_lines, public.inv_request_events FROM authenticated;
DROP POLICY IF EXISTS inv_requests_read ON public.inv_requests;
CREATE POLICY inv_requests_read ON public.inv_requests FOR SELECT TO authenticated USING (public.inv_request_can_see(id));
DROP POLICY IF EXISTS inv_request_lines_read ON public.inv_request_lines;
CREATE POLICY inv_request_lines_read ON public.inv_request_lines FOR SELECT TO authenticated USING (public.inv_request_can_see(request_id));
DROP POLICY IF EXISTS inv_request_events_read ON public.inv_request_events;
CREATE POLICY inv_request_events_read ON public.inv_request_events FOR SELECT TO authenticated USING (public.inv_request_can_see(request_id));

CREATE OR REPLACE FUNCTION public.inv_hq_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.id FROM public.inv_warehouses w WHERE w.is_default AND w.enabled ORDER BY w.created_at LIMIT 1;
$$;

-- Next step up the chain from the current holder (NULL holder = first step).
CREATE OR REPLACE FUNCTION public.inv_request_next_holder(_req_type text, _req_id uuid, _cur_type text, _cur_id uuid,
  OUT holder_type text, OUT holder_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE fo uuid; br uuid;
BEGIN
  IF _cur_type = 'warehouse' THEN RETURN; END IF;
  IF _cur_type IS NULL AND _req_type = 'guard' THEN
    SELECT f.id INTO fo FROM public.candidates g JOIN public.candidates f ON f.id = g.reports_to
     WHERE g.id = _req_id AND f.role_key = 'field_officer' AND f.status = 'active' AND coalesce(f.is_enabled, true);
    IF fo IS NOT NULL THEN holder_type := 'field_officer'; holder_id := fo; RETURN; END IF;
  END IF;
  IF _cur_type IS NULL OR _cur_type = 'field_officer' THEN
    IF _req_type = 'guard' THEN
      SELECT b INTO br FROM public.candidate_branch_ids(_req_id) b LIMIT 1;
    END IF;
    IF br IS NULL AND (_req_type = 'field_officer' OR _cur_type = 'field_officer') THEN
      SELECT s.branch_id INTO br FROM public.field_officer_scope s
       WHERE s.candidate_id = coalesce(CASE WHEN _cur_type = 'field_officer' THEN _cur_id END, _req_id) AND s.branch_id IS NOT NULL
       ORDER BY s.is_primary DESC NULLS LAST LIMIT 1;
      IF br IS NULL THEN
        SELECT b INTO br FROM public.candidate_branch_ids(coalesce(CASE WHEN _cur_type = 'field_officer' THEN _cur_id END, _req_id)) b LIMIT 1;
      END IF;
    END IF;
    IF br IS NOT NULL AND NOT (_req_type = 'branch' AND br = _req_id) THEN holder_type := 'branch'; holder_id := br; RETURN; END IF;
  END IF;
  holder_type := 'warehouse'; holder_id := public.inv_hq_id();
END $$;

CREATE OR REPLACE FUNCTION public.inv_request_event(_id uuid, _action text, _ht text, _hid uuid, _note text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.inv_request_events (request_id, action, holder_type, holder_id, note) VALUES (_id, _action, _ht, _hid, coalesce(_note, ''));
$$;

CREATE OR REPLACE FUNCTION public.inv_request_requester_users(_r public.inv_requests)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ARRAY(SELECT _r.requester_user_id WHERE _r.requester_user_id IS NOT NULL
               UNION SELECT public.inv_location_user_ids(_r.requester_type, _r.requester_id));
$$;

-- Raise a request. Payload: {request_key, reason, note, branch_id?, lines:[{item_id, size_value, qty}]}
CREATE OR REPLACE FUNCTION public.inv_request_create(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  key text := nullif(_p->>'request_key', ''); me uuid := public.current_user_candidate_id(); rid uuid;
  rt text; rqid uuid; nh record; l jsonb; sort int := 0; n text; who text;
BEGIN
  IF key IS NOT NULL THEN SELECT r.id INTO rid FROM public.inv_requests r WHERE r.request_key = key; IF rid IS NOT NULL THEN RETURN rid; END IF; END IF;
  IF nullif(_p->>'branch_id', '') IS NOT NULL THEN
    rt := 'branch'; rqid := (_p->>'branch_id')::uuid;
    IF NOT public.inv_can_act_for('branch', rqid, 'demands') THEN RAISE EXCEPTION 'You cannot ask for stock for this branch'; END IF;
  ELSE
    IF me IS NULL THEN RAISE EXCEPTION 'Your employee profile was not found'; END IF;
    rt := CASE WHEN public.inv_holder_type(me) = 'guard' THEN 'guard' ELSE 'field_officer' END; rqid := me;
  END IF;
  IF jsonb_array_length(coalesce(_p->'lines', '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Choose what you need'; END IF;
  SELECT * INTO nh FROM public.inv_request_next_holder(rt, rqid, NULL, NULL);
  IF nh.holder_id IS NULL THEN RAISE EXCEPTION 'No HQ store is set up yet'; END IF;
  n := public.inv_next_number('public.inv_request_number_seq', 'REQ', 'inv_requests', 'request_number');
  INSERT INTO public.inv_requests (request_number, requester_type, requester_id, holder_type, holder_id, reason, note, request_key)
  VALUES (n, rt, rqid, nh.holder_type, nh.holder_id, coalesce(_p->>'reason', ''), coalesce(_p->>'note', ''), key)
  RETURNING id INTO rid;
  FOR l IN SELECT * FROM jsonb_array_elements(_p->'lines') LOOP
    IF coalesce((l->>'qty')::numeric, 0) <= 0 THEN CONTINUE; END IF;
    sort := sort + 1;
    INSERT INTO public.inv_request_lines (request_id, item_id, size_value, qty, sort_order)
    VALUES (rid, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), (l->>'qty')::numeric, sort);
  END LOOP;
  IF sort = 0 THEN RAISE EXCEPTION 'Type how many you need'; END IF;
  PERFORM public.inv_request_event(rid, 'raised', nh.holder_type, nh.holder_id, coalesce(_p->>'note', ''));
  who := coalesce(public.inv_location_label(rt, rqid), 'Someone');
  PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(nh.holder_type, nh.holder_id)), 'inventory_requests',
    'New uniform request · ' || n, who || ' needs items. Give from your stock or send it up.',
    '/admin/inventory/demands?id=' || rid, 'inv_request', rid::text);
  RETURN rid;
END $$;

-- Send the request one step up.
CREATE OR REPLACE FUNCTION public.inv_request_forward(_id uuid, _note text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.inv_requests; nh record;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF r.status <> 'open' THEN RAISE EXCEPTION 'This request is not waiting with you'; END IF;
  IF NOT public.inv_can_act_for(r.holder_type, r.holder_id, 'demands') THEN RAISE EXCEPTION 'This request is not with you'; END IF;
  SELECT * INTO nh FROM public.inv_request_next_holder(r.requester_type, r.requester_id, r.holder_type, r.holder_id);
  IF nh.holder_id IS NULL THEN RAISE EXCEPTION 'HQ is the last step — send stock or order from a vendor'; END IF;
  UPDATE public.inv_requests SET holder_type = nh.holder_type, holder_id = nh.holder_id WHERE id = _id;
  PERFORM public.inv_request_event(_id, 'forwarded', nh.holder_type, nh.holder_id, _note);
  PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(nh.holder_type, nh.holder_id)), 'inventory_requests',
    'Uniform request sent to you · ' || r.request_number,
    coalesce(public.inv_location_label(r.holder_type, r.holder_id), 'The team below') || ' does not have it. ' || coalesce(nullif(_note, ''), ''),
    '/admin/inventory/demands?id=' || _id, 'inv_request', _id::text);
  PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Your request moved up · ' || r.request_number,
    'Now with ' || coalesce(public.inv_location_label(nh.holder_type, nh.holder_id), 'HQ') || '.',
    CASE WHEN r.requester_type = 'guard' THEN '/admin/my-inventory' ELSE '/admin/inventory/demands?id=' || _id END, 'inv_request', _id::text);
  RETURN nh.holder_type;
END $$;

-- Send stock for the request: straight to an officer/branch who asked, or
-- down to the party that forwarded it (who will hand it to the guard).
-- Payload: {request_key, vehicle_number, driver_name, driver_phone, notes}
CREATE OR REPLACE FUNCTION public.inv_request_send_stock(_id uuid, _p jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.inv_requests; dt text; did uuid; t uuid;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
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
END $$;

-- Called by inv_transfer_receive for a transfer made for a request.
CREATE OR REPLACE FUNCTION public.inv_request_after_transfer(_transfer_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE tr public.inv_transfers; r public.inv_requests;
BEGIN
  SELECT * INTO tr FROM public.inv_transfers WHERE id = _transfer_id;
  SELECT * INTO r FROM public.inv_requests WHERE id = tr.request_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'on_the_way' THEN RETURN; END IF;
  IF tr.destination_type = r.requester_type AND tr.destination_id = r.requester_id THEN
    UPDATE public.inv_requests SET status = 'fulfilled', closed_at = now(), holder_type = tr.destination_type, holder_id = tr.destination_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'fulfilled', tr.destination_type, tr.destination_id, 'Received on ' || tr.transfer_number);
    PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Request completed · ' || r.request_number,
      'The items were received.', '/admin/inventory/demands?id=' || r.id, 'inv_request', r.id::text);
  ELSE
    UPDATE public.inv_requests SET status = 'open', holder_type = tr.destination_type, holder_id = tr.destination_id WHERE id = r.id;
    PERFORM public.inv_request_event(r.id, 'stock_arrived', tr.destination_type, tr.destination_id, 'Arrived on ' || tr.transfer_number);
    PERFORM public.inv_notify(ARRAY(SELECT public.inv_location_user_ids(tr.destination_type, tr.destination_id)), 'inventory_requests',
      'Stock arrived for request · ' || r.request_number, 'Now give the items to ' || coalesce(public.inv_location_label(r.requester_type, r.requester_id), 'the guard') || ' with "Give now".',
      '/admin/inventory/demands?id=' || r.id, 'inv_request', r.id::text);
  END IF;
END $$;

-- Called by inv_guard_handover_verify when the hand-over was for a request.
CREATE OR REPLACE FUNCTION public.inv_request_after_handover(_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.inv_requests;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND OR r.status IN ('fulfilled','cancelled','rejected') THEN RETURN; END IF;
  UPDATE public.inv_requests SET status = 'fulfilled', closed_at = now() WHERE id = r.id;
  PERFORM public.inv_request_event(r.id, 'fulfilled', r.holder_type, r.holder_id, 'Handed over with the guard''s code');
END $$;

-- Mark that HQ ordered it from a vendor (request stays open with HQ).
CREATE OR REPLACE FUNCTION public.inv_request_link_po(_id uuid, _po_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.inv_requests; pn text;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'open' THEN RAISE EXCEPTION 'This request is not open'; END IF;
  IF NOT (public.inv_can_act_for(r.holder_type, r.holder_id, 'demands') AND public.inv_can('purchase_orders', 'edit')) THEN
    RAISE EXCEPTION 'You cannot order for this request';
  END IF;
  SELECT po_number INTO pn FROM public.inv_purchase_orders WHERE id = _po_id;
  IF pn IS NULL THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  UPDATE public.inv_requests SET po_id = _po_id WHERE id = _id;
  PERFORM public.inv_request_event(_id, 'po_raised', r.holder_type, r.holder_id, 'Ordered from vendor on ' || pn);
  PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Your items are being bought · ' || r.request_number,
    'HQ ordered them from a vendor (' || pn || ').', CASE WHEN r.requester_type = 'guard' THEN '/admin/my-inventory' ELSE '/admin/inventory/demands?id=' || _id END,
    'inv_request', _id::text);
END $$;

-- Holder says no (with a reason) / requester withdraws.
CREATE OR REPLACE FUNCTION public.inv_request_close(_id uuid, _action text, _note text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.inv_requests; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF r.status NOT IN ('open') THEN RAISE EXCEPTION 'This request cannot be changed now'; END IF;
  IF _action = 'reject' THEN
    IF NOT public.inv_can_act_for(r.holder_type, r.holder_id, 'demands') THEN RAISE EXCEPTION 'This request is not with you'; END IF;
    IF length(trim(coalesce(_note, ''))) < 3 THEN RAISE EXCEPTION 'Write why'; END IF;
    UPDATE public.inv_requests SET status = 'rejected', closed_at = now(), closed_note = trim(_note) WHERE id = _id;
    PERFORM public.inv_request_event(_id, 'rejected', r.holder_type, r.holder_id, _note);
    PERFORM public.inv_notify(public.inv_request_requester_users(r), 'inventory_requests', 'Request not approved · ' || r.request_number,
      trim(_note), CASE WHEN r.requester_type = 'guard' THEN '/admin/my-inventory' ELSE '/admin/inventory/demands?id=' || _id END, 'inv_request', _id::text);
    RETURN 'rejected';
  ELSIF _action = 'cancel' THEN
    IF NOT (r.requester_user_id = auth.uid() OR (r.requester_type <> 'branch' AND r.requester_id = me)
            OR (r.requester_type = 'branch' AND public.inv_can_act_for('branch', r.requester_id, 'demands'))) THEN
      RAISE EXCEPTION 'Only the person who asked can cancel';
    END IF;
    UPDATE public.inv_requests SET status = 'cancelled', closed_at = now(), closed_note = coalesce(_note, '') WHERE id = _id;
    PERFORM public.inv_request_event(_id, 'cancelled', r.holder_type, r.holder_id, _note);
    RETURN 'cancelled';
  END IF;
  RAISE EXCEPTION 'Unknown action';
END $$;

-- Lists for the screens: 'mine' (I asked), 'inbox' (waiting with me), 'all'.
-- Each line shows how many the current holder has (auto-suggest give vs forward).
CREATE OR REPLACE FUNCTION public.inv_request_list(_box text, _status text DEFAULT 'active', _limit integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); out jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) INTO out FROM (
    SELECT r.created_at, jsonb_build_object(
      'id', r.id, 'request_number', r.request_number, 'status', r.status, 'reason', r.reason, 'note', r.note,
      'created_at', r.created_at, 'closed_at', r.closed_at, 'closed_note', r.closed_note, 'po_id', r.po_id,
      'po_number', (SELECT p.po_number FROM public.inv_purchase_orders p WHERE p.id = r.po_id),
      'requester_type', r.requester_type, 'requester_id', r.requester_id, 'requester_name', public.inv_location_label(r.requester_type, r.requester_id),
      'holder_type', r.holder_type, 'holder_id', r.holder_id, 'holder_name', public.inv_location_label(r.holder_type, r.holder_id),
      'can_act', public.inv_can_act_for(r.holder_type, r.holder_id, 'demands'),
      'can_forward', r.holder_type <> 'warehouse',
      'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_name', i.name, 'colour', i.colour, 'size_value', l.size_value,
                  'qty', l.qty, 'holder_has', coalesce((SELECT b.qty FROM public.inv_stock_balances b WHERE b.location_type = r.holder_type
                     AND b.location_id = r.holder_id AND b.item_id = l.item_id AND b.size_value = l.size_value), 0)) ORDER BY l.sort_order)
                FROM public.inv_request_lines l JOIN public.inv_items i ON i.id = l.item_id WHERE l.request_id = r.id),
      'events', (SELECT jsonb_agg(jsonb_build_object('at', e.at, 'action', e.action, 'note', e.note,
                  'holder_name', public.inv_location_label(e.holder_type, e.holder_id)) ORDER BY e.at)
                FROM public.inv_request_events e WHERE e.request_id = r.id)) j
      FROM public.inv_requests r
     WHERE (_status = 'all' OR (_status = 'active' AND r.status IN ('open','on_the_way'))
            OR (_status = 'closed' AND r.status IN ('fulfilled','rejected','cancelled')))
       AND CASE _box
         WHEN 'mine' THEN r.requester_user_id = auth.uid() OR (r.requester_type <> 'branch' AND r.requester_id = me)
         WHEN 'inbox' THEN r.status = 'open' AND public.inv_can_act_for(r.holder_type, r.holder_id, 'demands')
         ELSE public.inv_request_can_see(r.id) END
     ORDER BY r.created_at DESC LIMIT greatest(1, least(coalesce(_limit, 200), 500))) x;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION public.inv_request_next_holder(text, uuid, text, uuid), public.inv_request_event(uuid, text, text, uuid, text),
  public.inv_request_requester_users(public.inv_requests), public.inv_request_after_transfer(uuid), public.inv_request_after_handover(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_request_create(jsonb), public.inv_request_forward(uuid, text), public.inv_request_send_stock(uuid, jsonb),
  public.inv_request_link_po(uuid, uuid), public.inv_request_close(uuid, text, text), public.inv_request_list(text, text, integer),
  public.inv_request_can_see(uuid), public.inv_hq_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_request_create(jsonb), public.inv_request_forward(uuid, text), public.inv_request_send_stock(uuid, jsonb),
  public.inv_request_link_po(uuid, uuid), public.inv_request_close(uuid, text, text), public.inv_request_list(text, text, integer),
  public.inv_request_can_see(uuid), public.inv_hq_id() TO authenticated;
