-- Contract expiry follows the client AGREEMENT (owner 15-Dec): the latest agreement end date on record
-- (client_agreements.valid_to) is when the client's contract falls due for renewal. An agreement written as
-- "NO EXPIRY PERIOD" / "Indefinite" never falls due; a site without a dated agreement keeps its contract end date.
-- Used by the dashboard renewals (dashboard_master_counts, dashboard_counts), the daily expiry alerts and the
-- Clients & Contracts register (contract_due_dates()). Contract start/end stay the payroll/invoice period.

CREATE OR REPLACE FUNCTION public.contract_due_date(_unit uuid, _contract_end date)
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN bool_or(a.valid_to IS NOT NULL) THEN max(a.valid_to)
    WHEN bool_or(coalesce(a.valid_to_text, '') ~* '(no expiry|indefinite)') THEN NULL
    ELSE _contract_end END
  FROM (SELECT valid_to, valid_to_text FROM public.client_agreements WHERE unit_id = _unit
        UNION ALL SELECT NULL::date, NULL::text) a;
$$;
REVOKE ALL ON FUNCTION public.contract_due_date(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_due_date(uuid, date) TO authenticated;

-- Per site: the agreement start/end that the register shows and expiry follows (sites with agreement records only).
DROP FUNCTION IF EXISTS public.contract_due_dates();
CREATE OR REPLACE FUNCTION public.contract_due_dates()
 RETURNS TABLE(unit_id uuid, agreement_start date, due_date date, no_expiry boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT a.unit_id, max(a.valid_from), max(a.valid_to),
         NOT bool_or(a.valid_to IS NOT NULL) AND bool_or(coalesce(a.valid_to_text, '') ~* '(no expiry|indefinite)')
  FROM public.client_agreements a
  WHERE (public.current_user_module_access('contracts','view') OR public.current_user_sales_sees_clients())
  GROUP BY a.unit_id;
$$;
REVOKE ALL ON FUNCTION public.contract_due_dates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_due_dates() TO authenticated;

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
    AND (cc.end_date IS NULL OR cc.end_date >= params.today)
)
SELECT jsonb_build_object(
  'orgs', (SELECT count(*) FROM public.customers cu
           WHERE cu.status = 'active'
             AND (p_scope IS NULL OR EXISTS (SELECT 1 FROM vu WHERE vu.customer_id = cu.id))),
  'units', (SELECT count(*) FROM vu),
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
$function$

;

CREATE OR REPLACE FUNCTION public.dashboard_counts(p_start date, p_end date, p_today date, p_horizon date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'orgs', (select count(*) from customers),
    'units', (select count(*) from units),
    'employees', (
      select count(*) from candidates
      where is_enabled and status in ('active', 'approved')
    ),
    'contractsActive', (
      select count(*) from client_contracts where status = 'active'
    ),
    'contractsExpiring', coalesce((
      select jsonb_agg(x)
      from (
        select jsonb_build_object(
                 'id', c.id,
                 'contract_code', c.contract_code,
                 'end_date', public.contract_due_date(c.unit_id, c.end_date),
                 'unit_id', c.unit_id,
                 'status', c.status
               ) as x
        from client_contracts c
        where c.status = 'active'
          and public.contract_due_date(c.unit_id, c.end_date) >= p_today
          and public.contract_due_date(c.unit_id, c.end_date) <= p_horizon
        order by public.contract_due_date(c.unit_id, c.end_date)
        limit 10
      ) s
    ), '[]'::jsonb),
    'vehicles', (select count(*) from vehicles),
    'fuelTotal', coalesce((
      select sum(coalesce(amount, 0)) from vehicle_fuel_entries
      where entry_date >= p_start and entry_date <= p_end
    ), 0),
    'items', (select count(*) from inv_items),
    'sheetCounts', (
      select jsonb_build_object(
        'approved', count(*) filter (where lower(coalesce(status, '')) = 'approved'),
        'pending',  count(*) filter (where lower(coalesce(status, '')) in ('submitted', 'pending')),
        'rejected', count(*) filter (where lower(coalesce(status, '')) = 'rejected'),
        'draft',    count(*) filter (where lower(coalesce(status, '')) not in ('approved', 'submitted', 'pending', 'rejected'))
      )
      from attendance_sheets
      where period_start <= p_end and period_end >= p_start
    ),
    'runCounts', (
      select jsonb_build_object(
        'approved', count(*) filter (where lower(coalesce(status, '')) = 'approved'),
        'pending',  count(*) filter (where lower(coalesce(status, '')) = 'submitted'),
        'rejected', count(*) filter (where lower(coalesce(status, '')) = 'rejected'),
        'draft',    count(*) filter (where lower(coalesce(status, '')) not in ('approved', 'submitted', 'rejected')),
        'processed', count(*) filter (where lower(coalesce(payroll_status, '')) = 'processed'),
        'open',      count(*) filter (where lower(coalesce(payroll_status, 'open')) <> 'processed')
      )
      from payroll_runs
      where period_start <= p_end and period_end >= p_start
    )
  );
$function$

;

CREATE OR REPLACE FUNCTION public.send_contract_expiry_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer; _days integer[]; _on boolean;
BEGIN
  SELECT days_before, enabled INTO _days, _on FROM public.contract_expiry_alert_settings LIMIT 1;
  IF _days IS NULL THEN _days := '{90,60,45,30,15,10,5,3,2,1}'; END IF;
  IF _on IS FALSE THEN RETURN 0; END IF;
  WITH base AS (
    SELECT cc.id, cc.contract_code, cc.unit_id,
           public.contract_due_date(cc.unit_id, COALESCE(cc.end_date, cc.expiry_date)) AS ends
      FROM public.client_contracts cc
     WHERE cc.record_type = 'client' AND cc.status = 'active'
  ),
  due AS (
    SELECT b.id, b.contract_code, b.unit_id, b.ends,
           (b.ends - (now() AT TIME ZONE 'Asia/Kolkata')::date) AS days_left,
           u.name AS unit_name, u.code AS unit_code, cu.name AS org_name, u.customer_id
      FROM base b
      JOIN public.units u ON u.id = b.unit_id
      LEFT JOIN public.customers cu ON cu.id = u.customer_id
     WHERE b.ends IS NOT NULL
       AND (b.ends - (now() AT TIME ZONE 'Asia/Kolkata')::date) = ANY(_days)
  ),
  people AS (
    SELECT c.id AS cid, au.id AS user_id, c.role_key, c.unit_id
      FROM public.candidates c
      JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE COALESCE(c.status,'') = 'active' AND public.candidate_gets_contract_expiry_alerts(c.id)
  ),
  pairs AS (
    SELECT p.user_id, d.* FROM people p JOIN due d ON
      p.role_key <> 'hr_executive'
      OR d.unit_id = p.unit_id
      OR d.unit_id IN (SELECT cu2.unit_id FROM public.candidate_units cu2 WHERE cu2.candidate_id = p.cid)
  ),
  ins AS (
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT pr.user_id, 'contract_expiry:' || pr.days_left,
           'Agreement expiring in ' || pr.days_left || CASE WHEN pr.days_left = 1 THEN ' day' ELSE ' days' END,
           COALESCE(pr.unit_code || ' – ', '') || COALESCE(pr.unit_name, 'Client')
             || COALESCE(' (' || pr.org_name || ')', '')
             || ': the client agreement (contract ' || COALESCE(pr.contract_code, '') || ') expires on '
             || to_char(pr.ends, 'DD Mon YYYY') || '. Renew or extend it before then.',
           '/admin/contracts/client-contracts?unit=' || pr.unit_id::text, 'client_contract', pr.id::text
      FROM pairs pr
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications x
                        WHERE x.user_id = pr.user_id AND x.entity_id = pr.id::text
                          AND x.type = 'contract_expiry:' || pr.days_left
                          AND x.created_at > now() - interval '20 hours')
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $function$;
