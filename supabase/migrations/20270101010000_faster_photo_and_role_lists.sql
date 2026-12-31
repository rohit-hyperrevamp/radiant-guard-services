-- Speed only: both lists return exactly the same rows as before.

-- Photos to check: "may I decide this one" is asked once per person and site, not once per photo.
CREATE OR REPLACE FUNCTION public.guard_photos_to_check()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT public.current_user_candidate_id() AS cid, public.current_user_unit_ids() AS units),
  mine AS MATERIALIZED (
    SELECT pc.id, pc.candidate_id, c.full_name, c.employee_code, pc.unit_id, pc.selfie_path, pc.responded_at, pc.status, pc.distance_from_site
      FROM public.presence_checks pc JOIN public.candidates c ON c.id = pc.candidate_id CROSS JOIN me
     WHERE auth.uid() IS NOT NULL AND pc.check_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 3
       AND pc.status IN ('passed', 'outside') AND pc.selfie_path IS NOT NULL AND pc.reviewed_at IS NULL
       AND (pc.unit_id = ANY (me.units) OR c.reports_to = me.cid)),
  allowed AS MATERIALIZED (
    SELECT p.candidate_id, p.unit_id FROM (SELECT DISTINCT m.candidate_id, m.unit_id FROM mine m) p
     WHERE public.guard_check_can_act(p.candidate_id, p.unit_id)),
  rows AS (
    SELECT m.id, m.candidate_id, m.full_name, m.employee_code, m.unit_id, u.name AS unit_name, u.code AS unit_code, m.selfie_path, m.responded_at, m.status, m.distance_from_site
      FROM mine m JOIN allowed a ON a.candidate_id = m.candidate_id AND a.unit_id IS NOT DISTINCT FROM m.unit_id
      LEFT JOIN public.units u ON u.id = m.unit_id
     ORDER BY m.responded_at DESC LIMIT 60)
  SELECT coalesce(jsonb_agg(to_jsonb(rows) ORDER BY rows.responded_at DESC), '[]'::jsonb) FROM rows;
$function$;

-- People on a role their client's contract does not have: the contract roles are read once, and nothing is
-- worked out for a viewer who gets no rows anyway.
CREATE OR REPLACE FUNCTION public.get_missing_contract_designations()
 RETURNS TABLE(candidate_id uuid, full_name text, employee_code text, candidate_code text, unit_id uuid, unit_name text, unit_code text, customer_name text, designation_id uuid, designation_name text, contract_id uuid, missing_since date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH viewer AS MATERIALIZED (
    SELECT v.*, (v.is_admin OR v.role_key IN ('finance', 'accounts')) AS sees_all FROM (
      SELECT public.current_user_role_key() AS role_key,
             public.current_user_candidate_id() AS candidate_id,
             auth.uid() AS user_id,
             coalesce(public.is_admin_user(), false) AS is_admin) v
  ),
  people AS MATERIALIZED (
    SELECT c.id, c.full_name, c.employee_code, c.candidate_code
    FROM viewer v JOIN public.candidates c
      ON v.sees_all OR (v.role_key = 'field_officer' AND (c.created_by = v.user_id OR c.reports_to = v.candidate_id))
    WHERE c.is_enabled = true AND c.status IN ('active', 'approved', 'pending')
  ),
  current_contract AS MATERIALIZED (
    SELECT DISTINCT ON (cc.unit_id) cc.unit_id, cc.id AS contract_id
    FROM public.client_contracts cc
    WHERE cc.record_type = 'client'
      AND cc.status = 'active'
      AND cc.start_date <= CURRENT_DATE
      AND COALESCE(cc.expiry_date, cc.end_date, 'infinity'::date) >= CURRENT_DATE
    ORDER BY cc.unit_id, cc.start_date DESC, cc.created_at DESC
  ),
  roles AS MATERIALIZED (
    SELECT DISTINCT cr.contract_id, cr.designation_id
    FROM public.contract_resources cr JOIN current_contract k ON k.contract_id = cr.contract_id
  )
  SELECT c.id, c.full_name, NULLIF(c.employee_code, ''), NULLIF(c.candidate_code, ''),
         cu.unit_id, u.name, u.code, COALESCE(cust.name, 'Organization pending'),
         cu.designation_id, d.name, cc.contract_id,
         COALESCE(cu.designation_assigned_at, cu.created_at)::date
  FROM people c
  JOIN public.candidate_units cu ON cu.candidate_id = c.id
  JOIN public.units u ON u.id = cu.unit_id AND u.is_billable IS DISTINCT FROM false
  LEFT JOIN public.customers cust ON cust.id = u.customer_id
  JOIN public.designations d ON d.id = cu.designation_id
  LEFT JOIN current_contract cc ON cc.unit_id = cu.unit_id
  LEFT JOIN roles r ON r.contract_id = cc.contract_id AND r.designation_id = cu.designation_id
  WHERE cu.designation_id IS NOT NULL AND r.contract_id IS NULL
  ORDER BY COALESCE(cu.designation_assigned_at, cu.created_at) ASC, c.full_name ASC;
$function$;

-- Trigger functions are never called by hand: no reason for the login page's key to be able to.
DO $$ DECLARE f record; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
             AND p.prorettype = 'trigger'::regtype AND has_function_privilege('anon', p.oid, 'EXECUTE') LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
  END LOOP;
END $$;
