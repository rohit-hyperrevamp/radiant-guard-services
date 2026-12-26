-- Accounts saw every invoice as "Open": an old rule limited the role to its assigned sites even when Access Control
-- gives it all sites (attendance::all_units). Viewing now follows that switch, as for other office staff
-- (current_user_office_all_sites); adding, changing and deleting stay limited to assigned sites exactly as before.
DO $$
DECLARE t text; p text;
        own constant text := '((COALESCE((SELECT current_user_role_key()), '''') <> ''accounts'') OR (unit_id IN (SELECT unnest((SELECT current_user_unit_ids())))))';
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_sheets','attendance_entries'] LOOP
    p := CASE t WHEN 'attendance_sheets' THEN 'accounts scope attendance sheets' ELSE 'accounts scope attendance entries' END;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p, t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s OR (SELECT current_user_office_all_sites()))', p, t, own);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)', p || ' (add)', t, own);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', p || ' (change)', t, own, own);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)', p || ' (delete)', t, own);
  END LOOP;
END $$;
