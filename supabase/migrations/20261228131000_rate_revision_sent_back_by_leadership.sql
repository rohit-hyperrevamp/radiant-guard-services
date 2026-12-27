-- When leadership sent revised rates back (or the request was withdrawn), the rep's pending list, the revision card
-- and the next approval all said the CLIENT had asked for the change. The note now says who sent it back.
CREATE OR REPLACE FUNCTION public.crm_rate_revision_refused(_req approval_requests, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rr public.crm_rate_revisions;
BEGIN
  SELECT * INTO rr FROM public.crm_rate_revisions WHERE id = _req.entity_id FOR UPDATE;
  IF rr.id IS NULL THEN RETURN; END IF;
  IF _req.workflow_key = 'contract_rate_revision_access' THEN
    UPDATE public.crm_rate_revisions SET status = 'refused' WHERE id = rr.id AND status = 'asked';
    PERFORM public._crm_rr_log(rr.id, 'Leadership did not allow the revision', _note);
  ELSE
    -- Sent back: the rep can change the drafts and go to the client again.
    UPDATE public.crm_rate_revisions SET status = 'changes',
      client_note = CASE WHEN _req.status = 'cancelled' THEN 'Request withdrawn' ELSE 'Leadership sent it back: ' || coalesce(_note, '') END
     WHERE id = rr.id AND status = 'submitted';
    PERFORM public._crm_rr_log(rr.id, CASE WHEN _req.status = 'cancelled' THEN 'Request withdrawn' ELSE 'Leadership sent the revised rates back' END, _note);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_rate_revision_refused(approval_requests, text) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE src text; was text; now_ text;
BEGIN
  src := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  was := $x$WHEN 'changes' THEN 'Client asked for changes — revise and send again'$x$;
  now_ := $x$WHEN 'changes' THEN CASE WHEN r.client_note LIKE 'Leadership sent it back%' THEN 'Leadership sent it back — correct the rates and send again'
                                         WHEN r.client_note = 'Request withdrawn' THEN 'Request withdrawn — change the rates and send again'
                                         ELSE 'Client asked for changes — revise and send again' END$x$;
  IF position('Leadership sent it back — correct the rates' IN src) = 0 THEN
    IF position(was IN src) = 0 THEN RAISE EXCEPTION 'my_pending_items: rate revision text not found'; END IF;
    EXECUTE replace(src, was, now_);
  END IF;

  src := pg_get_functiondef('public.crm_rate_revision_submit(uuid,jsonb,jsonb)'::regprocedure);
  was := $x$CASE WHEN rr.status = 'changes' THEN 'Changes made as the client asked: ' || rr.client_note$x$;
  now_ := $x$CASE WHEN rr.status = 'changes' AND rr.client_note ~ '^(Leadership sent it back|Request withdrawn)' THEN 'Sent again. ' || rr.client_note WHEN rr.status = 'changes' THEN 'Changes made as the client asked: ' || rr.client_note$x$;
  IF position('Sent again. ' IN src) = 0 THEN
    IF position(was IN src) = 0 THEN RAISE EXCEPTION 'crm_rate_revision_submit: client answer text not found'; END IF;
    src := replace(src, was, now_);
    EXECUTE replace(src, $x$CASE WHEN rr.status = 'changes' THEN 'Changed as the client asked — sent to leadership for approval'$x$,
      $x$CASE WHEN rr.status = 'changes' AND rr.client_note !~ '^(Leadership sent it back|Request withdrawn)' THEN 'Changed as the client asked — sent to leadership for approval'$x$);
  END IF;

  src := pg_get_functiondef('public.rate_revision_board()'::regprocedure);
  IF position('sent_back' IN src) = 0 THEN
    IF position($x$'reason', r.reason, 'updated_at'$x$ IN src) = 0 THEN RAISE EXCEPTION 'rate_revision_board: text not found'; END IF;
    EXECUTE replace(src, $x$'reason', r.reason, 'updated_at'$x$, $x$'reason', r.reason, 'sent_back', r.status = 'changes' AND r.client_note LIKE 'Leadership sent it back%', 'updated_at'$x$);
  END IF;
END $do$;
