-- Speed (26-Dec): the dashboard counts looked up every site and contract one by one. Same numbers from one read of each list.
CREATE OR REPLACE FUNCTION public.active_client_site_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT u.id FROM public.units u LEFT JOIN public.customers c ON c.id = u.customer_id
   WHERE auth.uid() IS NOT NULL AND u.status = 'active' AND NOT coalesce(c.is_own_company, false)
     AND EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.unit_id = u.id AND cc.status = 'active'
                  AND coalesce(cc.record_type, 'client') = 'client');
$function$;
CREATE OR REPLACE FUNCTION public.no_expiry_site_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT DISTINCT a.unit_id FROM public.client_agreements a
   WHERE auth.uid() IS NOT NULL AND a.unit_id IS NOT NULL AND a.valid_to IS NULL AND coalesce(a.valid_to_text, '') ~* '(no expiry|indefinite)';
$function$;
REVOKE ALL ON FUNCTION public.active_client_site_ids(), public.no_expiry_site_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.active_client_site_ids(), public.no_expiry_site_ids() TO authenticated;

CREATE OR REPLACE FUNCTION public.dashboard_master_counts(p_scope uuid[] DEFAULT NULL::uuid[], p_today date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
WITH params AS (
  SELECT coalesce(p_today, (now() AT TIME ZONE 'Asia/Kolkata')::date) AS today
),
u AS (
  SELECT id, customer_id FROM public.units WHERE status = 'active'
),
-- One read of each list instead of one lookup per site (same rules: is_active_client_site, contract_due_date).
live AS MATERIALIZED (SELECT x AS id FROM public.active_client_site_ids() x),
open_ended AS MATERIALIZED (SELECT x AS id FROM public.no_expiry_site_ids() x),
vu AS (
  SELECT id, customer_id FROM u WHERE p_scope IS NULL OR id = ANY (p_scope)
),
pending AS (
  SELECT previous_candidate_id AS id FROM public.rehire_requests WHERE status = 'pending' AND previous_candidate_id IS NOT NULL
  UNION
  SELECT new_candidate_id FROM public.rehire_requests WHERE status = 'pending' AND new_candidate_id IS NOT NULL
),
people AS (
  SELECT c.id, c.unit_id, c.status, c.is_enabled, c.employee_code, c.approved_at, c.created_at, c.updated_at,
         -- JS: p.mobile?.trim() || p.id
         coalesce(nullif(regexp_replace(coalesce(c.mobile, ''), '^\s+|\s+$', '', 'g'), ''), c.id::text) AS grp
  FROM public.candidates c
  WHERE c.status <> 'inactive'
),
best AS (
  SELECT DISTINCT ON (p.grp) p.*
  FROM people p
  WHERE p.status IN ('active', 'approved')
  ORDER BY p.grp,
           (p.is_enabled IS TRUE) DESC,                                            -- Number(is_enabled), null -> 0
           coalesce(substring(coalesce(p.employee_code, '') FROM '(\d+)$')::numeric, 0) DESC,
           coalesce(p.approved_at, p.created_at, p.updated_at) DESC NULLS LAST,    -- "" sorts lowest
           p.id::text COLLATE "C" DESC
),
emp AS (
  SELECT count(*) AS n
  FROM best b
  WHERE b.is_enabled IS TRUE
    AND NOT EXISTS (SELECT 1 FROM pending x WHERE x.id = b.id)
    AND (p_scope IS NULL OR (b.unit_id IS NOT NULL AND b.unit_id = ANY (p_scope)))
),
ac AS (
  SELECT cc.id, cc.contract_code, cc.unit_id, cc.status, cc.end_date,
         CASE WHEN cc.unit_id IN (SELECT id FROM open_ended) THEN NULL ELSE cc.end_date END AS due_date
  FROM public.client_contracts cc, params
  WHERE cc.status = 'active'
    AND (cc.unit_id IS NULL OR EXISTS (SELECT 1 FROM u WHERE u.id = cc.unit_id))
    AND (p_scope IS NULL OR (cc.unit_id IS NOT NULL AND cc.unit_id = ANY (p_scope)))
    AND (cc.unit_id IS NULL OR cc.unit_id IN (SELECT id FROM live))
)
SELECT jsonb_build_object(
  'orgs', (SELECT count(*) FROM public.customers cu
           WHERE cu.status = 'active'
             AND (p_scope IS NULL OR EXISTS (SELECT 1 FROM vu WHERE vu.customer_id = cu.id))),
  -- Active clients (owner 21-Dec): one rule everywhere — active site, live (status active) contract, not Radiant's own sites.
  'units', (SELECT count(*) FROM vu WHERE vu.id IN (SELECT id FROM live)),
  'employees', (SELECT n FROM emp),
  'contractsActive', (SELECT count(*) FROM ac),
  'contractsExpiring', coalesce((
     SELECT jsonb_agg(jsonb_build_object(
              'id', ac.id, 'contract_code', ac.contract_code, 'unit_id', coalesce(ac.unit_id::text, ''),
              'status', ac.status, 'end_date', ac.due_date::text)
            ORDER BY ac.due_date, ac.id)
     FROM ac, params
     WHERE ac.due_date IS NOT NULL AND ac.due_date >= params.today AND ac.due_date <= params.today + 60), '[]'::jsonb)
);
$function$;
