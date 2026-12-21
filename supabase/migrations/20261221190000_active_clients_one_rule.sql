-- Active clients = the Drive list (owner 21-Dec): GREEN + BLUE + PURPLE rows (1,681) are the active clients;
-- every other active site is switched off (151 sites, none with attendance since October; staff postings kept).
-- Radiant's own sites (organisation flagged is_own_company: HO, Pune, Bangalore, Driver) stay active for office
-- payroll but are never counted as clients. One rule for every client count: public.is_active_client_site().

alter table public.customers add column if not exists is_own_company boolean not null default false;
update public.customers set is_own_company = true where id = 'a474dbb7-95f6-4a70-b27f-3fa922d29c81';

create or replace function public.is_active_client_site(_unit uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  SELECT EXISTS (
    SELECT 1 FROM public.units u LEFT JOIN public.customers c ON c.id = u.customer_id
     WHERE u.id = _unit AND u.status = 'active' AND NOT coalesce(c.is_own_company, false)
       AND EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.unit_id = u.id AND cc.status = 'active'
                    AND coalesce(cc.record_type, 'client') = 'client'));
$$;
grant execute on function public.is_active_client_site(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public._attendance_charter_units_compute(p_lite boolean, p_role text, p_cand uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _scoped boolean := coalesce(p_role, '') IN ('field_officer', 'hr_executive');
  _payload jsonb;
BEGIN
  WITH nb(k) AS (
    VALUES ('field_officer'),('branch_manager'),('hr'),('hr_executive'),('leadership'),('transport'),('inventory'),
      ('admin'),('super_admin'),('user'),('accounts'),('operations'),('operations_manager'),('area_manager'),('regional_manager')
  ), cand AS MATERIALIZED (
    SELECT c.id, c.full_name, c.unit_id FROM candidates c
    WHERE c.is_enabled AND c.status = 'active'
      AND ((coalesce(c.non_billable, false) = false AND lower(coalesce(c.role_key, '')) NOT IN (SELECT k FROM nb))
        OR c.unit_id IN (SELECT hu.id FROM units hu WHERE hu.is_billable = false))
  ), contracts AS MATERIALIZED (
    -- Same units as before (at least one active contract). contract_ranges also carries expired contracts so the
    -- registers can show a site only for months a contract covers (start..end), never after it lapses unrenewed.
    SELECT unit_id,
      array_remove(array_agg(contract_code ORDER BY contract_code) FILTER (WHERE status = 'active'), NULL) codes,
      max(end_date) FILTER (WHERE status = 'active') contract_end,
      jsonb_agg(jsonb_build_object('s', start_date, 'e', coalesce(end_date, expiry_date)) ORDER BY start_date)
        FILTER (WHERE coalesce(record_type, 'client') = 'client') ranges
    FROM client_contracts WHERE status IN ('active', 'expired') AND unit_id IS NOT NULL GROUP BY unit_id
    HAVING bool_or(status = 'active')
  ), allowed_units AS (
    SELECT fos.unit_id FROM field_officer_scope fos WHERE p_role = 'field_officer' AND fos.candidate_id = p_cand
    UNION ALL SELECT u.id FROM units u WHERE p_role = 'hr_executive' AND u.hr_executive_id = p_cand
  ), vis AS MATERIALIZED (
    -- Candidate units: active, in scope, and either under an active contract or
    -- non-billable (UN1-style home office, exempt from the contract rule).
    SELECT u.id, u.branch_id, u.customer_id, coalesce(nullif(u.client_state, ''), u.billing_state) st
    FROM units u
    WHERE u.status = 'active'
      AND (u.is_billable = false OR u.id IN (SELECT unit_id FROM contracts))
      AND ((NOT _scoped) OR u.id IN (SELECT unit_id FROM allowed_units))
  ), links AS (
    SELECT cu.unit_id, c.id, c.full_name, true AS deployed
      FROM candidate_units cu JOIN cand c ON c.id = cu.candidate_id WHERE cu.unit_id IN (SELECT id FROM vis)
    UNION ALL SELECT c.unit_id, c.id, c.full_name, true FROM cand c WHERE c.unit_id IN (SELECT id FROM vis)
    UNION ALL SELECT v.id, c.id, c.full_name, false FROM employee_scope_assignments a
      JOIN cand c ON c.id = a.candidate_id JOIN vis v ON a.scope_type = 'unit' AND v.id::text = a.scope_id
    UNION ALL SELECT v.id, c.id, c.full_name, false FROM employee_scope_assignments a
      JOIN cand c ON c.id = a.candidate_id JOIN vis v ON a.scope_type = 'branch' AND v.branch_id::text = a.scope_id
    UNION ALL SELECT v.id, c.id, c.full_name, false FROM employee_scope_assignments a
      JOIN cand c ON c.id = a.candidate_id JOIN vis v ON a.scope_type = 'customer' AND v.customer_id::text = a.scope_id
    UNION ALL SELECT v.id, c.id, c.full_name, false FROM employee_scope_assignments a
      JOIN cand c ON c.id = a.candidate_id JOIN vis v ON a.scope_type = 'state' AND v.st = a.scope_id
  ), lk AS MATERIALIZED (
    SELECT unit_id, id, max(full_name) full_name, bool_or(deployed) deployed FROM links GROUP BY unit_id, id
  ), g AS (
    SELECT lk.unit_id,
      jsonb_agg(jsonb_build_object('id', lk.id, 'name', coalesce(nullif(lk.full_name, ''), '—')) ORDER BY lk.full_name)
        FILTER (WHERE NOT p_lite) guards,
      count(*) guard_cnt,
      count(*) FILTER (WHERE lk.deployed) deployed_cnt
    FROM lk GROUP BY lk.unit_id
  ), rows AS (
    SELECT u.id, u.code, u.name, coalesce(u.location, '') location, u.branch_id, coalesce(u.customer_id::text, '') customer_id,
      coalesce(cst.name, '—') customer_name, coalesce(cst.code, '') customer_code, u.billing_state, u.billing_city,
      coalesce(nullif(u.client_state, ''), u.billing_state) client_state, coalesce(nullif(u.client_city, ''), u.billing_city) client_city,
      coalesce(ct.codes, ARRAY[]::text[]) contract_codes, ct.contract_end, ct.ranges contract_ranges, coalesce(g.guards, '[]'::jsonb) security_guards,
      coalesce(g.deployed_cnt, 0) active_employee_count, coalesce(g.guard_cnt, 0) guard_count,
      coalesce(cst.is_own_company, false) own_company
    FROM vis v JOIN units u ON u.id = v.id
    LEFT JOIN customers cst ON cst.id = u.customer_id
    LEFT JOIN contracts ct ON ct.unit_id = u.id
    LEFT JOIN g ON g.unit_id = u.id
    -- Previous rule: unit must be under a contract or have at least one link.
    WHERE ct.unit_id IS NOT NULL OR g.unit_id IS NOT NULL
  )
  SELECT jsonb_build_object(
    'units', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.customer_name, coalesce(nullif(r.name, ''), r.code)) FROM rows r), '[]'::jsonb),
    'active_employees', (SELECT count(DISTINCT lk.id) FROM lk WHERE lk.deployed AND lk.unit_id IN (SELECT r.id FROM rows r)))
  INTO _payload;
  RETURN _payload;
END
$function$;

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
         public.contract_due_date(cc.unit_id, cc.end_date) AS due_date
  FROM public.client_contracts cc, params
  WHERE cc.status = 'active'
    AND (cc.unit_id IS NULL OR EXISTS (SELECT 1 FROM u WHERE u.id = cc.unit_id))
    AND (p_scope IS NULL OR (cc.unit_id IS NOT NULL AND cc.unit_id = ANY (p_scope)))
    AND (cc.unit_id IS NULL OR public.is_active_client_site(cc.unit_id))
)
SELECT jsonb_build_object(
  'orgs', (SELECT count(*) FROM public.customers cu
           WHERE cu.status = 'active'
             AND (p_scope IS NULL OR EXISTS (SELECT 1 FROM vu WHERE vu.customer_id = cu.id))),
  -- Active clients (owner 21-Dec): one rule everywhere — active site, live (status active) contract, not Radiant's own sites.
  'units', (SELECT count(*) FROM vu WHERE public.is_active_client_site(vu.id)),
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

-- Clients & Contracts: mark Radiant's own sites so the register can keep them out of client totals.
CREATE OR REPLACE FUNCTION public.contract_register_directory()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (
    SELECT (auth.uid() IS NOT NULL) AS signed_in,
           (public.is_admin_user() OR public.current_user_has_permission('contracts', '', 'view')) AS can_view,
           coalesce(public.current_user_role_key(), '') = 'hr_executive' AS hr_exec,
           (NOT public.is_admin_user() AND EXISTS (
              SELECT 1 FROM public.employee_scope_assignments esa
              WHERE esa.candidate_id = public.current_user_candidate_id() AND esa.scope_type = 'team')) AS team_only
  ), my_units AS (
    SELECT unnest(public.current_user_unit_ids()) AS id WHERE (SELECT hr_exec OR team_only FROM me)
  )
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.unit_code), '[]'::jsonb)
  FROM (
    SELECT DISTINCT u.id AS unit_id, u.code AS unit_code, u.name AS unit_name,
      u.customer_id, coalesce(c.name, '—') AS customer_name,
      coalesce(nullif(u.client_state,''), u.billing_state, '') AS unit_state,
      coalesce(nullif(u.client_city,''), u.billing_city, '') AS unit_city,
      coalesce(c.is_own_company, false) AS own_company
    FROM public.client_contracts cc
    JOIN public.units u ON u.id = cc.unit_id
    LEFT JOIN public.customers c ON c.id = u.customer_id
    CROSS JOIN me
    WHERE me.signed_in AND me.can_view
      
  ) d;
$function$;
