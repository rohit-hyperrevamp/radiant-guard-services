-- Morning brief (owner 25-Dec): one page for the owner and leadership — what is late, which money is
-- stuck, who must act, what may go wrong soon.
-- 1. Access Control switch dashboard::w_morning_brief: on for Leadership and Super Admin, off elsewhere
--    (the app also treats "no row" as off for this one). Money on the page still needs dashboard::w_commercial.
-- 2. pending_item_people(): who can decide each waiting item. The items come from pending_overview(), so
--    there is one list of what is pending; this only names the people. Read only.

INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'dashboard', 'w_morning_brief', r.key IN ('leadership', 'super_admin'), false, false, false
FROM public.roles r
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;

-- A leader with their own dashboard rows no longer reads the role's rows, so they need the switch there too.
INSERT INTO public.access_overrides (scope_type, scope_id, module_key, sub_module_key, can_view)
SELECT DISTINCT 'employee', c.id, 'dashboard', 'w_morning_brief', true
FROM public.candidates c
JOIN public.access_overrides o ON o.scope_type = 'employee' AND o.scope_id = c.id AND o.module_key = 'dashboard'
WHERE c.role_key = 'leadership' AND c.status = 'active' AND coalesce(c.is_enabled, true)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.pending_item_people(_kinds text[], _ids uuid[])
RETURNS TABLE(kind text, id uuid, person_id uuid, full_name text, designation text)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Same reach as the company-wide pending list, and only for people given the Morning brief.
  IF NOT coalesce(public.current_user_sees_all_approvals(), false) THEN RETURN; END IF;
  IF NOT (public.current_user_is_super_admin()
          OR coalesce(public.current_user_explicit_permission('dashboard', 'w_morning_brief', 'view'), false)) THEN RETURN; END IF;

  RETURN QUERY
  WITH items AS (
    SELECT DISTINCT x.k, x.i FROM unnest(_kinds, _ids) AS x(k, i) WHERE x.i IS NOT NULL LIMIT 1000),
  req AS (
    SELECT r.id AS rid, r.workflow_key AS wf, r.current_step AS st, r.requested_by AS asker
    FROM items i JOIN public.approval_requests r ON r.id = i.i
    WHERE i.k = 'approval' AND r.status = 'pending'),
  reh AS (
    SELECT rr.id AS rid, rr.current_step_order AS st
    FROM items i JOIN public.rehire_requests rr ON rr.id = i.i
    WHERE i.k = 'rehire' AND rr.status = 'pending'),
  -- Approvers are worked out once per step, not once per request.
  steps AS MATERIALIZED (
    SELECT s.wf, s.st, p.pid
    FROM (SELECT wf, st FROM req UNION SELECT 'rehire', st FROM reh) s
    CROSS JOIN LATERAL public.workflow_step_approver_ids(s.wf, s.st) AS p(pid)),
  who AS (
    SELECT 'approval'::text AS k, req.rid, steps.pid, req.asker
    FROM req JOIN steps ON steps.wf = req.wf AND steps.st = req.st
    UNION ALL
    SELECT 'rehire', reh.rid, steps.pid, NULL::uuid
    FROM reh JOIN steps ON steps.wf = 'rehire' AND steps.st = reh.st
    UNION ALL
    SELECT 'interview', iv.id, iv.interviewer_id, NULL::uuid
    FROM items i JOIN public.rec_interviews iv ON iv.id = i.i
    WHERE i.k = 'interview' AND iv.status = 'scheduled')
  SELECT who.k, who.rid, c.id, c.full_name, d.name
  FROM who
  JOIN public.candidates c ON c.id = who.pid
  LEFT JOIN public.designations d ON d.id = c.designation_id
  -- Nobody but the Super Admin decides their own request.
  WHERE who.asker IS DISTINCT FROM c.id OR c.role_key = 'super_admin';
END $function$;

REVOKE ALL ON FUNCTION public.pending_item_people(text[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_item_people(text[], uuid[]) TO authenticated;
