-- Field officers (and any working employee) can see open job openings to refer people,
-- without Recruitment module access: title, role, positions, pay range and location only.
BEGIN;
CREATE OR REPLACE FUNCTION public.rec_open_positions()
RETURNS TABLE(id uuid, title text, designation text, department text, branch text,
              positions int, salary_min numeric, salary_max numeric, description text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT o.id, o.title, d.name, dp.name, b.name, o.positions, o.salary_min, o.salary_max, o.description, o.created_at
  FROM public.rec_openings o
  LEFT JOIN public.designations d ON d.id = o.designation_id
  LEFT JOIN public.departments dp ON dp.id = o.department_id
  LEFT JOIN public.branches b ON b.id = o.branch_id
  WHERE o.status = 'open'
    AND (public.is_current_employee_active() OR public.is_admin_user())
  ORDER BY o.created_at DESC
  LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.rec_open_positions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rec_open_positions() TO authenticated, service_role;
COMMIT;
