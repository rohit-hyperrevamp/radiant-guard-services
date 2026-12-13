-- Asset documents (13-Dec): sale deeds, tax receipts and loan papers per property,
-- and a real receipt file per expense (the old "Receipt URL" was a typed link).
-- Private bucket `asset-files`, opened through short-lived signed links:
--   properties/<property_id>/<file>  -> assets::asset_inventory
--   expenses/<expense_id>/<file>     -> assets::expense_manager
-- Read needs the Assets module plus the page's sub-module; upload needs Edit, removal Delete.

INSERT INTO storage.buckets (id, name, public) VALUES ('asset-files', 'asset-files', false)
ON CONFLICT (id) DO UPDATE SET public = false;

CREATE OR REPLACE FUNCTION public.asset_file_allowed(_path text, _action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user() OR (
    public.current_user_module_access('assets', CASE WHEN _action = 'view' THEN 'view' ELSE _action END)
    AND public.current_user_action_allowed('assets',
          CASE split_part(_path, '/', 1) WHEN 'properties' THEN 'asset_inventory'
                                         WHEN 'expenses' THEN 'expense_manager' ELSE '__none__' END,
          _action) IS NOT FALSE
    AND split_part(_path, '/', 1) IN ('properties', 'expenses'));
$$;
REVOKE ALL ON FUNCTION public.asset_file_allowed(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_file_allowed(text, text) TO authenticated;

DROP POLICY IF EXISTS "asset files read" ON storage.objects;
CREATE POLICY "asset files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'asset-files' AND (SELECT public.asset_file_allowed(name, 'view')));
DROP POLICY IF EXISTS "asset files upload" ON storage.objects;
CREATE POLICY "asset files upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'asset-files' AND (SELECT public.asset_file_allowed(name, 'edit')));
DROP POLICY IF EXISTS "asset files delete" ON storage.objects;
CREATE POLICY "asset files delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'asset-files' AND (SELECT public.asset_file_allowed(name, 'delete')));

-- Expense receipt kept as a storage path (receipt_url stays for old typed links).
ALTER TABLE public.property_expenses ADD COLUMN IF NOT EXISTS receipt_path text;

CREATE TABLE IF NOT EXISTS public.property_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE RESTRICT,
  title text NOT NULL,
  path text NOT NULL,
  file_name text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS property_documents_property_idx ON public.property_documents (property_id, created_at DESC);
ALTER TABLE public.property_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_documents FROM anon;
GRANT SELECT, INSERT, DELETE ON public.property_documents TO authenticated;

DROP POLICY IF EXISTS "Property documents read" ON public.property_documents;
CREATE POLICY "Property documents read" ON public.property_documents FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Property documents write" ON public.property_documents;
CREATE POLICY "Property documents write" ON public.property_documents FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Property documents delete" ON public.property_documents;
CREATE POLICY "Property documents delete" ON public.property_documents FOR DELETE TO authenticated USING (true);
DROP POLICY IF EXISTS assets_module_gate ON public.property_documents;
CREATE POLICY assets_module_gate ON public.property_documents AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')))
  WITH CHECK ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')));
DROP POLICY IF EXISTS rbac_view_guard ON public.property_documents;
CREATE POLICY rbac_view_guard ON public.property_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_view_allowed('assets','asset_inventory')));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.property_documents;
CREATE POLICY guard_absence_access_gate ON public.property_documents AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));

DROP TRIGGER IF EXISTS rbac_guard ON public.property_documents;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.property_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('assets', 'asset_inventory');
DROP TRIGGER IF EXISTS zz_audit ON public.property_documents;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.property_documents
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Asset Inventory');

-- The property delete guard also counts documents.
CREATE OR REPLACE FUNCTION public.properties_keep_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _loans int; _expenses int; _docs int;
BEGIN
  SELECT count(*) INTO _loans FROM public.property_loans WHERE property_id = OLD.id;
  SELECT count(*) INTO _expenses FROM public.property_expenses WHERE property_id = OLD.id;
  SELECT count(*) INTO _docs FROM public.property_documents WHERE property_id = OLD.id;
  IF _loans > 0 OR _expenses > 0 OR _docs > 0 THEN
    RAISE EXCEPTION 'This property has % loan(s), % expense(s) and % document(s). Switch it off instead so its history stays.', _loans, _expenses, _docs
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
