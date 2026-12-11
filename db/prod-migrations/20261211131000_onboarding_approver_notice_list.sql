-- Onboarding approval notices reach everyone who can actually approve. Before, the list was fixed
-- roles + three hard-coded phones (the Super Admin, already covered by role) + module-level
-- employees.can_approve, while the approve right is the Access Control switch
-- employees::approvals (person/designation/department overrides included). People given that switch
-- never heard about pending joiners. The existing recipients (HR, leadership, admins) are kept.
CREATE OR REPLACE FUNCTION public.get_onboarding_approver_user_ids()
RETURNS TABLE(user_id uuid) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  saved text := current_setting('request.jwt.claims', true);
  r record;
  ok boolean;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _onb_approvers(id uuid PRIMARY KEY) ON COMMIT DROP;
  DELETE FROM _onb_approvers WHERE true;
  INSERT INTO _onb_approvers
  SELECT DISTINCT u.id FROM auth.users u
  JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE c.status = 'active'
    AND (c.role_key IN ('hr', 'leadership', 'admin', 'super_admin')
         OR c.role_key IN (SELECT role_key FROM public.role_permissions WHERE module_key = 'employees' AND can_approve))
  ON CONFLICT DO NOTHING;
  -- Everyone Access Control lets approve onboarding (evaluated as that person).
  FOR r IN
    SELECT DISTINCT ON (u.id) u.id, u.email FROM auth.users u
    JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
    WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
      AND u.id NOT IN (SELECT id FROM _onb_approvers)
  LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated', 'email', r.email)::text, true);
    BEGIN ok := public.current_user_can_approve_onboarding(); EXCEPTION WHEN others THEN ok := false; END;
    IF ok THEN INSERT INTO _onb_approvers VALUES (r.id) ON CONFLICT DO NOTHING; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(saved, ''), true);
  RETURN QUERY SELECT id FROM _onb_approvers;
END $$;
