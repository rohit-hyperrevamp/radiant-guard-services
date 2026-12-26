-- Field officers without a branch limit could read and change attendance of every site through the database, although the
-- screens show only their own. They now reach only sites mapped to them (or where they are posted); other roles unchanged.
CREATE OR REPLACE FUNCTION public.current_user_officer_unit_ids()
 RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN coalesce(public.current_user_role_key(), '') <> 'field_officer' THEN '{}'::uuid[]
    ELSE public.current_user_manage_attendance_unit_ids() || public.current_user_unit_ids() || public.current_user_posted_unit_ids() END;
$function$;
REVOKE ALL ON FUNCTION public.current_user_officer_unit_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_officer_unit_ids() TO authenticated;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_entries', 'attendance_sheets', 'payroll_runs'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Field officers only their own sites" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Field officers only their own sites" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING (coalesce((SELECT public.current_user_role_key()), '''') <> ''field_officer''
             OR unit_id IN (SELECT unnest((SELECT public.current_user_officer_unit_ids()))))', t);
  END LOOP;
END $$;
-- The quick path for people who see every site must not include field officers any more.
CREATE OR REPLACE FUNCTION public._reads_all_attendance()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND public.guard_absence_access_allowed()
     AND public.current_user_is_backoffice()
     AND coalesce(public.current_user_role_key(), '') NOT IN ('accounts', 'field_officer')
     AND (public.current_user_office_all_sites()
          OR public.current_user_hr_attendance_all_sites(false)
          OR (coalesce(public.current_user_role_key(), '') <> 'hr_executive'
              AND (public.is_admin_user() OR NOT public.current_user_has_branch_scope())));
$function$;
