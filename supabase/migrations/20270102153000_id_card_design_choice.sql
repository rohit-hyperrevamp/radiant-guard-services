-- ID cards come in several designs; the one printed by default is kept inside the card design itself ("layout"),
-- so the list, the employee's own copy and every print agree. Whoever prints cards may choose it.
DROP TRIGGER IF EXISTS rbac_guard ON public.company_document_templates;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.company_document_templates
  FOR EACH ROW WHEN (coalesce(current_setting('app.id_card_layout', true), '') <> 'on')
  EXECUTE FUNCTION public.enforce_rbac_table_permission('control_center', 'company_documents');

CREATE OR REPLACE FUNCTION public.id_card_set_layout(_layout text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t public.company_document_templates; old text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_module_access('recruitment', 'edit') OR NOT public.guard_absence_access_allowed() THEN
    RAISE EXCEPTION 'Not allowed' USING errcode = '42501';
  END IF;
  IF _layout IS NULL OR _layout NOT IN ('classic', 'clear', 'gold', 'side', 'large') THEN RAISE EXCEPTION 'Choose one of the card designs'; END IF;
  SELECT * INTO t FROM public.company_document_templates WHERE doc_type = 'id_card' AND is_active AND NOT is_archived FOR UPDATE;
  IF t.id IS NULL OR t.body !~ '^\s*\{' THEN RAISE EXCEPTION 'The ID card design is not set. Add it in Company Documents.'; END IF;
  old := coalesce(t.body::jsonb ->> 'layout', 'classic');
  IF old = _layout THEN RETURN _layout; END IF;
  PERFORM set_config('app.id_card_layout', 'on', true);
  UPDATE public.company_document_templates SET body = jsonb_pretty(t.body::jsonb || jsonb_build_object('layout', _layout)) WHERE id = t.id;
  PERFORM set_config('app.id_card_layout', '', true);
  INSERT INTO public.system_logs (module, action, details) VALUES ('Recruitment', 'id_card_design', jsonb_build_object('from', old, 'to', _layout));
  RETURN _layout;
END $function$;
REVOKE ALL ON FUNCTION public.id_card_set_layout(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.id_card_set_layout(text) TO authenticated, service_role;
