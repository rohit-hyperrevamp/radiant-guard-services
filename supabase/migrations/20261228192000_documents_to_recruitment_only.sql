-- Employees' documents go to the Recruitment team only (owner 28-Dec): they alone get the notice, see the pending list and
-- verify or reject. Who that is = the Recruitment department's "Verify documents" switch in Access Control, so anyone
-- added to the department takes part. Super Admin may still decide (nobody verifies their own papers) but is not asked,
-- unless Recruitment has nobody. Safe to run twice.
INSERT INTO public.departments (name, enabled) SELECT 'Recruitment', true
 WHERE NOT EXISTS (SELECT 1 FROM public.departments WHERE lower(name) = 'recruitment');

-- The new department starts with exactly what HR has, plus the hiring pages and the document check.
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'department', r.id, NULL, a.module_key, a.sub_module_key, a.can_view, a.can_edit, a.can_delete, a.can_approve
  FROM public.departments r JOIN public.departments h ON h.name = 'HR'
  JOIN public.access_overrides a ON a.scope_type = 'department' AND a.scope_id = h.id
 WHERE lower(r.name) = 'recruitment' ON CONFLICT DO NOTHING;
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'department', r.id, NULL, p.module_key, p.sub_module_key, p.can_view, p.can_edit, p.can_delete, p.can_approve
  FROM public.departments r JOIN public.role_permissions p ON p.role_key = 'hr' AND p.module_key = 'recruitment'
 WHERE lower(r.name) = 'recruitment' ON CONFLICT DO NOTHING;

UPDATE public.access_overrides a SET can_view = x.on_, can_edit = x.on_, can_approve = x.on_, updated_at = now()
  FROM (SELECT b.id, coalesce(b.scope_type = 'department' AND lower(d.name) = 'recruitment', false) on_
          FROM public.access_overrides b LEFT JOIN public.departments d ON d.id = b.scope_id
         WHERE b.module_key = 'employees' AND b.sub_module_key = 'document_review') x
 WHERE x.id = a.id AND (a.can_view, a.can_edit, a.can_approve) IS DISTINCT FROM (x.on_, x.on_, x.on_);
UPDATE public.role_permissions SET can_view = false, can_edit = false, can_approve = false, updated_at = now()
 WHERE module_key = 'employees' AND sub_module_key = 'document_review' AND role_key <> 'super_admin' AND (can_view OR can_edit OR can_approve);

CREATE OR REPLACE FUNCTION public.current_user_can_review_documents()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.current_user_is_super_admin() OR coalesce(public.current_user_explicit_permission('employees','document_review','approve'), false);
$function$;

CREATE OR REPLACE FUNCTION public.document_reviewer_user_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Same order as current_user_effective_permissions: the closest level with any Employees row decides.
  WITH lvl AS (
    SELECT c.id cid, o.sub_module_key, o.can_approve, CASE o.scope_type WHEN 'employee' THEN 1
             WHEN 'designation' THEN CASE WHEN o.department_id IS NULL THEN 3 ELSE 2 END ELSE 4 END lv
    FROM public.candidates c JOIN public.access_overrides o ON o.module_key = 'employees' AND (
         (o.scope_type = 'employee' AND o.scope_id = c.id)
      OR (o.scope_type = 'designation' AND o.scope_id = c.designation_id AND (o.department_id IS NULL OR o.department_id = c.department_id))
      OR (o.scope_type = 'department' AND o.scope_id = c.department_id))
    WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)),
  best AS (SELECT cid, min(lv) lv FROM lvl GROUP BY cid)
  , reviewers AS (SELECT DISTINCT u.uid FROM public.candidates c
  LEFT JOIN best b ON b.cid = c.id
  CROSS JOIN LATERAL (SELECT public.get_user_id_by_candidate_id(c.id) uid) u
  WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true) AND coalesce(c.role_key, '') <> 'super_admin'
    AND (coalesce(CASE WHEN b.cid IS NOT NULL
      THEN (SELECT bool_or(l.can_approve) FROM lvl l WHERE l.cid = c.id AND l.lv = b.lv AND l.sub_module_key = 'document_review')
      ELSE (SELECT bool_or(p.can_approve) FROM public.role_permissions p WHERE p.role_key = c.role_key
              AND p.module_key = 'employees' AND p.sub_module_key = 'document_review') END, false))
    AND u.uid IS NOT NULL)
  SELECT uid FROM reviewers
  UNION
  -- Nobody in Recruitment can verify: the Super Admin is told, so nothing waits unseen.
  SELECT public.get_user_id_by_candidate_id(s.id) FROM public.candidates s
   WHERE NOT EXISTS (SELECT 1 FROM reviewers) AND s.role_key = 'super_admin' AND s.status IN ('active','approved')
     AND coalesce(s.is_enabled, true) AND public.get_user_id_by_candidate_id(s.id) IS NOT NULL;
$function$;

-- The pending lists (My pending, Approvals, Morning Brief) show the documents only to the people who are asked.
CREATE OR REPLACE FUNCTION public.current_user_is_asked_for_documents()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT auth.uid() IN (SELECT public.document_reviewer_user_ids()); $function$;
REVOKE ALL ON FUNCTION public.current_user_is_asked_for_documents() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_is_asked_for_documents() TO authenticated;
DO $do$
DECLARE d text := pg_get_functiondef('public.pending_overview()'::regprocedure);
        a text := 'FROM public.document_review_items() d) q'; b text := 'FROM public.document_review_items() d WHERE public.current_user_is_asked_for_documents()) q';
BEGIN
  IF position(b IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION 'pending_overview changed: documents part not found'; END IF;
  EXECUTE replace(d, a, b);
END $do$;

-- HR people at the head office have their duty closed automatically; the Recruitment team keeps that.
CREATE OR REPLACE FUNCTION public.hr_ho_checkout_eligible(_candidate uuid, _unit uuid, _date date)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
 SELECT _unit = '0889cfb4-7fd6-44b4-bbac-7d7026e33f0f'::uuid AND _date >= DATE '2026-11-18'
   AND EXISTS (SELECT 1 FROM public.candidates c LEFT JOIN public.departments d ON d.id = c.department_id WHERE c.id = _candidate
     AND (c.department_id = '6e453c4e-b1e2-48fa-bdab-f0c9a354c1af'::uuid OR lower(d.name) = 'recruitment'));
$function$;
