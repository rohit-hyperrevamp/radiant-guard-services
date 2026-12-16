-- Uniform hand-over "Find the guard" timed out for field officers (17-Dec): inv_can_serve_guard
-- re-ran is_admin_user / inv_can / the assigned-guard list for every guard in the company before
-- the name filter. Same rule as inv_can_serve_guard, but the caller's access is worked out once
-- and only name matches are checked. (Old body: name filter + inv_can_serve_guard(c.id) per row.)
CREATE OR REPLACE FUNCTION public.inv_guard_search(_q text)
 RETURNS TABLE(id uuid, full_name text, employee_code text, unit_name text, mobile_last4 text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH words AS (SELECT w FROM regexp_split_to_table(lower(trim(coalesce(_q, ''))), '\s+') w WHERE w <> ''),
  me AS MATERIALIZED (
    SELECT public.is_admin_user() AS adm, public.current_user_candidate_id() AS cid,
           public.inv_can('issuances', 'edit') AS can_iss, public.current_user_has_branch_scope() AS br
  ),
  hits AS MATERIALIZED (
    SELECT c.id, c.full_name, c.employee_code, c.unit_id, c.mobile, c.reports_to
      FROM public.candidates c
     WHERE c.role_key IN ('guard','security_guard') AND c.status IN ('active','approved')
       AND length(trim(coalesce(_q, ''))) >= 2
       AND NOT EXISTS (SELECT 1 FROM words WHERE position(words.w IN lower(coalesce(c.full_name, '') || ' ' || coalesce(c.employee_code, '') || ' ' || coalesce(c.mobile, ''))) = 0)
  ),
  assigned AS MATERIALIZED (
    SELECT g AS id FROM public.current_user_assigned_guard_ids() g
     WHERE (SELECT can_iss AND br FROM me)
  )
  SELECT h.id, h.full_name, h.employee_code, u.name, right(h.mobile, 4)
    FROM hits h CROSS JOIN me LEFT JOIN public.units u ON u.id = h.unit_id
   WHERE me.adm
      OR (me.cid IS NOT NULL AND h.reports_to = me.cid)
      OR (me.can_iss AND (NOT me.br OR h.id IN (SELECT id FROM assigned) OR public.is_candidate_in_current_user_branch(h.id)))
   ORDER BY h.full_name LIMIT 20;
$function$;
