-- Workflow step approvers: designation + department together mean "this designation IN this department"
-- (e.g. Head · HR = the HR Head), so an approval follows the position, not a named person.
-- Named people always match; designation-only = anyone holding it; department-only = the whole department.
CREATE OR REPLACE FUNCTION public.workflow_step_matches(_step_id uuid, _candidate uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workflow_steps s JOIN public.candidates c ON c.id = _candidate
    WHERE s.id = _step_id AND s.is_active AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) AND
      CASE WHEN s.approver_candidate_id IS NOT NULL OR cardinality(s.approver_candidate_ids) > 0
             OR s.approver_department_id IS NOT NULL OR cardinality(s.approver_designation_ids) > 0
        THEN c.id = s.approver_candidate_id OR c.id = ANY (s.approver_candidate_ids)
          OR (CASE
                WHEN cardinality(s.approver_designation_ids) > 0 AND s.approver_department_id IS NOT NULL
                  THEN c.designation_id = ANY (s.approver_designation_ids) AND c.department_id = s.approver_department_id
                WHEN cardinality(s.approver_designation_ids) > 0 THEN c.designation_id = ANY (s.approver_designation_ids)
                WHEN s.approver_department_id IS NOT NULL THEN c.department_id = s.approver_department_id
                ELSE false END)
        ELSE (coalesce(s.approver_role_key,'') <> '' AND c.role_key = s.approver_role_key)
          OR c.role_key = ANY (s.approver_role_keys) END);
$$;

-- Offer step 1 = the HR Head position (designation Head in the HR department).
UPDATE public.workflow_steps s SET
  approver_designation_ids = ARRAY(SELECT id FROM public.designations WHERE name = 'Head'),
  approver_department_id = (SELECT id FROM public.departments WHERE name = 'HR' LIMIT 1),
  updated_at = now()
FROM public.workflow_definitions d
WHERE d.id = s.workflow_id AND d.key = 'recruitment_onboarding' AND s.step_order = 1
  AND EXISTS (SELECT 1 FROM public.designations WHERE name = 'Head')
  AND EXISTS (SELECT 1 FROM public.departments WHERE name = 'HR');
