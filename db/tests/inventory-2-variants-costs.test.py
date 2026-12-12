"""Rollback-first verification of 20261212150100_inv_variants_costs.sql."""
from inv_test_lib import run

checks = r"""
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
              AND ((table_name = 'inv_items' AND column_name IN ('standard_cost','last_purchase_price'))
                OR (table_name = 'inv_po_lines' AND column_name IN ('unit_price','line_total'))
                OR (table_name = 'inv_purchase_orders' AND column_name IN ('grand_total','subtotal')))) THEN
    RAISE EXCEPTION 'cost columns still readable on the open tables';
  END IF;
  IF (SELECT count(*) FROM public.inv_item_costs) < (SELECT count(*) FROM public.inv_items) THEN RAISE EXCEPTION 'item costs not copied'; END IF;
  IF (SELECT count(*) FROM public.inv_po_money) < (SELECT count(*) FROM public.inv_purchase_orders) THEN RAISE EXCEPTION 'PO money not copied'; END IF;
  IF (SELECT count(*) FROM public.inv_po_line_prices) < (SELECT count(*) FROM public.inv_po_lines) THEN RAISE EXCEPTION 'PO prices not copied'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inv_items' AND column_name = 'colour') THEN RAISE EXCEPTION 'colour missing'; END IF;
  IF has_table_privilege('anon', 'public.inv_item_costs', 'SELECT') THEN RAISE EXCEPTION 'anon reads costs'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'inv_vendor_rate_cards' AND policyname = 'inv_costs_gate' AND permissive = 'RESTRICTIVE') THEN
    RAISE EXCEPTION 'rate cards not gated';
  END IF;
  IF position('inv_item_costs' in pg_get_functiondef('public.create_issuance_deductions_on_ack()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'deduction trigger must read cost from the gated table';
  END IF;
END $$;
"""

run("20261212150100_inv_variants_costs.sql", checks, "Inventory variants & costs")
