-- Staff with "attendance on all sites" (attendance::all_units) and Attendance edit can open and
-- scan any site's sheet, but some roles (hr_executive, branch_manager, finance…) could only read
-- employees at their own mapped sites. A scan at another site then found nobody by employee ID
-- and tried to create the person again, which was refused ("new row violates row-level security
-- policy for table candidates") — owner 22-Dec, Amruta at CLI4507 / 26417.
-- Reading follows attendance reach: whoever may mark attendance on every site may identify the
-- working employees (approved / active) on any sheet. Writes are unchanged.
DROP POLICY IF EXISTS "Attendance all-sites editors read employees" ON public.candidates;
CREATE POLICY "Attendance all-sites editors read employees"
  ON public.candidates
  FOR SELECT
  TO authenticated
  USING (
    status = ANY (ARRAY['approved'::text, 'active'::text])
    AND (SELECT COALESCE(public.current_user_action_allowed('attendance','all_units','view'), false))
    AND (SELECT public.current_user_module_access('attendance','edit'))
    -- Accounts stay limited to their own sites, like their other attendance rules.
    AND COALESCE((SELECT public.current_user_role_key()), '') <> 'accounts'
  );
