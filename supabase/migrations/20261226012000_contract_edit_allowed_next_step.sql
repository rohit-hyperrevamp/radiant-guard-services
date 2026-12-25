-- "Contract edit allowed" used to open the Approvals page, where nothing can be done. The requester's notice now opens
-- the contract itself, and My pending keeps "Edit now, allowed until <date>" until the contract is edited or the 7 days end.
CREATE OR REPLACE FUNCTION public._my_pending_contract_edits()
RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamptz, since timestamptz, link text, severity text, ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT 'contract_edit'::text, 'contract_edit:' || g.contract_id,
    'Edit allowed · ' || coalesce(u.name, 'client') || coalesce(' · ' || c.contract_code, ''),
    'Edit now, allowed until ' || to_char(g.until AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY'),
    1, g.until, g.decided_at, '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id,
    CASE WHEN g.until < now() + interval '2 days' THEN 'high' ELSE 'normal' END, NULL::text
  FROM (SELECT a.entity_id AS contract_id, max(a.decided_at) AS decided_at, max(a.decided_at) + interval '7 days' AS until
          FROM public.approval_requests a
         WHERE a.workflow_key = 'contract_edit_access' AND a.status = 'approved'
           AND a.requested_by = public.current_user_candidate_id() AND a.decided_at > now() - interval '7 days'
         GROUP BY a.entity_id) g
  JOIN public.client_contracts c ON c.id = g.contract_id
  JOIN public.units u ON u.id = c.unit_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.system_logs l
     WHERE l.user_id = auth.uid() AND l.source = 'database' AND l.created_at > g.decided_at
       AND ((l.entity_type = 'client_contracts' AND l.entity_id = g.contract_id::text)
         OR (l.entity_type = 'contract_resources'
             AND l.entity_id IN (SELECT r.id::text FROM public.contract_resources r WHERE r.contract_id = g.contract_id))));
$$;
REVOKE ALL ON FUNCTION public._my_pending_contract_edits() FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  IF position('_my_pending_contract_edits' IN d) = 0 THEN
    n := replace(d, '  -- 7 ── optional extensions', E'  RETURN QUERY SELECT * FROM public._my_pending_contract_edits();\n\n  -- 7 ── optional extensions');
    IF n = d THEN RAISE EXCEPTION 'my_pending_items not patched'; END IF;
    EXECUTE n;
  END IF;

  d := pg_get_functiondef('public.approval_notify(uuid,public.approval_requests,text,text)'::regprocedure);
  IF position('contract_edit_access' IN d) = 0 THEN
    n := regexp_replace(d, 'INSERT INTO public\.notifications', $a$IF _req.workflow_key = 'contract_edit_access' AND _req.status = 'approved' AND _title LIKE 'Approved:%' THEN
    INSERT INTO public.notifications (id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT gen_random_uuid(), _uid, auth.uid(), 'approval:' || _req.workflow_key, 'You can edit it now · ' || _req.title,
           'Edit now, allowed until ' || to_char((coalesce(_req.decided_at, now()) + interval '7 days') AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '.',
           '/admin/sales/clients/' || c.unit_id || '?contract=' || c.id, 'approval_request', _req.id::text
      FROM public.client_contracts c WHERE c.id = _req.entity_id;
    IF FOUND THEN RETURN; END IF;
  END IF;
  INSERT INTO public.notifications$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_notify not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;
