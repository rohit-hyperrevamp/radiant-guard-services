"""Rollback-first verification of 20261212150200_inv_purchase_orders.sql."""
from inv_test_lib import run

checks = r"""
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.inv_po_schedules', 'INSERT') THEN RAISE EXCEPTION 'schedules writable'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.inv_po_receive(uuid,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'receive not granted'; END IF;
  IF has_function_privilege('anon', 'public.inv_po_save(jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'anon can save POs'; END IF;
  BEGIN
    PERFORM public.inv_po_save('{"vendor_id":null,"lines":[]}');
    RAISE EXCEPTION 'anonymous PO allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'You do not have permission%' THEN RAISE; END IF;
  END;
END $$;
"""

run("20261212150200_inv_purchase_orders.sql", checks, "Inventory purchase orders")
