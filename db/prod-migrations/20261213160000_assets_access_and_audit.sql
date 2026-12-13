-- Assets review (13-Dec): company properties, their loans and expenses, and the
-- Asset Manager catalogue of items issued to employees.
--
-- 1. Properties, loans and expenses were readable/writable by every signed-in
--    user (permissive "true" policies; rbac_view_guard only refuses an explicit
--    "off" row). Gate them on Access Control: the Assets module must be visible.
-- 2. The Asset Manager catalogue (`assets`) had no rbac_guard and no audit; writes
--    now need Control Center edit (Asset Manager row) and every change is logged.
-- 3. Loans and expenses get the audit trigger their parent table already has.
-- 4. Deleting a property silently cascaded its loans and expenses away, and
--    deleting a catalogue item left employees pointing at a missing asset.
--    Both are refused with a plain message; switching the record off keeps history.

-- 1 ------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['properties','property_loans','property_expenses'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS assets_module_gate ON public.%I', t);
    EXECUTE format($p$CREATE POLICY assets_module_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')))
      WITH CHECK ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')))$p$, t);
  END LOOP;
END $$;

-- 2 ------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS rbac_guard ON public.assets;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('control_center', 'asset_manager');

-- The catalogue stays readable (the employee form lists it); writes need Control Center edit.
DROP POLICY IF EXISTS assets_catalogue_write_gate ON public.assets;
CREATE POLICY assets_catalogue_write_gate ON public.assets AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user() OR public.current_user_module_access('control_center','edit')));
DROP POLICY IF EXISTS assets_catalogue_update_gate ON public.assets;
CREATE POLICY assets_catalogue_update_gate ON public.assets AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user() OR public.current_user_module_access('control_center','edit')))
  WITH CHECK ((SELECT public.is_admin_user() OR public.current_user_module_access('control_center','edit')));
DROP POLICY IF EXISTS assets_catalogue_delete_gate ON public.assets;
CREATE POLICY assets_catalogue_delete_gate ON public.assets AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user() OR public.current_user_module_access('control_center','delete')));

-- 3 ------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS zz_audit ON public.assets;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Asset Manager');
DROP TRIGGER IF EXISTS zz_audit ON public.property_loans;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.property_loans
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Loan Manager');
DROP TRIGGER IF EXISTS zz_audit ON public.property_expenses;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.property_expenses
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Asset Expense Manager');

-- 4 ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.properties_keep_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _loans int; _expenses int;
BEGIN
  SELECT count(*) INTO _loans FROM public.property_loans WHERE property_id = OLD.id;
  SELECT count(*) INTO _expenses FROM public.property_expenses WHERE property_id = OLD.id;
  IF _loans > 0 OR _expenses > 0 THEN
    RAISE EXCEPTION 'This property has % loan(s) and % expense(s). Switch it off instead so its history stays.', _loans, _expenses
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_properties_keep_history ON public.properties;
CREATE TRIGGER a0_properties_keep_history BEFORE DELETE ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.properties_keep_history();

CREATE OR REPLACE FUNCTION public.assets_keep_assigned()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _holders int;
BEGIN
  SELECT count(*) INTO _holders FROM public.candidates WHERE assigned_asset_ids @> ARRAY[OLD.id];
  IF _holders > 0 THEN
    RAISE EXCEPTION '% employee(s) still hold this asset. Switch it off instead, or take it back from them first.', _holders
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_assets_keep_assigned ON public.assets;
CREATE TRIGGER a0_assets_keep_assigned BEFORE DELETE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.assets_keep_assigned();

-- Who holds each catalogue item (counts + names), for the Asset Manager page.
-- Security definer so counts are complete, but only for people who can open Asset Manager.
CREATE OR REPLACE FUNCTION public.asset_holders(_asset_id uuid DEFAULT NULL)
RETURNS TABLE (asset_id uuid, candidate_id uuid, full_name text, employee_code text, status text, is_enabled boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_admin_user() OR public.current_user_module_access('control_center','view')) THEN
    RAISE EXCEPTION 'You do not have access to Asset Manager' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT a.aid, c.id, c.full_name, c.employee_code::text, c.status::text, c.is_enabled
    FROM public.candidates c
    CROSS JOIN LATERAL unnest(c.assigned_asset_ids) AS a(aid)
    WHERE cardinality(c.assigned_asset_ids) > 0
      AND (_asset_id IS NULL OR a.aid = _asset_id)
    ORDER BY c.full_name
    LIMIT 2000;
END $$;
REVOKE ALL ON FUNCTION public.asset_holders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_holders(uuid) TO authenticated;
