-- Uniform Manager 3/7: vendor purchase orders with a delivery plan, receiving
-- each delivery (challan) with accepted / rejected quantities, and a timeline.
--
-- Flow: inv_po_save (draft) → inv_po_submit (open, or waiting for approval
-- above the inv_settings.approval_thresholds.po_amount limit) → inv_po_receive
-- once per vendor challan (stock added to the PO's warehouse, rejected qty
-- stays pending for the vendor to replace) → received / closed.

CREATE TABLE IF NOT EXISTS public.inv_po_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id uuid NOT NULL REFERENCES public.inv_purchase_orders(id) ON DELETE CASCADE,
  po_line_id uuid NOT NULL REFERENCES public.inv_po_lines(id) ON DELETE CASCADE,
  due_date date,
  qty numeric NOT NULL CHECK (qty > 0),
  note text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inv_po_schedules_po_idx ON public.inv_po_schedules(po_id);
ALTER TABLE public.inv_po_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inv_po_schedules FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.inv_po_schedules FROM authenticated;
DROP POLICY IF EXISTS inv_po_schedules_read ON public.inv_po_schedules;
CREATE POLICY inv_po_schedules_read ON public.inv_po_schedules FOR SELECT TO authenticated
  USING ((SELECT public.inv_can('purchase_orders','view')) OR (SELECT public.inv_can('goods_receipts','view')));

ALTER TABLE public.inv_purchase_orders ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE public.inv_purchase_orders ADD COLUMN IF NOT EXISTS close_reason text NOT NULL DEFAULT '';
ALTER TABLE public.inv_goods_receipt_lines ADD COLUMN IF NOT EXISTS reject_reason_code text NOT NULL DEFAULT '';

-- Rate-card price for a vendor / item / size (size row first, then the
-- product-wide row), valid today.
CREATE OR REPLACE FUNCTION public.inv_rate_card_price(_vendor uuid, _item uuid, _size text)
RETURNS TABLE(unit_price numeric, tax_percent numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.unit_price, r.tax_percent FROM public.inv_vendor_rate_cards r
   WHERE r.vendor_id = _vendor AND r.item_id = _item AND r.enabled
     AND r.size_value IN (coalesce(_size, ''), '')
     AND (r.valid_from IS NULL OR r.valid_from <= CURRENT_DATE)
     AND (r.valid_to IS NULL OR r.valid_to >= CURRENT_DATE)
   ORDER BY (r.size_value = coalesce(_size, '')) DESC, r.updated_at DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.inv_rate_card_price(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- Save a draft PO (create or replace a draft). Payload:
-- {id?, vendor_id, warehouse_id, expected_date, notes,
--  lines:[{item_id, size_value, ordered_qty, unit_price?, tax_percent?,
--          schedules:[{due_date, qty, note?}]}]}
-- Prices: a cost viewer's typed price wins; otherwise the vendor rate card.
CREATE OR REPLACE FUNCTION public.inv_po_save(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_po uuid := nullif(_p->>'id', '')::uuid; po public.inv_purchase_orders; l jsonb; s jsonb;
  line_id uuid; qty numeric; price numeric; tax numeric; rc record; sched_total numeric; sort int := 0; ssort int;
  sub numeric := 0; taxt numeric := 0; costs boolean := public.inv_can_view_costs();
  vendor uuid := nullif(_p->>'vendor_id', '')::uuid; wh uuid := nullif(_p->>'warehouse_id', '')::uuid;
BEGIN
  IF NOT public.inv_can('purchase_orders', 'edit') THEN RAISE EXCEPTION 'You do not have permission to make purchase orders'; END IF;
  IF vendor IS NULL OR NOT EXISTS (SELECT 1 FROM public.inv_vendors v WHERE v.id = vendor AND v.enabled) THEN RAISE EXCEPTION 'Choose a vendor'; END IF;
  IF wh IS NULL THEN SELECT w.id INTO wh FROM public.inv_warehouses w WHERE w.is_default AND w.enabled ORDER BY w.created_at LIMIT 1; END IF;
  IF wh IS NULL THEN RAISE EXCEPTION 'Choose where the goods will be delivered'; END IF;
  IF jsonb_array_length(coalesce(_p->'lines', '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;

  IF v_po IS NOT NULL THEN
    SELECT * INTO po FROM public.inv_purchase_orders WHERE id = v_po FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
    IF po.status NOT IN ('draft', 'pending_approval') THEN RAISE EXCEPTION 'Only a draft purchase order can be changed'; END IF;
    UPDATE public.inv_purchase_orders SET vendor_id = vendor, destination_warehouse_id = wh,
      expected_date = nullif(_p->>'expected_date', '')::date, notes = coalesce(_p->>'notes', ''), status = 'draft',
      approval_status = 'not_required', requires_approval = false
     WHERE id = v_po;
    DELETE FROM public.inv_po_lines WHERE inv_po_lines.po_id = v_po;
  ELSE
    INSERT INTO public.inv_purchase_orders (po_number, po_type, vendor_id, destination_warehouse_id, po_date, expected_date, status, notes, created_by)
    VALUES (public.inv_next_number('public.inv_po_number_seq', 'PO', 'inv_purchase_orders', 'po_number'), 'vendor', vendor, wh,
      CURRENT_DATE, nullif(_p->>'expected_date', '')::date, 'draft', coalesce(_p->>'notes', ''), auth.uid())
    RETURNING id INTO v_po;
  END IF;

  FOR l IN SELECT * FROM jsonb_array_elements(_p->'lines') LOOP
    qty := coalesce((l->>'ordered_qty')::numeric, 0);
    IF qty <= 0 THEN RAISE EXCEPTION 'Every item needs a quantity above zero'; END IF;
    SELECT * INTO rc FROM public.inv_rate_card_price(vendor, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''));
    price := CASE WHEN costs AND nullif(l->>'unit_price', '') IS NOT NULL THEN (l->>'unit_price')::numeric ELSE coalesce(rc.unit_price, 0) END;
    tax := CASE WHEN costs AND nullif(l->>'tax_percent', '') IS NOT NULL THEN (l->>'tax_percent')::numeric ELSE coalesce(rc.tax_percent, 0) END;
    sort := sort + 1;
    INSERT INTO public.inv_po_lines (po_id, item_id, size_value, ordered_qty, sort_order, notes)
    VALUES (v_po, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, sort, coalesce(l->>'notes', ''))
    RETURNING id INTO line_id;
    INSERT INTO public.inv_po_line_prices (po_line_id, unit_price, tax_percent, line_total)
    VALUES (line_id, price, tax, round(qty * price * (1 + tax / 100), 2));
    sub := sub + round(qty * price, 2); taxt := taxt + round(qty * price * tax / 100, 2);

    sched_total := 0; ssort := 0;
    FOR s IN SELECT * FROM jsonb_array_elements(coalesce(l->'schedules', '[]'::jsonb)) LOOP
      IF coalesce((s->>'qty')::numeric, 0) <= 0 THEN CONTINUE; END IF;
      ssort := ssort + 1;
      INSERT INTO public.inv_po_schedules (po_id, po_line_id, due_date, qty, note, sort_order)
      VALUES (v_po, line_id, nullif(s->>'due_date', '')::date, (s->>'qty')::numeric, coalesce(s->>'note', ''), ssort);
      sched_total := sched_total + (s->>'qty')::numeric;
    END LOOP;
    IF ssort = 0 THEN
      INSERT INTO public.inv_po_schedules (po_id, po_line_id, due_date, qty, sort_order)
      VALUES (v_po, line_id, nullif(_p->>'expected_date', '')::date, qty, 1);
    ELSIF sched_total <> qty THEN
      RAISE EXCEPTION 'Delivery plan for an item adds up to % but the order is %', sched_total, qty;
    END IF;
  END LOOP;

  INSERT INTO public.inv_po_money (po_id, subtotal, tax_total, grand_total) VALUES (v_po, sub, taxt, sub + taxt)
  ON CONFLICT (po_id) DO UPDATE SET subtotal = EXCLUDED.subtotal, tax_total = EXCLUDED.tax_total, grand_total = EXCLUDED.grand_total;
  RETURN v_po;
END $$;

-- Send a draft to the vendor (or to approval above the limit).
CREATE OR REPLACE FUNCTION public.inv_po_submit(_po_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po public.inv_purchase_orders; total numeric; lim numeric; next_status text; vname text;
BEGIN
  IF NOT public.inv_can('purchase_orders', 'edit') THEN RAISE EXCEPTION 'You do not have permission to send purchase orders'; END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF po.status <> 'draft' THEN RETURN po.status; END IF;
  SELECT m.grand_total INTO total FROM public.inv_po_money m WHERE m.po_id = _po_id;
  SELECT nullif(s.value->>'po_amount', '')::numeric INTO lim FROM public.inv_settings s WHERE s.key = 'approval_thresholds';
  SELECT v.name INTO vname FROM public.inv_vendors v WHERE v.id = po.vendor_id;
  IF lim IS NOT NULL AND coalesce(total, 0) > lim AND NOT public.inv_can('purchase_orders', 'approve') THEN
    next_status := 'pending_approval';
    UPDATE public.inv_purchase_orders SET status = next_status, requires_approval = true, approval_status = 'pending' WHERE id = _po_id;
    PERFORM public.inv_notify(ARRAY(SELECT public.inv_staff_user_ids('purchase_orders', 'approve')), 'inventory_purchase_orders',
      'Purchase order waiting for approval · ' || po.po_number, 'Vendor ' || coalesce(vname, '') || '. Please approve or reject.',
      '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  ELSE
    next_status := 'open';
    UPDATE public.inv_purchase_orders SET status = next_status,
      approval_status = CASE WHEN requires_approval THEN 'approved' ELSE 'not_required' END,
      approved_by = CASE WHEN requires_approval THEN auth.uid() END, approved_at = CASE WHEN requires_approval THEN now() END
     WHERE id = _po_id;
    PERFORM public.inv_notify(ARRAY(SELECT public.inv_staff_user_ids('goods_receipts')), 'inventory_purchase_orders',
      'Purchase order raised · ' || po.po_number, 'Vendor ' || coalesce(vname, '') || '. Receive each delivery against this order.',
      '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  END IF;
  RETURN next_status;
END $$;

CREATE OR REPLACE FUNCTION public.inv_po_decide(_po_id uuid, _approve boolean, _reason text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po public.inv_purchase_orders;
BEGIN
  IF NOT public.inv_can('purchase_orders', 'approve') THEN RAISE EXCEPTION 'You do not have permission to approve purchase orders'; END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF po.status <> 'pending_approval' THEN RETURN po.status; END IF;
  IF _approve THEN
    UPDATE public.inv_purchase_orders SET status = 'open', approval_status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = _po_id;
  ELSE
    IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write why it is rejected'; END IF;
    UPDATE public.inv_purchase_orders SET status = 'cancelled', approval_status = 'rejected', rejected_by = auth.uid(), rejected_at = now(),
      rejection_reason = trim(_reason) WHERE id = _po_id;
  END IF;
  PERFORM public.inv_notify(ARRAY[po.created_by], 'inventory_purchase_orders',
    CASE WHEN _approve THEN 'Purchase order approved · ' ELSE 'Purchase order rejected · ' END || po.po_number,
    coalesce(nullif(trim(_reason), ''), ''), '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  RETURN CASE WHEN _approve THEN 'open' ELSE 'cancelled' END;
END $$;

-- Cancel (nothing received yet) or close short (stop waiting for the rest).
CREATE OR REPLACE FUNCTION public.inv_po_close(_po_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po public.inv_purchase_orders; got numeric; next_status text;
BEGIN
  IF NOT public.inv_can('purchase_orders', 'edit') THEN RAISE EXCEPTION 'You do not have permission to close purchase orders'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write a short reason'; END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF po.status IN ('cancelled', 'closed', 'received') THEN RETURN po.status; END IF;
  SELECT coalesce(sum(l.received_qty), 0) INTO got FROM public.inv_po_lines l WHERE l.po_id = _po_id;
  next_status := CASE WHEN got > 0 THEN 'closed' ELSE 'cancelled' END;
  UPDATE public.inv_purchase_orders SET status = next_status, closed_at = now(), close_reason = trim(_reason) WHERE id = _po_id;
  RETURN next_status;
END $$;

-- Receive one vendor delivery (challan) against an open PO. Payload:
-- {request_key, challan_number, invoice_number, vehicle_number, receipt_date, notes,
--  lines:[{po_line_id, accepted_qty, rejected_qty, reject_reason}]}
CREATE OR REPLACE FUNCTION public.inv_po_receive(_po_id uuid, _p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  po public.inv_purchase_orders; pl public.inv_po_lines; l jsonb; grn uuid; acc numeric; rej numeric;
  any_qty boolean := false; open_left numeric; price numeric; on_hand numeric; cur_cost numeric;
  sort int := 0; key text := nullif(_p->>'request_key', ''); total_acc numeric := 0; total_rej numeric := 0;
BEGIN
  IF key IS NOT NULL THEN
    SELECT g.id INTO grn FROM public.inv_goods_receipts g WHERE g.request_key = key;
    IF grn IS NOT NULL THEN RETURN grn; END IF;
  END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF NOT (public.inv_can('goods_receipts', 'edit') AND public.inv_can_act_for('warehouse', po.destination_warehouse_id, 'goods_receipts')) THEN
    RAISE EXCEPTION 'You do not have permission to receive deliveries';
  END IF;
  IF po.status NOT IN ('open', 'partially_received') THEN RAISE EXCEPTION 'This purchase order is not open for deliveries'; END IF;
  IF length(trim(coalesce(_p->>'challan_number', ''))) = 0 THEN RAISE EXCEPTION 'Type the vendor challan number'; END IF;

  INSERT INTO public.inv_goods_receipts (grn_number, po_id, vendor_id, warehouse_id, receipt_date, vendor_challan_number,
    vendor_invoice_number, vehicle_number, status, notes, received_by, received_at, kind, request_key)
  VALUES (public.inv_next_number('public.inv_grn_number_seq', 'GRN', 'inv_goods_receipts', 'grn_number'), po.id, po.vendor_id,
    po.destination_warehouse_id, coalesce(nullif(_p->>'receipt_date', '')::date, CURRENT_DATE), trim(_p->>'challan_number'),
    coalesce(_p->>'invoice_number', ''), coalesce(_p->>'vehicle_number', ''), 'received', coalesce(_p->>'notes', ''),
    auth.uid(), now(), 'vendor', key)
  RETURNING id INTO grn;

  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(_p->'lines', '[]'::jsonb)) LOOP
    acc := coalesce((l->>'accepted_qty')::numeric, 0); rej := coalesce((l->>'rejected_qty')::numeric, 0);
    IF acc < 0 OR rej < 0 THEN RAISE EXCEPTION 'Quantities cannot be negative'; END IF;
    IF acc + rej = 0 THEN CONTINUE; END IF;
    SELECT * INTO pl FROM public.inv_po_lines WHERE id = (l->>'po_line_id')::uuid AND inv_po_lines.po_id = _po_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'An item is not on this purchase order'; END IF;
    open_left := pl.ordered_qty - pl.accepted_qty;
    IF acc > open_left THEN RAISE EXCEPTION 'Accepted quantity (%) is more than still pending (%) for an item', acc, open_left; END IF;
    IF rej > 0 AND length(trim(coalesce(l->>'reject_reason', ''))) = 0 THEN RAISE EXCEPTION 'Give a reason for every rejected quantity'; END IF;
    any_qty := true; sort := sort + 1; total_acc := total_acc + acc; total_rej := total_rej + rej;
    INSERT INTO public.inv_goods_receipt_lines (grn_id, po_line_id, item_id, size_value, ordered_qty, received_qty, accepted_qty,
      rejected_qty, rejection_reason, sort_order)
    VALUES (grn, pl.id, pl.item_id, pl.size_value, pl.ordered_qty, acc + rej, acc, rej, trim(coalesce(l->>'reject_reason', '')), sort);
    UPDATE public.inv_po_lines SET received_qty = received_qty + acc + rej, accepted_qty = accepted_qty + acc WHERE id = pl.id;
    IF acc > 0 THEN
      -- weighted average cost across all stock of this item
      SELECT coalesce(sum(b.qty), 0) INTO on_hand FROM public.inv_stock_balances b
       WHERE b.item_id = pl.item_id AND b.location_type IN ('warehouse','branch','field_officer') AND b.qty > 0;
      PERFORM public.inv_post('PO_RECEIPT', 'warehouse', po.destination_warehouse_id, pl.item_id, pl.size_value, acc,
        'grn', grn, 'Delivery from vendor against ' || po.po_number);
      SELECT pp.unit_price INTO price FROM public.inv_po_line_prices pp WHERE pp.po_line_id = pl.id;
      SELECT c.standard_cost INTO cur_cost FROM public.inv_item_costs c WHERE c.item_id = pl.item_id FOR UPDATE;
      IF coalesce(price, 0) > 0 THEN
        INSERT INTO public.inv_item_costs (item_id, standard_cost, last_purchase_price, last_purchase_vendor_id, last_purchase_at)
        VALUES (pl.item_id, price, price, po.vendor_id, now())
        ON CONFLICT (item_id) DO UPDATE SET
          standard_cost = CASE WHEN on_hand + acc > 0 AND coalesce(cur_cost, 0) > 0
                               THEN round((on_hand * cur_cost + acc * price) / (on_hand + acc), 2) ELSE price END,
          last_purchase_price = price, last_purchase_vendor_id = po.vendor_id, last_purchase_at = now(), updated_at = now();
      END IF;
    END IF;
  END LOOP;
  IF NOT any_qty THEN RAISE EXCEPTION 'Type the quantity received for at least one item'; END IF;

  UPDATE public.inv_purchase_orders SET status = CASE
      WHEN NOT EXISTS (SELECT 1 FROM public.inv_po_lines x WHERE x.po_id = _po_id AND x.accepted_qty < x.ordered_qty) THEN 'received'
      ELSE 'partially_received' END
   WHERE id = _po_id;

  PERFORM public.inv_notify(ARRAY(SELECT po.created_by UNION SELECT public.inv_staff_user_ids('purchase_orders')),
    'inventory_goods_receipts', 'Delivery received · ' || po.po_number,
    format('%s accepted%s. Stock added to %s.', total_acc, CASE WHEN total_rej > 0 THEN format(', %s rejected', total_rej) ELSE '' END,
      coalesce(public.inv_location_label('warehouse', po.destination_warehouse_id), 'HQ')),
    '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  RETURN grn;
END $$;

-- Everything about one PO for its timeline page. Prices only for cost viewers.
CREATE OR REPLACE FUNCTION public.inv_po_timeline(_po_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE po public.inv_purchase_orders; costs boolean := public.inv_can_view_costs(); out jsonb;
BEGIN
  IF NOT (public.inv_can('purchase_orders', 'view') OR public.inv_can('goods_receipts', 'view')) THEN
    RAISE EXCEPTION 'You do not have permission to see purchase orders';
  END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_build_object(
    'po', jsonb_build_object('id', po.id, 'po_number', po.po_number, 'status', po.status, 'po_date', po.po_date,
      'created_at', po.created_at, 'expected_date', po.expected_date, 'notes', po.notes, 'close_reason', po.close_reason,
      'closed_at', po.closed_at, 'approval_status', po.approval_status, 'rejection_reason', po.rejection_reason,
      'vendor_id', po.vendor_id, 'vendor_name', (SELECT v.name FROM public.inv_vendors v WHERE v.id = po.vendor_id),
      'vendor_state', (SELECT v.state FROM public.inv_vendors v WHERE v.id = po.vendor_id),
      'warehouse_id', po.destination_warehouse_id, 'warehouse_name', public.inv_location_label('warehouse', po.destination_warehouse_id),
      'created_by_name', (SELECT c.full_name FROM auth.users u JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local' WHERE u.id = po.created_by LIMIT 1),
      'money', CASE WHEN costs THEN (SELECT to_jsonb(m) - 'po_id' FROM public.inv_po_money m WHERE m.po_id = po.id) END,
      'extra_costs', CASE WHEN costs THEN (SELECT coalesce(sum(e.amount), 0) FROM public.inv_cost_entries e WHERE e.ref_type = 'po' AND e.ref_id = po.id) END),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item_name', i.name, 'colour', i.colour,
        'size_value', l.size_value, 'ordered_qty', l.ordered_qty, 'received_qty', l.received_qty, 'accepted_qty', l.accepted_qty,
        'rejected_qty', l.received_qty - l.accepted_qty, 'pending_qty', greatest(l.ordered_qty - l.accepted_qty, 0),
        'unit_price', CASE WHEN costs THEN pp.unit_price END, 'tax_percent', CASE WHEN costs THEN pp.tax_percent END,
        'line_total', CASE WHEN costs THEN pp.line_total END) ORDER BY l.sort_order)
      FROM public.inv_po_lines l JOIN public.inv_items i ON i.id = l.item_id
      LEFT JOIN public.inv_po_line_prices pp ON pp.po_line_id = l.id WHERE l.po_id = po.id), '[]'::jsonb),
    'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'po_line_id', s.po_line_id, 'due_date', s.due_date,
        'qty', s.qty, 'note', s.note, 'sort_order', s.sort_order) ORDER BY s.due_date NULLS LAST, s.sort_order)
      FROM public.inv_po_schedules s WHERE s.po_id = po.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'grn_number', g.grn_number, 'receipt_date', g.receipt_date,
        'received_at', g.received_at, 'challan_number', g.vendor_challan_number, 'invoice_number', g.vendor_invoice_number,
        'vehicle_number', g.vehicle_number, 'notes', g.notes,
        'lines', (SELECT jsonb_agg(jsonb_build_object('po_line_id', gl.po_line_id, 'item_id', gl.item_id, 'size_value', gl.size_value,
            'accepted_qty', gl.accepted_qty, 'rejected_qty', gl.rejected_qty, 'reject_reason', gl.rejection_reason) ORDER BY gl.sort_order)
          FROM public.inv_goods_receipt_lines gl WHERE gl.grn_id = g.id)) ORDER BY g.received_at NULLS LAST, g.created_at)
      FROM public.inv_goods_receipts g WHERE g.po_id = po.id), '[]'::jsonb)
  ) INTO out;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION public.inv_po_save(jsonb), public.inv_po_submit(uuid), public.inv_po_decide(uuid, boolean, text),
  public.inv_po_close(uuid, text), public.inv_po_receive(uuid, jsonb), public.inv_po_timeline(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_po_save(jsonb), public.inv_po_submit(uuid), public.inv_po_decide(uuid, boolean, text),
  public.inv_po_close(uuid, text), public.inv_po_receive(uuid, jsonb), public.inv_po_timeline(uuid) TO authenticated;
