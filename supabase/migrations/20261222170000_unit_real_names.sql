-- Client real names (owner 22-Dec): the name in the client's own sales register (Tally ledger) is the
-- site's main name everywhere (lists, invoices, payroll, compliance); the name we used before is kept as
-- a nickname (alias_name) that stays searchable. real_name_source says where the main name came from.
alter table public.units add column if not exists alias_name text;
alter table public.units add column if not exists real_name_source text;
comment on column public.units.alias_name is 'Nickname / earlier name of the site (searchable); main name = client''s real invoice name.';
comment on column public.units.real_name_source is 'Where the main name came from, e.g. tally-sales-register-2026-12-22.';

-- Charter rows carry the nickname so register searches find a site by either name.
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
    SELECT u.id, u.code, u.name, u.alias_name, coalesce(u.location, '') location, u.branch_id, coalesce(u.customer_id::text, '') customer_id,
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
$function$
;
