-- Owner 22-Dec ("remove the limit"): attendance_entries / attendance_sheets limited HR executives
-- to their mapped sites by role name, overriding Access Control. Now an HR executive reaches
-- other sites only when Access Control gives them Attendance "all sites" (attendance::all_units);
-- saving there also needs Attendance edit. Mapped sites and every other role are unchanged.
CREATE OR REPLACE FUNCTION public.current_user_hr_attendance_all_sites(_write boolean)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COALESCE(public.current_user_role_key(), '') = 'hr_executive'
     AND COALESCE(public.current_user_action_allowed('attendance','all_units','view'), false)
     AND (NOT _write OR COALESCE(public.current_user_module_access('attendance','edit'), false));
$$;
REVOKE ALL ON FUNCTION public.current_user_hr_attendance_all_sites(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_hr_attendance_all_sites(boolean) TO authenticated;

DROP POLICY IF EXISTS "HR executives all sites read entries" ON public.attendance_entries;
CREATE POLICY "HR executives all sites read entries" ON public.attendance_entries
  FOR SELECT TO authenticated USING ((SELECT public.current_user_hr_attendance_all_sites(false)));
DROP POLICY IF EXISTS "HR executives all sites insert entries" ON public.attendance_entries;
CREATE POLICY "HR executives all sites insert entries" ON public.attendance_entries
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_hr_attendance_all_sites(true)));
DROP POLICY IF EXISTS "HR executives all sites update entries" ON public.attendance_entries;
CREATE POLICY "HR executives all sites update entries" ON public.attendance_entries
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_hr_attendance_all_sites(true)))
  WITH CHECK ((SELECT public.current_user_hr_attendance_all_sites(true)));
DROP POLICY IF EXISTS "HR executives all sites delete entries" ON public.attendance_entries;
CREATE POLICY "HR executives all sites delete entries" ON public.attendance_entries
  FOR DELETE TO authenticated USING ((SELECT public.current_user_hr_attendance_all_sites(true)));

DROP POLICY IF EXISTS "HR executives all sites read sheets" ON public.attendance_sheets;
CREATE POLICY "HR executives all sites read sheets" ON public.attendance_sheets
  FOR SELECT TO authenticated USING ((SELECT public.current_user_hr_attendance_all_sites(false)));
DROP POLICY IF EXISTS "HR executives all sites insert sheets" ON public.attendance_sheets;
CREATE POLICY "HR executives all sites insert sheets" ON public.attendance_sheets
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_hr_attendance_all_sites(true)));
DROP POLICY IF EXISTS "HR executives all sites update sheets" ON public.attendance_sheets;
CREATE POLICY "HR executives all sites update sheets" ON public.attendance_sheets
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_hr_attendance_all_sites(true)))
  WITH CHECK ((SELECT public.current_user_hr_attendance_all_sites(true)));
