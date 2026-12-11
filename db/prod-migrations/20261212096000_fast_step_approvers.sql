-- Step approvers in one set-based query (same rule as workflow_step_matches) instead of calling the
-- matcher once per employee (7k+ rows, ~2 s per step) — the pending tracker and notices stay fast.
CREATE OR REPLACE FUNCTION public.workflow_step_approver_ids(_workflow_key text, _step_order integer)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH s AS (
    SELECT st.* FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key = _workflow_key AND st.step_order = _step_order AND st.is_active LIMIT 1),
  m AS (
    SELECT s.*, (s.approver_candidate_id IS NOT NULL OR cardinality(s.approver_candidate_ids) > 0
                 OR s.approver_department_id IS NOT NULL OR cardinality(s.approver_designation_ids) > 0) AS narrowed
    FROM s)
  SELECT c.id FROM m JOIN public.candidates c ON
    CASE WHEN m.narrowed THEN
      c.id = m.approver_candidate_id OR c.id = ANY (m.approver_candidate_ids)
      OR (CASE
            WHEN cardinality(m.approver_designation_ids) > 0 AND m.approver_department_id IS NOT NULL
              THEN c.designation_id = ANY (m.approver_designation_ids) AND c.department_id = m.approver_department_id
            WHEN cardinality(m.approver_designation_ids) > 0 THEN c.designation_id = ANY (m.approver_designation_ids)
            WHEN m.approver_department_id IS NOT NULL THEN c.department_id = m.approver_department_id
            ELSE false END)
    ELSE (coalesce(m.approver_role_key,'') <> '' AND c.role_key = m.approver_role_key) OR c.role_key = ANY (m.approver_role_keys) END
  WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true);
$$;
