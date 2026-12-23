-- Site notices (attendance / payroll / invoice waiting) go to the people assigned on that client
-- (HR executive, operations / payroll / account manager) who may approve the module.
-- A site without such a person falls back to every approver, so no notice is ever lost.
CREATE OR REPLACE FUNCTION public.site_notice_user_ids(_module text, _unit_id uuid)
RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH approvers AS (SELECT a.user_id FROM public.get_user_ids_with_approve(_module) a),
  assigned AS (
    SELECT DISTINCT a.user_id
    FROM public.units s
    JOIN public.candidates c ON c.id = ANY (CASE _module
      WHEN 'attendance' THEN ARRAY[s.hr_executive_id, s.operations_manager_id]
      WHEN 'payroll' THEN ARRAY[s.payroll_manager_id]
      WHEN 'invoice' THEN ARRAY[s.account_manager_id]
      ELSE ARRAY[]::uuid[] END)
    JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
    JOIN approvers a ON a.user_id = u.id
    WHERE s.id = _unit_id AND c.status = 'active' AND c.is_enabled
  )
  SELECT user_id FROM assigned
  UNION
  SELECT user_id FROM approvers WHERE NOT EXISTS (SELECT 1 FROM assigned)
$$;
REVOKE ALL ON FUNCTION public.site_notice_user_ids(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_notice_user_ids(text, uuid) TO authenticated;
