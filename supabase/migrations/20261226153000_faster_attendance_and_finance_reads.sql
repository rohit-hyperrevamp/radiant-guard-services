-- Speed (26-Dec). Same access and same results, less work per request.
-- 1. Attendance rows: ask "may this person see all sites?" once, before comparing each row with the person's site list.
ALTER POLICY "Scoped read attendance_entries" ON public.attendance_entries USING (
  ((COALESCE((SELECT public.current_user_role_key()), ''::text) <> 'hr_executive'::text)
    AND ((SELECT public.is_admin_user()) OR (NOT (SELECT public.current_user_has_branch_scope()))))
  OR unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids())))
  OR ((COALESCE((SELECT public.current_user_role_key()), ''::text) <> 'hr_executive'::text)
    AND unit_id IN (SELECT unnest((SELECT public.current_user_branch_unit_ids())))));

-- 2. "Which sites have attendance filled?" (a third of all database time): one lookup per site for people who see every site.
CREATE OR REPLACE FUNCTION public._reads_all_attendance()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND public.guard_absence_access_allowed()
     AND public.current_user_is_backoffice()
     AND coalesce(public.current_user_role_key(), '') <> 'accounts'
     AND (public.current_user_office_all_sites()
          OR public.current_user_hr_attendance_all_sites(false)
          OR (coalesce(public.current_user_role_key(), '') <> 'hr_executive'
              AND (public.is_admin_user() OR NOT public.current_user_has_branch_scope())));
$function$;
CREATE OR REPLACE FUNCTION public._attendance_filled_units_all(p_periods jsonb)
 RETURNS SETOF uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF public._reads_all_attendance() IS NOT TRUE THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT (p->>'unit_id')::uuid
    FROM jsonb_array_elements(coalesce(p_periods, '[]'::jsonb)) p
    WHERE EXISTS (SELECT 1 FROM public.attendance_entries e
      WHERE e.unit_id = (p->>'unit_id')::uuid AND e.entry_date BETWEEN (p->>'start')::date AND (p->>'end')::date
        AND (coalesce(e.code, '') <> '' OR coalesce(e.ot_hours, 0) > 0));
END $function$;
CREATE OR REPLACE FUNCTION public.attendance_filled_units(p_periods jsonb)
 RETURNS SETOF uuid LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
BEGIN
  IF public._reads_all_attendance() THEN
    RETURN QUERY SELECT * FROM public._attendance_filled_units_all(p_periods);
  ELSE
    RETURN QUERY SELECT (p->>'unit_id')::uuid
      FROM jsonb_array_elements(coalesce(p_periods, '[]'::jsonb)) p
      WHERE EXISTS (SELECT 1 FROM public.attendance_entries e
        WHERE e.unit_id = (p->>'unit_id')::uuid AND e.entry_date BETWEEN (p->>'start')::date AND (p->>'end')::date
          AND (coalesce(e.code, '') <> '' OR coalesce(e.ot_hours, 0) > 0));
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public._reads_all_attendance(), public._attendance_filled_units_all(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._reads_all_attendance(), public._attendance_filled_units_all(jsonb) TO authenticated;

-- 3. Finance totals are read by period; the key starts with the site, so every read scanned the whole table.
CREATE INDEX IF NOT EXISTS finance_period_totals_period_idx ON public.finance_period_totals (period_start, period_end, unit_id);

-- 4. Missing designations: the admin check ran once per person instead of once.
CREATE OR REPLACE FUNCTION public.get_missing_contract_designations()
 RETURNS TABLE(candidate_id uuid, full_name text, employee_code text, candidate_code text, unit_id uuid, unit_name text, unit_code text, customer_name text, designation_id uuid, designation_name text, contract_id uuid, missing_since date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH viewer AS (
    SELECT public.current_user_role_key() AS role_key,
           public.current_user_candidate_id() AS candidate_id,
           auth.uid() AS user_id
  ),
  current_contract AS (
    SELECT DISTINCT ON (cc.unit_id) cc.unit_id, cc.id AS contract_id
    FROM public.client_contracts cc
    WHERE cc.record_type = 'client'
      AND cc.status = 'active'
      AND cc.start_date <= CURRENT_DATE
      AND COALESCE(cc.expiry_date, cc.end_date, 'infinity'::date) >= CURRENT_DATE
    ORDER BY cc.unit_id, cc.start_date DESC, cc.created_at DESC
  )
  SELECT c.id, c.full_name, NULLIF(c.employee_code, ''), NULLIF(c.candidate_code, ''),
         cu.unit_id, u.name, u.code, COALESCE(cust.name, 'Organization pending'),
         cu.designation_id, d.name, cc.contract_id,
         COALESCE(cu.designation_assigned_at, cu.created_at)::date
  FROM public.candidate_units cu
  JOIN public.candidates c ON c.id = cu.candidate_id
  JOIN public.units u ON u.id = cu.unit_id AND u.is_billable IS DISTINCT FROM false
  LEFT JOIN public.customers cust ON cust.id = u.customer_id
  JOIN public.designations d ON d.id = cu.designation_id
  LEFT JOIN current_contract cc ON cc.unit_id = cu.unit_id
  CROSS JOIN viewer v
  WHERE c.is_enabled = true
    AND c.status IN ('active', 'approved', 'pending')
    AND cu.designation_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.contract_resources cr
      WHERE cr.contract_id = cc.contract_id AND cr.designation_id = cu.designation_id
    )
    AND (
      (SELECT public.is_admin_user())
      OR v.role_key IN ('finance', 'accounts')
      OR (v.role_key = 'field_officer' AND (c.created_by = v.user_id OR c.reports_to = v.candidate_id))
    )
  ORDER BY COALESCE(cu.designation_assigned_at, cu.created_at) ASC, c.full_name ASC;
$function$

;
