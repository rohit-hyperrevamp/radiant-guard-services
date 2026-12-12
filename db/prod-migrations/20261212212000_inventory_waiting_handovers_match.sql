-- Waiting hand-overs: the Command Center counts the same rows as the Give to guard page
-- (older hand-overs without a batch included), and such an older hand-over can be cancelled
-- with its stock put back (QA 12-Dec: ISS-0003 stuck since 19 Nov, counted 1 on the page, 0 on the card).
-- Backups: scratchpad bkp_inv_dashboard_card.sql, bkp_inv_guard_handover_cancel.sql
CREATE OR REPLACE FUNCTION public.inv_guard_handover_cancel(_batch_id uuid, _reason text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE iss public.inv_issuances; ht text; hid uuid; m record;
BEGIN
  SELECT * INTO iss FROM public.inv_issuances i WHERE i.batch_id = _batch_id ORDER BY i.kind LIMIT 1;
  IF NOT FOUND THEN
    -- An older hand-over made before the code flow has no batch: the id is the issuance itself.
    SELECT * INTO iss FROM public.inv_issuances i WHERE i.id = _batch_id AND i.batch_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Hand-over not found'; END IF;
    IF iss.status <> 'issued' THEN RAISE EXCEPTION 'This hand-over is already finished'; END IF;
    ht := CASE WHEN iss.kind = 'issue' THEN iss.source_type ELSE iss.destination_type END;
    hid := CASE WHEN iss.kind = 'issue' THEN iss.source_id ELSE iss.destination_id END;
    IF NOT public.inv_can_act_for(ht, hid, 'issuances') THEN RAISE EXCEPTION 'You cannot cancel this hand-over'; END IF;
    -- Those hand-overs moved stock when they were made; put back exactly what moved.
    FOR m IN SELECT location_type, location_id, item_id, size_value, sum(qty_change) q
               FROM public.inv_stock_movements WHERE reference_id = iss.id
              GROUP BY 1, 2, 3, 4 HAVING sum(qty_change) <> 0 LOOP
      PERFORM public.inv_post('ADJUSTMENT', m.location_type, m.location_id, m.item_id, coalesce(m.size_value, ''), -m.q,
        'issuance', iss.id, 'Cancelled hand-over ' || coalesce(iss.issuance_number, '') || ' — stock put back');
    END LOOP;
    UPDATE public.inv_issuances SET status = 'cancelled', cancelled_at = now(), cancel_reason = coalesce(_reason, '')
     WHERE id = iss.id AND status = 'issued';
    RETURN 'cancelled';
  END IF;
  ht := CASE WHEN iss.kind = 'issue' THEN iss.source_type ELSE iss.destination_type END;
  hid := CASE WHEN iss.kind = 'issue' THEN iss.source_id ELSE iss.destination_id END;
  IF NOT public.inv_can_act_for(ht, hid, 'issuances') THEN RAISE EXCEPTION 'You cannot cancel this hand-over'; END IF;
  UPDATE public.inv_issuances SET status = 'cancelled', cancelled_at = now(), cancel_reason = coalesce(_reason, '')
   WHERE batch_id = _batch_id AND status = 'issued';
  DELETE FROM public.inv_handover_codes WHERE batch_id = _batch_id;
  RETURN 'cancelled';
END $function$;

CREATE OR REPLACE FUNCTION public.inv_dashboard_card()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE hq uuid := public.inv_hq_id(); costs boolean := public.inv_can_view_costs();
        everything boolean := public.is_admin_user()
          OR (public.inv_can('stock_report', 'view') AND NOT public.current_user_has_branch_scope());
BEGIN
  IF NOT public.current_user_module_access('inventory', 'view') THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'scoped', NOT everything,
    'stock_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b
       WHERE b.location_type IN ('warehouse','branch','field_officer') AND b.qty > 0
         AND (everything OR public.inv_in_my_scope(b.location_type, b.location_id))),
    'hq_pieces', CASE WHEN everything THEN (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b
       WHERE b.location_type = 'warehouse' AND b.location_id = hq AND b.qty > 0) END,
    'stock_value', CASE WHEN costs THEN (SELECT round(coalesce(sum(b.qty * coalesce(c.standard_cost, 0)), 0), 0)
        FROM public.inv_stock_balances b LEFT JOIN public.inv_item_costs c ON c.item_id = b.item_id
       WHERE b.location_type IN ('warehouse','branch','field_officer') AND b.qty > 0
         AND (everything OR public.inv_in_my_scope(b.location_type, b.location_id))) END,
    'damaged_pieces', (SELECT coalesce(sum(b.qty), 0) FROM public.inv_stock_balances b
       WHERE b.location_type = 'defective' AND b.qty > 0
         AND (everything OR public.inv_in_my_scope('defective', b.location_id))),
    'low_stock', CASE WHEN everything THEN (SELECT count(*) FROM public.inv_low_stock_rows()) ELSE 0 END,
    'open_requests', (SELECT count(*) FROM public.inv_requests r WHERE r.status IN ('open','on_the_way')
         AND (everything OR public.inv_can_act_for(r.holder_type, r.holder_id, 'demands'))),
    'waiting_handovers', (SELECT count(DISTINCT coalesce(i.batch_id, i.id)) FROM public.inv_issuances i
       WHERE i.status = 'issued'
         AND (everything
           OR (i.kind = 'issue' AND public.inv_in_my_scope(i.source_type, i.source_id))
           OR (i.kind <> 'issue' AND public.inv_in_my_scope(i.destination_type, i.destination_id)))),
    'in_transit', (SELECT count(*) FROM public.inv_transfers t WHERE t.status = 'in_transit'
         AND (everything OR public.inv_in_my_scope(t.source_type, t.source_id) OR public.inv_in_my_scope(t.destination_type, t.destination_id))),
    'open_pos', CASE WHEN everything THEN (SELECT count(*) FROM public.inv_purchase_orders p
       WHERE p.status IN ('open','partially_received','pending_approval')) ELSE 0 END);
END $function$;
