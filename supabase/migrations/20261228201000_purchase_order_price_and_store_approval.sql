-- Owner 28-Dec: a purchase order always has a price for every item, and every order is approved by a store person
-- other than the one who made or sent it. Who is a store person = Access Control (Inventory > Purchase Orders > Approve),
-- with no shortcut for admins; the Super Admin stays as a backup. Orders already open are not touched.
ALTER TABLE public.inv_purchase_orders ADD COLUMN IF NOT EXISTS submitted_by uuid;

CREATE OR REPLACE FUNCTION public.inv_po_decide_block(po public.inv_purchase_orders) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN NOT (public.current_user_is_super_admin()
              OR coalesce(public.current_user_action_allowed('inventory', 'purchase_orders', 'approve'), false))
      THEN 'Only the store team can approve purchase orders'
    WHEN auth.uid() IN (po.created_by, po.submitted_by)
      THEN 'You made this order, so another store person has to approve it' END;
$$;
REVOKE ALL ON FUNCTION public.inv_po_decide_block(public.inv_purchase_orders) FROM PUBLIC, anon, authenticated;

-- What the approver has to see before deciding: this one waiting order with its prices, and nothing else.
CREATE OR REPLACE FUNCTION public.inv_po_decision(_po_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE po public.inv_purchase_orders; why text;
BEGIN
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id;
  IF NOT FOUND OR po.status <> 'pending_approval' OR NOT public.inv_can('purchase_orders', 'view') THEN RETURN NULL; END IF;
  why := public.inv_po_decide_block(po);
  IF why IS NOT NULL THEN RETURN jsonb_build_object('can_decide', false, 'why', why); END IF;
  RETURN jsonb_build_object('can_decide', true,
    'total', (SELECT m.grand_total FROM public.inv_po_money m WHERE m.po_id = _po_id),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'size', pl.size_value, 'qty', pl.ordered_qty,
                'price', pp.unit_price, 'tax', pp.tax_percent, 'total', pp.line_total) ORDER BY pl.sort_order), '[]')
               FROM public.inv_po_lines pl JOIN public.inv_items i ON i.id = pl.item_id
               LEFT JOIN public.inv_po_line_prices pp ON pp.po_line_id = pl.id WHERE pl.po_id = _po_id));
END $$;
REVOKE ALL ON FUNCTION public.inv_po_decision(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_po_decision(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.inv_po_save(_p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_po uuid := nullif(_p->>'id', '')::uuid; po public.inv_purchase_orders; l jsonb; s jsonb;
  line_id uuid; qty numeric; price numeric; tax numeric; rc record; sched_total numeric; sort int := 0; ssort int;
  sub numeric := 0; taxt numeric := 0; old_prices jsonb := '{}'; old_line jsonb;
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
    -- A price left blank while editing keeps the one saved before (same vendor), for people who cannot read prices back.
    IF po.vendor_id = vendor THEN
      SELECT coalesce(jsonb_object_agg(pl.item_id::text || '|' || pl.size_value, jsonb_build_object('p', pp.unit_price, 't', pp.tax_percent)), '{}')
        INTO old_prices FROM public.inv_po_lines pl JOIN public.inv_po_line_prices pp ON pp.po_line_id = pl.id
       WHERE pl.po_id = v_po AND pp.unit_price > 0;
    END IF;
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
    old_line := old_prices -> ((l->>'item_id') || '|' || coalesce(l->>'size_value', ''));
    price := coalesce(nullif(l->>'unit_price', '')::numeric, (old_line->>'p')::numeric, rc.unit_price, 0);
    tax := coalesce(nullif(l->>'tax_percent', '')::numeric, (old_line->>'t')::numeric, rc.tax_percent, 0);
    IF price <= 0 THEN
      RAISE EXCEPTION 'Type the price per piece for % - a purchase order cannot be saved without a price',
        coalesce((SELECT i.name FROM public.inv_items i WHERE i.id = (l->>'item_id')::uuid), 'every item') || coalesce(' ' || nullif(l->>'size_value', ''), '');
    END IF;
    IF tax < 0 THEN RAISE EXCEPTION 'Tax cannot be below zero'; END IF;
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
END $function$;
CREATE OR REPLACE FUNCTION public.inv_po_submit(_po_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE po public.inv_purchase_orders; vname text; deciders uuid[];
BEGIN
  IF NOT public.inv_can('purchase_orders', 'edit') THEN RAISE EXCEPTION 'You do not have permission to send purchase orders'; END IF;
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF po.status <> 'draft' THEN RETURN po.status; END IF;
  IF EXISTS (SELECT 1 FROM public.inv_po_lines pl LEFT JOIN public.inv_po_line_prices pp ON pp.po_line_id = pl.id
              WHERE pl.po_id = _po_id AND coalesce(pp.unit_price, 0) <= 0) THEN
    RAISE EXCEPTION 'Type the price of every item first - a purchase order cannot be sent without prices';
  END IF;
  SELECT v.name INTO vname FROM public.inv_vendors v WHERE v.id = po.vendor_id;
  UPDATE public.inv_purchase_orders SET status = 'pending_approval', requires_approval = true, approval_status = 'pending', submitted_by = auth.uid()
   WHERE id = _po_id;
  deciders := ARRAY(SELECT x FROM public.inv_staff_user_ids('purchase_orders', 'approve') x WHERE x IS DISTINCT FROM po.created_by AND x IS DISTINCT FROM auth.uid());
  PERFORM public.inv_notify(deciders, 'inventory_purchase_orders',
    'Purchase order waiting for approval · ' || po.po_number, 'Vendor ' || coalesce(vname, '') || '. Please check the prices, then approve or reject.',
    '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  RETURN 'pending_approval';
END $function$;
CREATE OR REPLACE FUNCTION public.inv_po_decide(_po_id uuid, _approve boolean, _reason text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE po public.inv_purchase_orders; why text;
BEGIN
  SELECT * INTO po FROM public.inv_purchase_orders WHERE id = _po_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF po.status <> 'pending_approval' THEN RETURN po.status; END IF;
  why := public.inv_po_decide_block(po);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  IF _approve THEN
    UPDATE public.inv_purchase_orders SET status = 'open', approval_status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = _po_id;
  ELSE
    IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write why it is rejected'; END IF;
    UPDATE public.inv_purchase_orders SET status = 'cancelled', approval_status = 'rejected', rejected_by = auth.uid(), rejected_at = now(),
      rejection_reason = trim(_reason) WHERE id = _po_id;
  END IF;
  IF _approve THEN
    PERFORM public.inv_notify(ARRAY(SELECT x FROM public.inv_staff_user_ids('goods_receipts') x WHERE x IS DISTINCT FROM po.created_by), 'inventory_purchase_orders',
      'Purchase order approved · ' || po.po_number, 'Receive each delivery against this order.',
      '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  END IF;
  PERFORM public.inv_notify(ARRAY[po.created_by], 'inventory_purchase_orders',
    CASE WHEN _approve THEN 'Purchase order approved · ' ELSE 'Purchase order rejected · ' END || po.po_number,
    coalesce(nullif(trim(_reason), ''), ''), '/admin/inventory/purchase-orders?id=' || _po_id, 'inv_purchase_order', _po_id::text);
  RETURN CASE WHEN _approve THEN 'open' ELSE 'cancelled' END;
END $function$;

-- Store team only: the Inventory department's Head approves by post; other roles no longer do.
UPDATE public.role_permissions SET can_approve = false, updated_at = now()
 WHERE module_key = 'inventory' AND sub_module_key = 'purchase_orders' AND role_key IN ('admin', 'leadership') AND can_approve;
UPDATE public.access_overrides SET can_approve = false, updated_at = now()
 WHERE module_key = 'inventory' AND sub_module_key = 'purchase_orders' AND scope_type = 'designation' AND can_approve
   AND department_id IS DISTINCT FROM (SELECT id FROM public.departments WHERE name = 'Inventory');
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT DISTINCT 'designation', c.designation_id, c.department_id, 'inventory', 'purchase_orders', true, false, false, true
  FROM public.candidates c JOIN public.departments d ON d.id = c.department_id JOIN public.designations g ON g.id = c.designation_id
 WHERE d.name = 'Inventory' AND g.name = 'Head' AND c.status = 'active' AND coalesce(c.is_enabled, true)
   AND NOT EXISTS (SELECT 1 FROM public.access_overrides o WHERE o.scope_type = 'designation' AND o.scope_id = c.designation_id
                    AND o.department_id = c.department_id AND o.module_key = 'inventory' AND o.sub_module_key = 'purchase_orders');
