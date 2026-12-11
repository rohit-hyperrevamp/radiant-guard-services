"""Rollback-first verification of 20261212150500_inv_requests.sql."""
from inv_test_lib import run

checks = r"""
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.inv_requests', 'INSERT') THEN RAISE EXCEPTION 'requests writable'; END IF;
  IF has_function_privilege('authenticated', 'public.inv_request_after_transfer(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'internal hook exposed'; END IF;
  IF public.inv_hq_id() IS NULL THEN RAISE EXCEPTION 'no default HQ warehouse'; END IF;
END $$;
"""

run("20261212150500_inv_requests.sql", checks, "Inventory requests")
