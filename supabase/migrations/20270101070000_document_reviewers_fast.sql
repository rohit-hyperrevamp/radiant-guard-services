-- Who checks employee documents: same people, found about ten times faster. "My pending" and the pending tracker ask this
-- on every home page (0.5 s of their 1 to 2 s on live, 1-Jan-2027).
CREATE OR REPLACE FUNCTION public.document_reviewer_user_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  -- Same order as current_user_effective_permissions: the closest level with any Employees row decides.
  -- Only people who could be reviewers are looked at (a switch row or a role that says so), and their login is found last.
  WITH lvl AS MATERIALIZED (
    SELECT c.id cid, o.sub_module_key, o.can_approve, 1 lv FROM public.access_overrides o JOIN public.candidates c ON c.id = o.scope_id
     WHERE o.scope_type = 'employee' AND o.module_key = 'employees' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
    UNION ALL
    SELECT c.id cid, o.sub_module_key, o.can_approve, CASE WHEN o.department_id IS NULL THEN 3 ELSE 2 END lv FROM public.access_overrides o JOIN public.candidates c ON c.designation_id = o.scope_id AND (o.department_id IS NULL OR o.department_id = c.department_id)
     WHERE o.scope_type = 'designation' AND o.module_key = 'employees' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
    UNION ALL
    SELECT c.id cid, o.sub_module_key, o.can_approve, 4 lv FROM public.access_overrides o JOIN public.candidates c ON c.department_id = o.scope_id
     WHERE o.scope_type = 'department' AND o.module_key = 'employees' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)),
  best AS (SELECT cid, min(lv) lv FROM lvl GROUP BY cid),
  chosen AS MATERIALIZED (
    SELECT l.cid FROM lvl l JOIN best b ON b.cid = l.cid AND b.lv = l.lv WHERE l.sub_module_key = 'document_review' GROUP BY l.cid HAVING bool_or(l.can_approve)
    UNION
    SELECT c.id FROM public.candidates c
     WHERE c.role_key IN (SELECT p.role_key FROM public.role_permissions p WHERE p.module_key = 'employees' AND p.sub_module_key = 'document_review' AND p.can_approve)
       AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) AND NOT EXISTS (SELECT 1 FROM best b WHERE b.cid = c.id)),
  reviewers AS MATERIALIZED (SELECT DISTINCT u.uid FROM chosen x JOIN public.candidates c ON c.id = x.cid AND coalesce(c.role_key, '') <> 'super_admin'
    CROSS JOIN LATERAL (SELECT public.get_user_id_by_candidate_id(c.id) uid) u WHERE u.uid IS NOT NULL)
  SELECT uid FROM reviewers
  UNION
  -- Nobody in Recruitment can verify: the Super Admin is told, so nothing waits unseen.
  SELECT public.get_user_id_by_candidate_id(s.id) FROM public.candidates s
   WHERE NOT EXISTS (SELECT 1 FROM reviewers) AND s.role_key = 'super_admin' AND s.status IN ('active','approved')
     AND coalesce(s.is_enabled, true) AND public.get_user_id_by_candidate_id(s.id) IS NOT NULL;
$function$;
