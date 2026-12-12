"""Rollback-first verification of 20261212150300_inv_transfers.sql."""
from inv_test_lib import run

checks = r"""
DO $$
BEGIN
  IF NOT has_function_privilege('authenticated', 'public.inv_transfer_send(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.inv_transfer_receive(uuid,jsonb,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'transfer RPCs not granted';
  END IF;
  IF has_function_privilege('anon', 'public.inv_transfer_send(jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'anon can send'; END IF;
  BEGIN
    PERFORM public.inv_transfer_send('{"source_type":"warehouse","source_id":"00000000-0000-0000-0000-000000000001","destination_type":"branch","destination_id":"00000000-0000-0000-0000-000000000002","lines":[{"item_id":"00000000-0000-0000-0000-000000000003","qty":1}]}');
    RAISE EXCEPTION 'anonymous send allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'You cannot send%' THEN RAISE; END IF;
  END;
END $$;
"""

run("20261212150300_inv_transfers.sql", checks, "Inventory transfers")
