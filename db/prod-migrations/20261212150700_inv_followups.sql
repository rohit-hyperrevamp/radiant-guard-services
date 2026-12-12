-- Uniform Manager 8/8: follow-ups for the pages.
--   * inv_places_i_can_act_for(sub)  — the "From" list in Send stock / Give to
--     guard: only places the signed-in person may move stock out of.
--   * inv_recent_handovers(limit)    — the Give-to-guard history with names,
--     so pages never read candidates directly (staff_data_gate hides them).
--   * inv_person_holdings(person)    — what an employee still holds (exit
--     checklist "Not returned"); read needs Employees or Inventory view.
--   * inv_dashboard_card()           — counts limited to the person's own
--     branches unless they can see all stock.

-- Is a stock place inside the signed-in person's reach for summaries?
-- "See everything" = admin, or Stock view without a branch limit.
CREATE OR REPLACE FUNCTION public.inv_in_my_scope(_type text, _id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_admin_user() OR (public.inv_can('stock_report', 'view') AND NOT public.current_user_has_branch_scope()) THEN
    RETURN true;
  END IF;
  RETURN CASE _type
    WHEN 'branch' THEN _id IN (SELECT public.inv_my_branch_ids())
    WHEN 'field_officer' THEN _id = public.current_user_candidate_id() OR public.is_candidate_in_current_user_branch(_id)
    WHEN 'guard' THEN _id = public.current_user_candidate_id() OR public.is_candidate_in_current_user_branch(_id)
      OR EXISTS (SELECT 1 FROM public.candidates g WHERE g.id = _id AND g.reports_to = public.current_user_candidate_id())
    WHEN 'defective' THEN public.inv_in_my_scope(coalesce(public.inv_holder_type(_id), 'warehouse'), _id)
    ELSE false END;
END $$;

-- Places the signed-in person may move stock out of (server decides; the
-- page only shows these).
CREATE OR REPLACE FUNCTION public.inv_places_i_can_act_for(_sub text DEFAULT 'transfers')
RETURNS TABLE(location_type text, location_id uuid, label text, sub text, is_default boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
-- Same rules as inv_can_act_for, evaluated once (not per row).
DECLARE me uuid := public.current_user_candidate_id();
        scoped boolean := public.current_user_has_branch_scope();
        can_edit boolean := public.inv_can(_sub, 'edit');
        wide boolean := public.is_admin_user() OR (public.inv_can(_sub, 'edit') AND NOT public.current_user_has_branch_scope());
BEGIN
  RETURN QUERY
  SELECT 'warehouse'::text, w.id, w.name, w.warehouse_code, coalesce(w.is_default, false)
    FROM public.inv_warehouses w
   WHERE wide AND coalesce(w.enabled, true)
   ORDER BY coalesce(w.is_default, false) DESC, w.name;
  RETURN QUERY
  SELECT 'branch'::text, b.id, b.name, b.code, false
    FROM public.branches b
   WHERE wide OR b.id IN (SELECT public.inv_my_branch_ids())
   ORDER BY b.name;
  RETURN QUERY
  SELECT 'field_officer'::text, c.id, c.full_name, c.employee_code, false
    FROM public.candidates c
   WHERE (c.id = me
          OR ((wide OR (can_edit AND scoped))
              AND coalesce(c.role_key, '') NOT IN ('guard','security_guard')
              AND ((c.role_key = 'field_officer' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true))
                   OR EXISTS (SELECT 1 FROM public.inv_stock_balances bal
                               WHERE bal.location_type = 'field_officer' AND bal.location_id = c.id AND bal.qty > 0))
              AND (wide OR public.is_candidate_in_current_user_branch(c.id))))
     AND (c.id <> me OR me IS NULL OR coalesce(c.role_key, '') NOT IN ('guard','security_guard'))
   ORDER BY c.full_name;
END $$;

-- Recent guard hand-overs / take-backs / collections with readable names.
-- Visible: all for admin or Give-to-guard view without a branch limit; else
-- rows whose stock place you act for, or whose person is in your reach.
CREATE OR REPLACE FUNCTION public.inv_recent_handovers(_limit integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE everything boolean := public.is_admin_user()
          OR (public.inv_can('issuances', 'view') AND NOT public.current_user_has_branch_scope());
BEGIN
  IF NOT public.inv_can('issuances', 'view') THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(r)::jsonb ORDER BY r.created_at DESC)
      FROM (
        SELECT i.id, i.issuance_number, i.kind, i.status, i.source_type, i.source_id, i.destination_type, i.destination_id,
               i.batch_id, i.created_at, i.acknowledged_at, i.cancel_reason,
               public.inv_location_label(i.source_type, i.source_id) AS source_label,
               public.inv_location_label(i.destination_type, i.destination_id) AS destination_label,
               (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'size_value', coalesce(l.size_value, ''),
                         'qty', l.qty, 'return_reason', l.return_reason)), '[]'::jsonb)
                  FROM public.inv_issuance_lines l WHERE l.issuance_id = i.id) AS inv_issuance_lines
          FROM public.inv_issuances i
         WHERE i.kind IN ('issue','return','collection')
           AND (everything
             OR (i.kind = 'issue' AND (public.inv_can_act_for(i.source_type, i.source_id, 'issuances')
                                       OR public.inv_in_my_scope(i.destination_type, i.destination_id)))
             OR (i.kind <> 'issue' AND (public.inv_can_act_for(i.destination_type, i.destination_id, 'issuances')
                                        OR public.inv_in_my_scope(i.source_type, i.source_id))))
         ORDER BY i.created_at DESC
         LIMIT greatest(1, least(coalesce(_limit, 200), 500))
      ) r), '[]'::jsonb);
END $$;

-- What a person still holds (guard or field-officer stock), for the exit
-- checklist. Employees view, Stock or Collections view, or the person himself.
CREATE OR REPLACE FUNCTION public.inv_person_holdings(_person uuid)
RETURNS TABLE(item_id uuid, item_name text, colour text, size_value text, qty numeric, issue_price numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_admin_user()
          OR _person = public.current_user_candidate_id()
          OR public.current_user_module_access('employees', 'view')
          OR public.inv_can('stock_report', 'view')
          OR public.inv_can('collections', 'view')) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT b.item_id, i.name, i.colour, coalesce(b.size_value, ''), sum(b.qty), i.standard_issue_price
      FROM public.inv_stock_balances b JOIN public.inv_items i ON i.id = b.item_id
     WHERE b.location_type IN ('guard','field_officer') AND b.location_id = _person AND b.qty > 0
     GROUP BY b.item_id, i.name, i.colour, coalesce(b.size_value, ''), i.standard_issue_price
     ORDER BY i.name, 4;
END $$;

-- Dashboard card, now limited to the person's reach.
CREATE OR REPLACE FUNCTION public.inv_dashboard_card()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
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
    'waiting_handovers', (SELECT count(DISTINCT i.batch_id) FROM public.inv_issuances i
       WHERE i.status = 'issued' AND i.batch_id IS NOT NULL
         AND (everything
           OR (i.kind = 'issue' AND public.inv_in_my_scope(i.source_type, i.source_id))
           OR (i.kind <> 'issue' AND public.inv_in_my_scope(i.destination_type, i.destination_id)))),
    'in_transit', (SELECT count(*) FROM public.inv_transfers t WHERE t.status = 'in_transit'
         AND (everything OR public.inv_in_my_scope(t.source_type, t.source_id) OR public.inv_in_my_scope(t.destination_type, t.destination_id))),
    'open_pos', CASE WHEN everything THEN (SELECT count(*) FROM public.inv_purchase_orders p
       WHERE p.status IN ('open','partially_received','pending_approval')) ELSE 0 END);
END $$;

REVOKE ALL ON FUNCTION public.inv_in_my_scope(text, uuid), public.inv_places_i_can_act_for(text),
  public.inv_recent_handovers(integer), public.inv_person_holdings(uuid), public.inv_dashboard_card() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_in_my_scope(text, uuid), public.inv_places_i_can_act_for(text),
  public.inv_recent_handovers(integer), public.inv_person_holdings(uuid), public.inv_dashboard_card() TO authenticated;
