-- Uniform products, sizes, categories, stores and size charts: only people who have Edit on
-- Uniform Manager may change them. The rbac_guard trigger refuses only when Access Control has an
-- explicit "off" row, so a role with no Uniform rows at all (HR, for example) could write them.
-- The purchase-order approval limit and the low-stock setting follow the page that owns them
-- (Uniform workflows), not "any Uniform edit": a field officer has Edit on requests and hand-overs only.
-- A size that still has pieces cannot be renamed or deleted: its stock would stay under the old name.
-- Safe to run twice.
DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_items','inv_item_sizes','inv_item_categories','inv_warehouses','inv_size_charts','inv_adjustments','inv_adjustment_lines'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS inventory_write_gate_ins ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS inventory_write_gate_upd ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS inventory_write_gate_del ON public.%I', t);
    EXECUTE format('CREATE POLICY inventory_write_gate_ins ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_module_access(''inventory'',''edit'')))', t);
    EXECUTE format('CREATE POLICY inventory_write_gate_upd ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.current_user_module_access(''inventory'',''edit''))) WITH CHECK ((SELECT public.current_user_module_access(''inventory'',''edit'')))', t);
    EXECUTE format('CREATE POLICY inventory_write_gate_del ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.current_user_module_access(''inventory'',''edit'')))', t);
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION public.inv_settings_can_write(_key text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
 SELECT public.is_admin_user()
  OR public.current_user_has_permission('control_center', 'platform_settings', 'edit')
  OR (_key = 'payroll_esi_round_up' AND public.current_user_module_access('payroll', 'edit'))
  OR (_key IN ('low_stock_alert', 'approval_thresholds') AND public.current_user_has_permission('inventory', 'inventory_workflows', 'edit'));
$function$;

CREATE OR REPLACE FUNCTION public.inv_item_size_keep_stock()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n numeric;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.size_value = OLD.size_value AND NEW.item_id = OLD.item_id THEN RETURN NEW; END IF;
  SELECT coalesce((SELECT sum(b.qty) FROM inv_stock_balances b WHERE b.item_id = OLD.item_id AND b.size_value = OLD.size_value AND b.location_type <> 'scrap'), 0)
       + coalesce((SELECT sum(l.dispatched_qty) FROM inv_transfer_lines l JOIN inv_transfers t ON t.id = l.transfer_id
                   WHERE t.status = 'in_transit' AND l.item_id = OLD.item_id AND l.size_value = OLD.size_value), 0) INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'Size % still has % piece(s) in stock, on the way or with people. Switch the size off instead of renaming or removing it.', OLD.size_value, trim_scale(n)
      USING ERRCODE = '23503';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $function$;
REVOKE ALL ON FUNCTION public.inv_item_size_keep_stock() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_inv_item_size_keep_stock ON public.inv_item_sizes;
CREATE TRIGGER a0_inv_item_size_keep_stock BEFORE UPDATE OR DELETE ON public.inv_item_sizes FOR EACH ROW EXECUTE FUNCTION public.inv_item_size_keep_stock();
