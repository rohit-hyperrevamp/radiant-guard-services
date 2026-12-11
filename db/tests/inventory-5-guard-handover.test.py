"""Rollback-first verification of 20261212150400_inv_guard_handover.sql."""
from inv_test_lib import run

checks = r"""
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inv_issuances' AND column_name = 'otp_code') THEN
    RAISE EXCEPTION 'plain OTP column still present';
  END IF;
  IF has_table_privilege('authenticated', 'public.inv_handover_codes', 'SELECT') THEN RAISE EXCEPTION 'codes readable'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'inv_handover_codes') THEN RAISE EXCEPTION 'codes must have no policies'; END IF;
  IF EXISTS (SELECT 1 FROM public.inv_issuances WHERE status = 'completed' AND batch_id IS NULL) THEN RAISE EXCEPTION 'batch back-fill missing'; END IF;
  IF public.inv_return_target('torn') <> 'defective' OR public.inv_return_target('size_small') <> 'good'
     OR public.inv_return_target('missing') <> 'scrap' THEN
    RAISE EXCEPTION 'return routing wrong';
  END IF;
END $$;
"""

run("20261212150400_inv_guard_handover.sql", checks, "Inventory guard hand-over")
