-- Uniform Manager 7/7: who-got-what tracking, the inventory money view
-- (inventory::view_costs only), the leadership dashboard card
-- (dashboard::w_inventory_summary) and daily low-stock / cap alerts from the
-- database (cron) instead of on page visit.

-- Movement history (paged). Payload:
-- {from, to, holder_type?, holder_id?, item_id?, limit, offset}
-- Scope: stock_ledger View sees everything within its branch limit; anyone
-- else sees only their own stock (officer: own + his guards; guard: own).
CREATE OR REPLACE FUNCTION public.inv_tracking(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f timestamptz := coalesce(nullif(_p->>'from', '')::date, CURRENT_DATE - 30)::timestamptz;
  t timestamptz := (coalesce(nullif(_p->>'to', '')::date, CURRENT_DATE) + 1)::timestamptz;
  ht text := nullif(_p->>'holder_type', ''); hid uuid := nullif(_p->>'holder_id', '')::uuid; item uuid := nullif(_p->>'item_id', '')::uuid;
  lim int := least(greatest(coalesce((_p->>'limit')::int, 100), 1), 500); off int := greatest(coalesce((_p->>'offset')::int, 0), 0);
  me uuid := public.current_user_candidate_id(); all_scope boolean := public.inv_can('stock_ledger', 'view');
  scoped boolean := public.current_user_has_branch_scope(); costs boolean := public.inv_can_view_costs(); out jsonb;
BEGIN
  WITH m AS (
    SELECT m.* FROM public.inv_stock_movements m
     WHERE m.movement_date >= f AND m.movement_date < t
       AND (ht IS NULL OR m.location_type = ht OR (ht <> 'defective' AND m.location_type = 'defective' AND m.location_id = hid))
       AND (hid IS NULL OR m.location_id = hid)
       AND (item IS NULL OR m.item_id = item)
       AND (
         (all_scope AND (NOT scoped OR public.is_inv_location_in_current_user_scope(m.location_type, m.location_id)
                         OR (m.location_type IN ('warehouse','defective','scrap') AND NOT scoped)))
         OR m.location_id = me
         OR (m.location_type = 'guard' AND m.location_id IN (SELECT public.current_user_assigned_guard_ids()))
         OR (m.location_type = 'branch' AND m.location_id IN (SELECT public.inv_my_branch_ids())))
  ), page AS (
    SELECT * FROM m ORDER BY m.movement_date DESC, m.id LIMIT lim OFFSET off
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM m), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'at', p.movement_date, 'type', p.movement_type, 'place_type', p.location_type, 'place_id', p.location_id,
      'place', public.inv_location_label(p.location_type, p.location_id), 'item_id', p.item_id, 'item_name', i.name, 'colour', i.colour,
      'size_value', p.size_value, 'qty', p.qty_change, 'notes', p.notes, 'reference_type', p.reference_type, 'reference_id', p.reference_id,
      'document', CASE p.reference_type
          WHEN 'transfer' THEN (SELECT x.transfer_number FROM public.inv_transfers x WHERE x.id = p.reference_id)
          WHEN 'issuance' THEN (SELECT x.issuance_number FROM public.inv_issuances x WHERE x.id = p.reference_id)
          WHEN 'grn' THEN (SELECT x.grn_number FROM public.inv_goods_receipts x WHERE x.id = p.reference_id)
          WHEN 'vendor_return' THEN (SELECT x.return_number FROM public.inv_vendor_returns x WHERE x.id = p.reference_id)
          ELSE '' END,
      'value', CASE WHEN costs THEN round(abs(p.qty_change) * coalesce(c.standard_cost, 0), 2) END
    ) ORDER BY p.movement_date DESC, p.id), '[]'::jsonb))
    INTO out
    FROM page p JOIN public.inv_items i ON i.id = p.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = p.item_id;
  RETURN out;
END $$;

-- Per-holder summary: what came in, what went out, what is held now.
-- _type: branch | field_officer | guard | warehouse
CREATE OR REPLACE FUNCTION public.inv_holder_summary(_type text, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE costs boolean := public.inv_can_view_costs(); scoped boolean := public.current_user_has_branch_scope(); out jsonb;
BEGIN
  IF NOT public.inv_can('stock_ledger', 'view') THEN RAISE EXCEPTION 'You do not have permission to see stock tracking'; END IF;
  WITH mv AS (
    SELECT m.location_id, sum(greatest(m.qty_change, 0)) qin, sum(greatest(-m.qty_change, 0)) qout,
           sum(greatest(m.qty_change, 0) * coalesce(c.standard_cost, 0)) vin, max(m.movement_date) last_at
      FROM public.inv_stock_movements m LEFT JOIN public.inv_item_costs c ON c.item_id = m.item_id
     WHERE m.location_type = _type AND m.movement_date >= _from::timestamptz AND m.movement_date < (_to + 1)::timestamptz
     GROUP BY m.location_id
  ), held AS (
    SELECT b.location_id, sum(b.qty) qty, sum(b.qty * coalesce(c.standard_cost, 0)) val
      FROM public.inv_stock_balances b LEFT JOIN public.inv_item_costs c ON c.item_id = b.item_id
     WHERE b.location_type = _type AND b.qty <> 0 GROUP BY b.location_id
  ), ids AS (SELECT location_id FROM mv UNION SELECT location_id FROM held)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', ids.location_id, 'name', public.inv_location_label(_type, ids.location_id),
      'received', coalesce(mv.qin, 0), 'sent', coalesce(mv.qout, 0), 'on_hand', coalesce(held.qty, 0), 'last_at', mv.last_at,
      'value_received', CASE WHEN costs THEN round(coalesce(mv.vin, 0), 2) END,
      'value_on_hand', CASE WHEN costs THEN round(coalesce(held.val, 0), 2) END)
      ORDER BY mv.last_at DESC NULLS LAST), '[]'::jsonb)
    INTO out
    FROM ids LEFT JOIN mv ON mv.location_id = ids.location_id LEFT JOIN held ON held.location_id = ids.location_id
   WHERE NOT scoped OR public.is_inv_location_in_current_user_scope(_type, ids.location_id);
  RETURN out;
END $$;

-- Inventory money view (cost viewers only).
CREATE OR REPLACE FUNCTION public.inv_money_summary(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE out jsonb; f timestamptz := _from::timestamptz; t timestamptz := (_to + 1)::timestamptz;
BEGIN
  IF NOT public.inv_can_view_costs() THEN RAISE EXCEPTION 'Prices and margins need the "See costs" permission'; END IF;
  WITH issued AS (
    SELECT i.id, i.source_type, i.source_id, i.destination_id AS guard_id, l.qty,
           l.qty * coalesce(nullif(l.issue_price, 0), it.standard_issue_price, 0) AS issue_value,
           l.qty * coalesce(ilc.unit_cost, 0) AS cost_value
      FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id
      JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_issue_line_costs ilc ON ilc.issuance_line_id = l.id
     WHERE i.kind = 'issue' AND i.status = 'completed' AND i.destination_type IN ('guard','security_guard')
       AND coalesce(i.acknowledged_at, i.created_at) >= f AND coalesce(i.acknowledged_at, i.created_at) < t
  ), bought AS (
    SELECT coalesce(sum(gl.accepted_qty * coalesce(pp.unit_price, 0)), 0) AS amount, coalesce(sum(gl.accepted_qty), 0) AS qty
      FROM public.inv_goods_receipts g JOIN public.inv_goods_receipt_lines gl ON gl.grn_id = g.id
      LEFT JOIN public.inv_po_line_prices pp ON pp.po_line_id = gl.po_line_id
     WHERE g.kind = 'vendor' AND g.receipt_date >= _from AND g.receipt_date <= _to
  ), extra AS (
    SELECT coalesce(sum(e.amount) FILTER (WHERE e.kind = 'transport'), 0) AS transport,
           coalesce(sum(e.amount) FILTER (WHERE e.kind = 'other'), 0) AS other
      FROM public.inv_cost_entries e WHERE e.entry_date >= _from AND e.entry_date <= _to
  ), vret AS (
    SELECT coalesce(sum(vl.qty * coalesce(c.last_purchase_price, c.standard_cost, 0)), 0) AS amount
      FROM public.inv_vendor_returns v JOIN public.inv_vendor_return_lines vl ON vl.return_id = v.id
      LEFT JOIN public.inv_item_costs c ON c.item_id = vl.item_id
     WHERE v.return_date >= _from AND v.return_date <= _to
  ), guard_branch AS (
    SELECT DISTINCT ON (s.guard_id) s.guard_id, u.branch_id
      FROM issued s JOIN public.candidates c ON c.id = s.guard_id LEFT JOIN public.units u ON u.id = c.unit_id
  )
  SELECT jsonb_build_object(
    'from', _from, 'to', _to,
    'purchase_cost', (SELECT round(amount, 2) FROM bought), 'purchased_qty', (SELECT qty FROM bought),
    'issue_value', round(coalesce((SELECT sum(issue_value) FROM issued), 0), 2),
    'cost_of_issued', round(coalesce((SELECT sum(cost_value) FROM issued), 0), 2),
    'issued_qty', coalesce((SELECT sum(qty) FROM issued), 0),
    'transport', (SELECT transport FROM extra), 'other', (SELECT other FROM extra),
    'vendor_returns', (SELECT round(amount, 2) FROM vret),
    'margin', round(coalesce((SELECT sum(issue_value) - sum(cost_value) FROM issued), 0) - (SELECT transport + other FROM extra), 2),
    'stock_value', (SELECT coalesce(jsonb_object_agg(x.location_type, x.val), '{}'::jsonb) FROM (
        SELECT b.location_type, round(sum(b.qty * coalesce(c.standard_cost, 0)), 2) val
          FROM public.inv_stock_balances b LEFT JOIN public.inv_item_costs c ON c.item_id = b.item_id
         WHERE b.qty > 0 GROUP BY b.location_type) x),
    'by_branch', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', y.branch_id, 'name', coalesce(br.name, 'No branch'),
        'issue_value', round(y.iv, 2), 'cost', round(y.cv, 2), 'transport', round(coalesce(tr.amt, 0), 2),
        'margin', round(y.iv - y.cv - coalesce(tr.amt, 0), 2)) ORDER BY y.iv DESC), '[]'::jsonb)
      FROM (SELECT gb.branch_id, sum(s.issue_value) iv, sum(s.cost_value) cv FROM issued s LEFT JOIN guard_branch gb ON gb.guard_id = s.guard_id
             GROUP BY gb.branch_id) y
      LEFT JOIN public.branches br ON br.id = y.branch_id
      LEFT JOIN (SELECT e.branch_id, sum(e.amount) amt FROM public.inv_cost_entries e WHERE e.entry_date >= _from AND e.entry_date <= _to GROUP BY e.branch_id) tr
        ON tr.branch_id = y.branch_id),
    'by_giver', (SELECT coalesce(jsonb_agg(jsonb_build_object('type', z.source_type, 'id', z.source_id,
        'name', public.inv_location_label(z.source_type, z.source_id), 'issue_value', round(z.iv, 2), 'cost', round(z.cv, 2),
        'margin', round(z.iv - z.cv, 2), 'qty', z.q) ORDER BY z.iv DESC), '[]'::jsonb)
      FROM (SELECT s.source_type, s.source_id, sum(s.issue_value) iv, sum(s.cost_value) cv, sum(s.qty) q FROM issued s GROUP BY 1, 2) z),
    'by_employee', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.guard_id, 'name', public.inv_location_label('guard', w.guard_id),
        'issue_value', round(w.iv, 2), 'cost', round(w.cv, 2), 'qty', w.q) ORDER BY w.iv DESC), '[]'::jsonb)
      FROM (SELECT s.guard_id, sum(s.issue_value) iv, sum(s.cost_value) cv, sum(s.qty) q FROM issued s GROUP BY 1 ORDER BY 2 DESC LIMIT 200) w)
  ) INTO out;
  RETURN out;
END $$;

-- Leadership / inventory dashboard card (value only with view_costs).
CREATE OR REPLACE FUNCTION public.inv_dashboard_card()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE hq uuid := public.inv_hq_id(); costs boolean := public.inv_can_view_costs();
BEGIN
  IF NOT public.current_user_module_access('inventory', 'view') THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'stock_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b WHERE b.location_type IN ('warehouse','branch','field_officer') AND b.qty > 0),
    'hq_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b WHERE b.location_type = 'warehouse' AND b.location_id = hq AND b.qty > 0),
    'stock_value', CASE WHEN costs THEN (SELECT round(coalesce(sum(b.qty * coalesce(c.standard_cost, 0)), 0), 0)
        FROM public.inv_stock_balances b LEFT JOIN public.inv_item_costs c ON c.item_id = b.item_id
       WHERE b.location_type IN ('warehouse','branch','field_officer') AND b.qty > 0) END,
    'damaged_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b WHERE b.location_type = 'defective' AND b.qty > 0),
    'low_stock', (SELECT count(*) FROM public.inv_low_stock_rows()),
    'open_requests', (SELECT count(*) FROM public.inv_requests r WHERE r.status IN ('open','on_the_way')),
    'waiting_handovers', (SELECT count(DISTINCT i.batch_id) FROM public.inv_issuances i WHERE i.status = 'issued' AND i.batch_id IS NOT NULL),
    'in_transit', (SELECT count(*) FROM public.inv_transfers t WHERE t.status = 'in_transit'),
    'open_pos', (SELECT count(*) FROM public.inv_purchase_orders p WHERE p.status IN ('open','partially_received','pending_approval')));
END $$;

-- HQ sizes at or below their reorder level (size row level, else product level).
CREATE OR REPLACE FUNCTION public.inv_low_stock_rows()
RETURNS TABLE(item_id uuid, item_name text, size_value text, qty numeric, reorder_level numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH lv AS (
    SELECT i.id item_id, i.name, coalesce(s.size_value, '') size_value,
           coalesce(nullif(s.reorder_level, 0), i.default_reorder_level, 0) lvl
      FROM public.inv_items i LEFT JOIN public.inv_item_sizes s ON s.item_id = i.id AND s.enabled
     WHERE i.enabled AND (NOT i.is_sized OR s.id IS NOT NULL)
  )
  SELECT lv.item_id, lv.name, lv.size_value, coalesce(b.qty, 0), lv.lvl
    FROM lv LEFT JOIN public.inv_stock_balances b ON b.location_type = 'warehouse' AND b.location_id = public.inv_hq_id()
         AND b.item_id = lv.item_id AND b.size_value = lv.size_value
   WHERE lv.lvl > 0 AND coalesce(b.qty, 0) <= lv.lvl;
$$;

-- Daily alerts (cron). Low stock at HQ → inventory staff; stock-value caps
-- (valued at the internal issue price, never purchase cost) → owners + staff.
-- One notice per day per subject (dedup on entity_id).
CREATE OR REPLACE FUNCTION public.inv_send_stock_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today text := to_char(CURRENT_DATE, 'YYYY-MM-DD'); n int := 0; low int; names text; staff uuid[]; r record; st text; ent text;
BEGIN
  IF coalesce((SELECT (s.value->>'enabled')::boolean FROM public.inv_settings s WHERE s.key = 'low_stock_alert'), true) IS NOT TRUE THEN RETURN 0; END IF;
  staff := ARRAY(SELECT public.inv_staff_user_ids('stock_report'));
  SELECT count(*), string_agg(x.item_name || CASE WHEN x.size_value <> '' THEN ' ' || x.size_value ELSE '' END || ' (' || x.qty || ')', ', ')
    INTO low, names FROM (SELECT * FROM public.inv_low_stock_rows() ORDER BY qty LIMIT 8) x;
  SELECT count(*) INTO low FROM public.inv_low_stock_rows();
  IF low > 0 AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_type = 'inventory_low_stock' AND entity_id = 'low:' || today) THEN
    INSERT INTO public.notifications(user_id, type, title, message, link, entity_type, entity_id)
    SELECT DISTINCT u, 'inventory_stock', 'Low stock at HQ · ' || low || ' sizes', names, '/admin/inventory/stock?low=1', 'inventory_low_stock', 'low:' || today
      FROM unnest(staff) u WHERE u IS NOT NULL;
    n := n + 1;
  END IF;

  FOR r IN
    WITH vals AS (
      SELECT b.location_type kind, b.location_id id, sum(b.qty * coalesce(i.standard_issue_price, 0)) val
        FROM public.inv_stock_balances b JOIN public.inv_items i ON i.id = b.item_id
       WHERE b.location_type IN ('branch','field_officer') AND b.qty > 0 GROUP BY 1, 2
    )
    SELECT v.kind, v.id, v.val, coalesce(own.min_value, def.min_value, 0) mn, coalesce(own.max_value, def.max_value, 0) mx
      FROM vals v
      LEFT JOIN public.inv_caps own ON own.scope_type = v.kind AND own.scope_id = v.id
      LEFT JOIN public.inv_caps def ON def.scope_type = v.kind AND def.scope_id IS NULL
  LOOP
    st := CASE WHEN r.mx > 0 AND r.val >= r.mx THEN 'red' WHEN r.mn > 0 AND r.val >= r.mn THEN 'amber' END;
    CONTINUE WHEN st IS NULL;
    ent := 'cap:' || r.kind || ':' || r.id || ':' || st || ':' || today;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.notifications WHERE entity_type = 'inventory_cap' AND entity_id = ent);
    INSERT INTO public.notifications(user_id, type, title, message, link, entity_type, entity_id)
    SELECT DISTINCT u, 'inventory_cap',
      CASE WHEN st = 'red' THEN 'Stock cap exceeded: ' ELSE 'Stock cap nearing: ' END || coalesce(public.inv_location_label(r.kind, r.id), ''),
      format('Holding ₹%s of stock (cap ₹%s).', round(r.val), round(r.mx)), '/admin/inventory/caps', 'inventory_cap', ent
      FROM unnest(staff || ARRAY(SELECT public.inv_location_user_ids(r.kind, r.id))) u WHERE u IS NOT NULL;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.inv_send_stock_alerts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_tracking(jsonb), public.inv_holder_summary(text, date, date), public.inv_money_summary(date, date),
  public.inv_dashboard_card(), public.inv_low_stock_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_tracking(jsonb), public.inv_holder_summary(text, date, date), public.inv_money_summary(date, date),
  public.inv_dashboard_card(), public.inv_low_stock_rows() TO authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('inventory-stock-alerts') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'inventory-stock-alerts');
  PERFORM cron.schedule('inventory-stock-alerts', '0 4 * * *', 'SELECT public.inv_send_stock_alerts()');
END $$;
