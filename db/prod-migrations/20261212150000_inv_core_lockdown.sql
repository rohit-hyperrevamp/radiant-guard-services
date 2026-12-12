-- Uniform Manager 1/7: core helpers, server-side non-negative stock, and lock
-- the stock ledger so it changes only through inventory RPCs.
--
-- Before: inv_stock_movements / inv_stock_balances (and the transfer, issuance
-- and goods-receipt tables) had "Authenticated insert/update/delete USING
-- (true)" policies, so any signed-in user (a guard included) could write stock
-- or mark an issuance completed. After this file:
--   * stock changes only through SECURITY DEFINER inv_* RPCs (later files);
--   * a movement that would take a place below zero is refused in the ledger
--     trigger itself (row lock from the upsert serialises concurrent posts);
--   * transactional inventory tables are read-only for API roles.

-- ---------------------------------------------------------------- helpers --

-- Access Control check for an inventory sub-module (explicit row wins, else
-- module grant) — never a fixed role list.
CREATE OR REPLACE FUNCTION public.inv_can(_sub text, _action text DEFAULT 'edit')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user()
      OR coalesce(public.current_user_action_allowed('inventory', _sub, _action), false);
$$;

-- Purchase prices, cost and margin: only an explicit Access Control grant of
-- inventory::view_costs (View) — or admin — may see them.
CREATE OR REPLACE FUNCTION public.inv_can_view_costs()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user()
      OR coalesce(public.current_user_explicit_permission('inventory', 'view_costs', 'view'), false);
$$;

-- Branches the signed-in person is explicitly posted to (branch scope rows).
CREATE OR REPLACE FUNCTION public.inv_my_branch_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT esa.scope_id::uuid
    FROM public.employee_scope_assignments esa
   WHERE esa.candidate_id = public.current_user_candidate_id()
     AND esa.scope_type = 'branch'
     AND esa.scope_id ~* '^[0-9a-f-]{36}$';
$$;

-- What kind of holder an id is (defective stock is kept per holder).
CREATE OR REPLACE FUNCTION public.inv_holder_type(_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.inv_warehouses w WHERE w.id = _id) THEN 'warehouse'
    WHEN EXISTS (SELECT 1 FROM public.branches b WHERE b.id = _id) THEN 'branch'
    WHEN EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _id AND c.role_key IN ('guard','security_guard')) THEN 'guard'
    WHEN EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _id) THEN 'field_officer'
  END;
$$;

-- May the signed-in person move stock in or out of this place?
--   HQ / warehouse : inventory sub-module Edit, and not limited to a branch
--   branch         : posted to that branch, or inventory Edit without branch limit
--   field officer  : himself (own stock), or inventory Edit for his branch / HQ
--   defective      : same as the place that holds the damaged stock
CREATE OR REPLACE FUNCTION public.inv_can_act_for(_type text, _id uuid, _sub text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE scoped boolean := public.current_user_has_branch_scope();
BEGIN
  IF _type = 'defective' THEN
    RETURN public.inv_can_act_for(coalesce(public.inv_holder_type(_id), 'warehouse'), _id, _sub);
  END IF;
  IF public.is_admin_user() THEN RETURN true; END IF;
  RETURN CASE _type
    WHEN 'warehouse' THEN public.inv_can(_sub, 'edit') AND NOT scoped
    WHEN 'branch' THEN _id IN (SELECT public.inv_my_branch_ids())
      OR (public.inv_can(_sub, 'edit') AND NOT scoped)
    WHEN 'field_officer' THEN _id = public.current_user_candidate_id()
      OR (public.inv_can(_sub, 'edit') AND (NOT scoped OR public.is_candidate_in_current_user_branch(_id)))
    ELSE false END;
END $$;

-- Plain-words name of a stock place (for challans, timelines, notices).
CREATE OR REPLACE FUNCTION public.inv_location_label(_type text, _id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE _type
    WHEN 'warehouse' THEN (SELECT w.name FROM public.inv_warehouses w WHERE w.id = _id)
    WHEN 'branch' THEN (SELECT b.name || ' branch' FROM public.branches b WHERE b.id = _id)
    WHEN 'field_officer' THEN (SELECT c.full_name || coalesce(' · ' || nullif(c.employee_code, ''), '') FROM public.candidates c WHERE c.id = _id)
    WHEN 'guard' THEN (SELECT c.full_name || coalesce(' · ' || nullif(c.employee_code, ''), '') FROM public.candidates c WHERE c.id = _id)
    WHEN 'defective' THEN 'Damaged stock at ' || coalesce(public.inv_location_label(public.inv_holder_type(_id), _id), 'HQ')
    WHEN 'scrap' THEN 'Written off'
    ELSE _type END;
$$;

-- Readable document numbers from the existing sequences (skips any number
-- already used, so old hand-made numbers never collide).
CREATE OR REPLACE FUNCTION public.inv_next_number(_seq text, _prefix text, _table text, _column text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n bigint; candidate text; taken boolean;
BEGIN
  LOOP
    n := nextval(_seq::regclass);
    candidate := _prefix || '-' || lpad(n::text, 4, '0');
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _table, _column) INTO taken USING candidate;
    EXIT WHEN NOT taken;
  END LOOP;
  RETURN candidate;
END $$;

-- People to tell about an inventory event for a sub-module: everyone whose
-- Access Control lets them edit it (admins only when nobody else qualifies).
-- Candidates are pre-filtered to roles/overrides that mention inventory so the
-- per-person permission check stays small.
CREATE OR REPLACE FUNCTION public.inv_staff_user_ids(_sub text, _action text DEFAULT 'edit')
RETURNS SETOF uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE saved text := current_setting('request.jwt.claims', true); r record; ok boolean;
        found_ids uuid[] := '{}'; admin_ids uuid[] := '{}';
BEGIN
  FOR r IN
    SELECT DISTINCT ON (u.id) u.id, u.email, c.role_key
      FROM public.candidates c
      JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
       AND c.role_key NOT IN ('guard','security_guard')
       AND (c.role_key IN ('admin','super_admin')
            OR c.role_key IN (SELECT rp.role_key FROM public.role_permissions rp
                               WHERE rp.module_key = 'inventory' AND (rp.can_edit OR rp.can_approve OR rp.can_view))
            OR EXISTS (SELECT 1 FROM public.access_overrides o
                        WHERE o.module_key = 'inventory'
                          AND ((o.scope_type = 'employee' AND o.scope_id = c.id)
                            OR (o.scope_type = 'designation' AND o.scope_id = c.designation_id)
                            OR (o.scope_type = 'department' AND o.scope_id = c.department_id))))
  LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated', 'email', r.email)::text, true);
    BEGIN
      IF r.role_key IN ('admin','super_admin') THEN admin_ids := admin_ids || r.id; CONTINUE; END IF;
      ok := coalesce(public.current_user_action_allowed('inventory', _sub, _action), false);
    EXCEPTION WHEN others THEN ok := false; END;
    IF ok THEN found_ids := found_ids || r.id; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(saved, ''), true);
  IF cardinality(found_ids) = 0 THEN found_ids := admin_ids; END IF;
  RETURN QUERY SELECT DISTINCT unnest(found_ids);
END $$;

-- The people who look after a stock place.
CREATE OR REPLACE FUNCTION public.inv_location_user_ids(_type text, _id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.get_user_id_by_candidate_id(_id) WHERE _type IN ('field_officer','guard')
  UNION
  SELECT DISTINCT u.id
    FROM public.employee_scope_assignments esa
    JOIN public.candidates c ON c.id = esa.candidate_id
    JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE _type = 'branch' AND esa.scope_type = 'branch' AND esa.scope_id = _id::text
     AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
     AND c.role_key NOT IN ('guard','security_guard')
  UNION
  SELECT public.get_user_id_by_candidate_id(w.in_charge_candidate_id)
    FROM public.inv_warehouses w WHERE _type = 'warehouse' AND w.id = _id AND w.in_charge_candidate_id IS NOT NULL
  UNION
  SELECT x FROM public.inv_staff_user_ids('transfers') x WHERE _type = 'warehouse';
$$;

-- One notification per person (never to the person who acted).
CREATE OR REPLACE FUNCTION public.inv_notify(_users uuid[], _type text, _title text, _message text,
  _link text, _entity_type text, _entity_id text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
  SELECT DISTINCT x, auth.uid(), _type, _title, coalesce(_message, ''), coalesce(_link, ''), _entity_type, coalesce(_entity_id, '')
    FROM unnest(coalesce(_users, '{}'::uuid[])) x
   WHERE x IS NOT NULL AND x IS DISTINCT FROM auth.uid();
$$;

-- ------------------------------------------------- non-negative stock ledger --

-- 'defective' = damaged/defective stock kept apart from saleable stock, keyed
-- by the place holding it (location_id = that warehouse / branch / officer).
CREATE OR REPLACE FUNCTION public.inv_apply_stock_movement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_qty numeric; item_name text;
BEGIN
  INSERT INTO public.inv_stock_balances (location_type, location_id, item_id, size_value, qty, updated_at)
  VALUES (NEW.location_type, NEW.location_id, NEW.item_id, COALESCE(NEW.size_value, ''), NEW.qty_change, now())
  ON CONFLICT (location_type, location_id, item_id, size_value)
  DO UPDATE SET qty = public.inv_stock_balances.qty + EXCLUDED.qty, updated_at = now()
  RETURNING qty INTO new_qty;
  IF NEW.qty_change < 0 AND new_qty < 0 AND NEW.location_type <> 'scrap'
     AND coalesce(current_setting('app.inv_allow_negative', true), '') <> 'on' THEN
    SELECT i.name INTO item_name FROM public.inv_items i WHERE i.id = NEW.item_id;
    RAISE EXCEPTION 'Not enough stock: % % — only % left at %',
      coalesce(item_name, 'item'), CASE WHEN coalesce(NEW.size_value, '') <> '' THEN '(size ' || NEW.size_value || ')' ELSE '' END,
      new_qty - NEW.qty_change, coalesce(public.inv_location_label(NEW.location_type, NEW.location_id), NEW.location_type)
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Internal: post one ledger line (callers are inv_* RPCs only).
CREATE OR REPLACE FUNCTION public.inv_post(_mtype text, _ltype text, _lid uuid, _item uuid, _size text,
  _qty numeric, _ref_type text, _ref uuid, _notes text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(_qty, 0) = 0 THEN RETURN; END IF;
  INSERT INTO public.inv_stock_movements (movement_type, location_type, location_id, item_id, size_value,
    qty_change, reference_type, reference_id, notes, created_by)
  VALUES (_mtype, _ltype, _lid, _item, coalesce(_size, ''), _qty, coalesce(_ref_type, ''), _ref, coalesce(_notes, ''), auth.uid());
END $$;

-- Internal: a guard / officer may hold items from before the system was used.
-- When they hand back more than the ledger shows, record the difference as
-- an earlier holding first so the return can post without going negative.
CREATE OR REPLACE FUNCTION public.inv_ensure_holding(_ltype text, _lid uuid, _item uuid, _size text, _qty numeric, _ref_type text, _ref uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE have numeric;
BEGIN
  SELECT b.qty INTO have FROM public.inv_stock_balances b
   WHERE b.location_type = _ltype AND b.location_id = _lid AND b.item_id = _item AND b.size_value = coalesce(_size, '')
   FOR UPDATE;
  IF coalesce(have, 0) < _qty THEN
    PERFORM public.inv_post('EARLIER_HOLDING', _ltype, _lid, _item, _size, _qty - greatest(coalesce(have, 0), 0),
      _ref_type, _ref, 'Held before it was recorded in the system');
  END IF;
END $$;

-- Existing correction RPC must keep working once API writes are closed.
ALTER FUNCTION public.correct_inventory_stock(uuid, numeric, numeric, text) SECURITY DEFINER;

-- ------------------------------------------------------- close API writes --

DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_stock_movements','inv_stock_balances','inv_transfers','inv_transfer_lines',
    'inv_issuances','inv_issuance_lines','inv_goods_receipts','inv_goods_receipt_lines','inv_purchase_orders','inv_po_lines']
  LOOP
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND cmd IN ('INSERT','UPDATE','DELETE','ALL')
             AND permissive = 'PERMISSIVE'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM anon, authenticated', t);
    -- RPC-only tables: permission is checked inside the RPC, not per row.
    EXECUTE format('DROP TRIGGER IF EXISTS rbac_guard ON public.%I', t);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.inv_next_number(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_staff_user_ids(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_location_user_ids(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_notify(uuid[], text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_post(text, text, uuid, uuid, text, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_ensure_holding(text, uuid, uuid, text, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inv_location_label(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.inv_holder_type(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_can(text, text), public.inv_can_view_costs(), public.inv_my_branch_ids(),
  public.inv_can_act_for(text, uuid, text), public.inv_location_label(text, uuid), public.inv_holder_type(uuid) TO authenticated;

-- Idempotency keys: a double-click sends the same key and gets the first result.
ALTER TABLE public.inv_transfers ADD COLUMN IF NOT EXISTS request_key text;
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS request_key text;
ALTER TABLE public.inv_goods_receipts ADD COLUMN IF NOT EXISTS request_key text;
CREATE UNIQUE INDEX IF NOT EXISTS inv_transfers_request_key_uq ON public.inv_transfers(request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inv_issuances_request_key_uq ON public.inv_issuances(request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inv_goods_receipts_request_key_uq ON public.inv_goods_receipts(request_key) WHERE request_key IS NOT NULL;

-- Audit the movement documents (system_logs via zz_audit).
DROP TRIGGER IF EXISTS zz_audit ON public.inv_transfers;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_transfers FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Transfers');
DROP TRIGGER IF EXISTS zz_audit ON public.inv_issuances;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_issuances FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Handovers');
DROP TRIGGER IF EXISTS zz_audit ON public.inv_goods_receipts;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_goods_receipts FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Deliveries');
