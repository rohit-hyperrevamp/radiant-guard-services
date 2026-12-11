-- Uniform Manager 2/7: colours, issue price vs purchase cost, and cost gating.
--
-- Colour design: a colour is part of the PRODUCT (e.g. "Shirt · Blue" and
-- "Shirt · Black" are two products), sizes stay the variant. Stock keys stay
-- (place, item, size) — every existing balance, movement and deduction keeps
-- working untouched. inv_items.item_group joins colours of one garment for
-- pickers and vendor price charts; inv_items.colour is the label.
--
-- Price levels:
--   * inv_items.standard_issue_price  internal price charged to officers/guards
--     (visible to inventory users and used for uniform deductions);
--   * purchase cost (vendor price, weighted average cost, last purchase price)
--     lives in gated tables readable only with inventory::view_costs.
-- Cost columns are MOVED out of inv_items / inv_po_lines / inv_purchase_orders
-- (copied first, then dropped) so the API can no longer return them to people
-- without the permission.

ALTER TABLE public.inv_items ADD COLUMN IF NOT EXISTS colour text NOT NULL DEFAULT '';
ALTER TABLE public.inv_items ADD COLUMN IF NOT EXISTS item_group text NOT NULL DEFAULT '';

-- ---------------------------------------------------------------- item cost --
CREATE TABLE IF NOT EXISTS public.inv_item_costs (
  item_id uuid PRIMARY KEY REFERENCES public.inv_items(id) ON DELETE CASCADE,
  standard_cost numeric NOT NULL DEFAULT 0,
  last_purchase_price numeric,
  last_purchase_vendor_id uuid REFERENCES public.inv_vendors(id) ON DELETE SET NULL,
  last_purchase_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inv_items' AND column_name = 'standard_cost') THEN
    INSERT INTO public.inv_item_costs (item_id, standard_cost, last_purchase_price, last_purchase_vendor_id, last_purchase_at)
    SELECT id, coalesce(standard_cost, 0), last_purchase_price, last_purchase_vendor_id, last_purchase_at FROM public.inv_items
    ON CONFLICT (item_id) DO NOTHING;
    ALTER TABLE public.inv_items DROP COLUMN standard_cost, DROP COLUMN last_purchase_price,
      DROP COLUMN last_purchase_vendor_id, DROP COLUMN last_purchase_at;
  END IF;
END $$;

-- ------------------------------------------------------------ PO line price --
CREATE TABLE IF NOT EXISTS public.inv_po_line_prices (
  po_line_id uuid PRIMARY KEY REFERENCES public.inv_po_lines(id) ON DELETE CASCADE,
  unit_price numeric NOT NULL DEFAULT 0,
  tax_percent numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.inv_po_money (
  po_id uuid PRIMARY KEY REFERENCES public.inv_purchase_orders(id) ON DELETE CASCADE,
  subtotal numeric NOT NULL DEFAULT 0,
  tax_total numeric NOT NULL DEFAULT 0,
  grand_total numeric NOT NULL DEFAULT 0
);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inv_po_lines' AND column_name = 'unit_price') THEN
    INSERT INTO public.inv_po_line_prices (po_line_id, unit_price, tax_percent, line_total)
    SELECT id, unit_price, tax_percent, line_total FROM public.inv_po_lines ON CONFLICT DO NOTHING;
    ALTER TABLE public.inv_po_lines DROP COLUMN unit_price, DROP COLUMN tax_percent, DROP COLUMN line_total;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inv_purchase_orders' AND column_name = 'grand_total') THEN
    INSERT INTO public.inv_po_money (po_id, subtotal, tax_total, grand_total)
    SELECT id, subtotal, tax_total, grand_total FROM public.inv_purchase_orders ON CONFLICT DO NOTHING;
    ALTER TABLE public.inv_purchase_orders DROP COLUMN subtotal, DROP COLUMN tax_total, DROP COLUMN grand_total;
  END IF;
END $$;

-- ------------------------------------------------- transport / other costs --
CREATE TABLE IF NOT EXISTS public.inv_cost_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  kind text NOT NULL DEFAULT 'transport' CHECK (kind IN ('transport','other')),
  amount numeric NOT NULL CHECK (amount >= 0),
  note text NOT NULL DEFAULT '',
  ref_type text NOT NULL DEFAULT '' CHECK (ref_type IN ('', 'po', 'transfer', 'grn')),
  ref_id uuid,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inv_cost_entries_ref_idx ON public.inv_cost_entries(ref_type, ref_id);
CREATE INDEX IF NOT EXISTS inv_cost_entries_date_idx ON public.inv_cost_entries(entry_date);

-- Cost of each guard hand-over line at the moment it was completed.
CREATE TABLE IF NOT EXISTS public.inv_issue_line_costs (
  issuance_line_id uuid PRIMARY KEY REFERENCES public.inv_issuance_lines(id) ON DELETE CASCADE,
  unit_cost numeric NOT NULL DEFAULT 0
);

-- Issue price charged on each hand-over line (snapshot; not secret).
ALTER TABLE public.inv_issuance_lines ADD COLUMN IF NOT EXISTS issue_price numeric;

-- --------------------------------------------------------------- RLS gates --
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_item_costs','inv_po_line_prices','inv_po_money','inv_cost_entries','inv_issue_line_costs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('DROP POLICY IF EXISTS inv_costs_read ON public.%I', t);
    EXECUTE format('CREATE POLICY inv_costs_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.inv_can_view_costs()))', t);
  END LOOP;
END $$;
-- PO prices, hand-over costs: written by RPCs only.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.inv_po_line_prices, public.inv_po_money, public.inv_issue_line_costs FROM authenticated;
-- Item cost and cost entries: cost viewers with the matching Edit may maintain them.
DROP POLICY IF EXISTS inv_item_costs_write ON public.inv_item_costs;
CREATE POLICY inv_item_costs_write ON public.inv_item_costs FOR ALL TO authenticated
  USING ((SELECT public.inv_can_view_costs()) AND (SELECT public.inv_can('item_master','edit')))
  WITH CHECK ((SELECT public.inv_can_view_costs()) AND (SELECT public.inv_can('item_master','edit')));
DROP POLICY IF EXISTS inv_cost_entries_write ON public.inv_cost_entries;
CREATE POLICY inv_cost_entries_write ON public.inv_cost_entries FOR ALL TO authenticated
  USING ((SELECT public.inv_can_view_costs()))
  WITH CHECK ((SELECT public.inv_can_view_costs()));
DROP TRIGGER IF EXISTS rbac_guard ON public.inv_item_costs;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.inv_item_costs FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('inventory', 'item_master');
DROP TRIGGER IF EXISTS rbac_guard ON public.inv_cost_entries;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.inv_cost_entries FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('inventory', 'view_costs');
DROP TRIGGER IF EXISTS zz_audit ON public.inv_cost_entries;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_cost_entries FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Costs');
DROP TRIGGER IF EXISTS zz_audit ON public.inv_item_costs;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_item_costs FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Costs');

-- Vendor rate charts are purchase prices: cost viewers only (on top of the
-- existing inventory-manager policies and the rate_cards view switch).
DROP POLICY IF EXISTS inv_costs_gate ON public.inv_vendor_rate_cards;
CREATE POLICY inv_costs_gate ON public.inv_vendor_rate_cards AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.inv_can_view_costs())) WITH CHECK ((SELECT public.inv_can_view_costs()));
REVOKE ALL ON public.inv_vendor_rate_cards FROM anon;
CREATE UNIQUE INDEX IF NOT EXISTS inv_vendor_rate_cards_vendor_item_size_uq
  ON public.inv_vendor_rate_cards(vendor_id, item_id, size_value)
  WHERE enabled AND valid_from IS NULL AND valid_to IS NULL;

-- Item cost row exists for every product (new products too).
CREATE OR REPLACE FUNCTION public.inv_items_ensure_cost_row()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.inv_item_costs(item_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_inv_items_cost_row ON public.inv_items;
CREATE TRIGGER zz_inv_items_cost_row AFTER INSERT ON public.inv_items FOR EACH ROW EXECUTE FUNCTION public.inv_items_ensure_cost_row();

-- Product costs for the cost screens (one call, gated).
CREATE OR REPLACE FUNCTION public.inv_item_cost_list()
RETURNS TABLE(item_id uuid, standard_cost numeric, last_purchase_price numeric, last_purchase_vendor_id uuid, last_purchase_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.item_id, c.standard_cost, c.last_purchase_price, c.last_purchase_vendor_id, c.last_purchase_at
    FROM public.inv_item_costs c WHERE public.inv_can_view_costs();
$$;
REVOKE ALL ON FUNCTION public.inv_item_cost_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_item_cost_list() TO authenticated;

-- Uniform deductions use the hand-over's issue price snapshot, then the
-- product issue price, then cost — same order as before, cost now from the
-- gated table.
CREATE OR REPLACE FUNCTION public.create_issuance_deductions_on_ack()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uniform_type_id uuid; cand record; line record; unit_price numeric; line_amount numeric;
  uniform_free boolean; unit_fee numeric := 0; flat_ref text; line_count integer := 0; src_ref text;
BEGIN
  IF TG_OP <> 'UPDATE' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.status,'') <> 'completed' OR COALESCE(OLD.status,'') = 'completed' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.ack_otp_verified,false) IS NOT TRUE THEN RETURN NEW; END IF;
  IF COALESCE(NEW.destination_type,'') NOT IN ('guard','security_guard') THEN RETURN NEW; END IF;

  SELECT c.id, c.unit_id, c.full_name INTO cand FROM public.candidates c WHERE c.id = NEW.destination_id LIMIT 1;
  IF cand.id IS NULL THEN RETURN NEW; END IF;

  SELECT COALESCE(u.uniform_included, true), COALESCE(u.uniform_fee_amount, 0) INTO uniform_free, unit_fee
    FROM public.units u WHERE u.id = cand.unit_id LIMIT 1;
  IF COALESCE(uniform_free, true) THEN RETURN NEW; END IF;

  SELECT id INTO uniform_type_id FROM public.deduction_types WHERE code = 'uniform' LIMIT 1;
  IF uniform_type_id IS NULL THEN RETURN NEW; END IF;

  SELECT COUNT(*) INTO line_count FROM public.inv_issuance_lines l WHERE l.issuance_id = NEW.id;

  IF line_count = 0 THEN
    IF COALESCE(unit_fee,0) > 0 THEN
      flat_ref := 'uniform_fee:' || cand.id::text || ':' || cand.unit_id::text;
      IF NOT EXISTS (SELECT 1 FROM public.deductions d WHERE d.source_kind = 'unit_fee' AND d.source_ref = flat_ref) THEN
        INSERT INTO public.deductions (candidate_id, deduction_type_id, deduction_date, deduction_name, calculation_type, amount,
          installments, description, status, computed_amount, entry_mode, source_kind, source_ref)
        VALUES (cand.id, uniform_type_id, COALESCE(NEW.acknowledged_at::date, CURRENT_DATE), 'Uniform Fee', 'lumpsum',
          ROUND(unit_fee::numeric, 2), 1,
          'Auto-created from unit setting (uniform not included in contract) on OTP acknowledgement of issuance '
            || NEW.issuance_number || '. Admin can split into EMIs.',
          'active', ROUND(unit_fee::numeric, 2), 'lumpsum', 'unit_fee', flat_ref);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  FOR line IN
    SELECT l.item_id, l.size_value, l.qty, i.name AS item_name,
           COALESCE(NULLIF(l.issue_price,0), NULLIF(i.standard_issue_price,0), NULLIF(ic.standard_cost,0), NULLIF(ic.last_purchase_price,0), 0) AS price
      FROM public.inv_issuance_lines l
      JOIN public.inv_items i ON i.id = l.item_id
      LEFT JOIN public.inv_item_costs ic ON ic.item_id = l.item_id
     WHERE l.issuance_id = NEW.id
     ORDER BY i.name, l.size_value
  LOOP
    unit_price := COALESCE(line.price, 0);
    line_amount := ROUND(unit_price * COALESCE(line.qty,0), 2);
    IF line_amount <= 0 THEN CONTINUE; END IF;
    src_ref := NEW.id::text || ':' || line.item_id::text || ':' || COALESCE(line.size_value,'');
    IF EXISTS (SELECT 1 FROM public.deductions d WHERE d.source_kind = 'issuance' AND d.source_ref = src_ref) THEN CONTINUE; END IF;
    INSERT INTO public.deductions (candidate_id, deduction_type_id, deduction_date, deduction_name, calculation_type, amount,
      installments, description, status, qty, computed_amount, entry_mode, source_kind, source_ref)
    VALUES (cand.id, uniform_type_id, COALESCE(NEW.acknowledged_at::date, CURRENT_DATE), line.item_name, 'lumpsum', line_amount, 1,
      'Auto-created on OTP acknowledgement of issuance ' || NEW.issuance_number || ' — ' || line.item_name
        || CASE WHEN COALESCE(line.size_value,'') <> '' THEN ' (size ' || line.size_value || ')' ELSE '' END
        || ' × ' || line.qty || ' @ ₹' || unit_price || ' (unit uniform not included in contract)',
      'active', line.qty, line_amount, 'lumpsum', 'issuance', src_ref);
  END LOOP;
  RETURN NEW;
END;
$function$;
