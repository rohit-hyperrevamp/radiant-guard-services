-- Employees page and Morning Brief: one answer instead of many requests.
-- Read only. Both run with the caller's own rights, so every access rule on the tables still applies.
CREATE OR REPLACE FUNCTION public.employee_working_rows()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC, x.id), '[]'::jsonb) FROM (
    SELECT id, candidate_code, employee_code, rejection_reason, aadhaar_number, full_name, photo_url, photo_thumb_url, mobile, email, unit_id, designation_id, department_id, status, role_key, non_billable, is_enabled, reports_to, offboarding_reason_id, offboarded_at, assigned_asset_ids, no_hire, offboarding_details, onboarding_details, date_of_birth, preferred_joining_date, approved_at, created_by, created_at, updated_at
    FROM candidates WHERE status <> 'inactive') x
$$;
REVOKE ALL ON FUNCTION public.employee_working_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.employee_working_rows() TO authenticated, service_role;

-- Saved money figures for exactly the asked site periods (many small payroll windows together).
CREATE OR REPLACE FUNCTION public.finance_totals_for_periods(p_periods jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(t) - 'lease_token' - 'lease_until' ORDER BY t.unit_id), '[]'::jsonb)
  FROM (SELECT DISTINCT u, s, e FROM jsonb_to_recordset(coalesce(p_periods, '[]'::jsonb)) AS q(u uuid, s date, e date)) p
  JOIN finance_period_totals t ON t.unit_id = p.u AND t.period_start = p.s AND t.period_end = p.e
$$;
REVOKE ALL ON FUNCTION public.finance_totals_for_periods(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_totals_for_periods(jsonb) TO authenticated, service_role;
