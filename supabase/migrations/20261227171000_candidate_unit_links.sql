-- Employees page: who is posted where, in one answer instead of a request per 1,000 rows.
-- Read only. Runs with the caller's own rights, so every access rule on candidate_units still applies.
CREATE OR REPLACE FUNCTION public.candidate_unit_links()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('candidate_id', cu.candidate_id, 'unit_id', cu.unit_id, 'is_primary', cu.is_primary) ORDER BY cu.id), '[]'::jsonb)
  FROM candidate_units cu
$$;
REVOKE ALL ON FUNCTION public.candidate_unit_links() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.candidate_unit_links() TO authenticated, service_role;
