-- Rate revisions send their own "allowed" / "approved" notice (with the next step and link) from
-- crm_rate_revision_apply; the generic "Approved: …" notice to the requester was a duplicate (22-Dec live test).
CREATE OR REPLACE FUNCTION public.approval_notify(_candidate uuid, _req approval_requests, _title text, _msg text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := public.get_user_id_by_candidate(_candidate);
BEGIN
  IF _uid IS NULL OR _uid IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  IF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval')
     AND _title LIKE 'Approved:%' THEN
    RETURN;
  END IF;
  INSERT INTO public.notifications(id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
  VALUES (gen_random_uuid(), _uid, auth.uid(), 'approval:' || _req.workflow_key, _title, coalesce(_msg,''),
          public.approval_link(_req), 'approval_request', _req.id::text);
END $function$;
