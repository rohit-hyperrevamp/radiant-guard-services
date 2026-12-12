"""Rollback-first verification of 20261212150000_inv_core_lockdown.sql."""
from inv_test_lib import run

checks = r"""
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_stock_movements','inv_stock_balances','inv_transfers','inv_issuances','inv_goods_receipts','inv_purchase_orders','inv_po_lines'] LOOP
    IF has_table_privilege('authenticated', 'public.' || t, 'INSERT') OR has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || t, 'DELETE') OR has_table_privilege('anon', 'public.' || t, 'INSERT') THEN
      RAISE EXCEPTION 'API roles can still write %', t;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND cmd IN ('INSERT','UPDATE','DELETE','ALL') AND permissive = 'PERMISSIVE') THEN
      RAISE EXCEPTION 'open write policy left on %', t;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('authenticated', 'public.inv_stock_balances', 'SELECT') THEN RAISE EXCEPTION 'reads must stay'; END IF;
  IF has_function_privilege('authenticated', 'public.inv_post(text,text,uuid,uuid,text,numeric,text,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'inv_post must be internal';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.correct_inventory_stock(uuid,numeric,numeric,text)'::regprocedure) THEN
    RAISE EXCEPTION 'correct_inventory_stock must run with definer rights now';
  END IF;
END $$;

-- Non-negative: a movement taking HQ below zero is refused.
DO $$
DECLARE item uuid; hq uuid := (SELECT id FROM public.inv_warehouses WHERE is_default AND enabled LIMIT 1);
BEGIN
  INSERT INTO public.inv_items (item_code, name) VALUES ('ZZ-TEST-NEG', 'Test negative') RETURNING id INTO item;
  PERFORM public.inv_post('ADJUSTMENT', 'warehouse', hq, item, '', 3, 'test', NULL, 'test');
  BEGIN
    PERFORM public.inv_post('ADJUSTMENT', 'warehouse', hq, item, '', -4, 'test', NULL, 'test');
    RAISE EXCEPTION 'negative stock was allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Not enough stock%' THEN RAISE; END IF;
  END;
  PERFORM public.inv_post('ADJUSTMENT', 'warehouse', hq, item, '', -3, 'test', NULL, 'test');
  IF (SELECT qty FROM public.inv_stock_balances WHERE location_type = 'warehouse' AND location_id = hq AND item_id = item) <> 0 THEN
    RAISE EXCEPTION 'balance should be 0';
  END IF;
END $$;
"""

run("20261212150000_inv_core_lockdown.sql", checks, "Inventory core lockdown")
