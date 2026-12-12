-- Proposal sent activity said 'To the client by by hand' (the 'by hand' choice already has 'by').
-- Backup: scratchpad bkp_crm_mark_proposal_sent.sql
CREATE OR REPLACE FUNCTION public.crm_mark_proposal_sent(_quote uuid, _sent_to text DEFAULT ''::text, _via text DEFAULT 'email'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q public.crm_quotes; l public.crm_leads; cur public.crm_stages; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO q FROM public.crm_quotes WHERE id = _quote FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  l := public.crm_assert_lead(q.lead_id);
  IF q.status NOT IN ('draft', 'sent') THEN RAISE EXCEPTION 'This version already has the client''s answer — make a new version to send again'; END IF;
  UPDATE public.crm_quotes SET status = 'sent', sent_at = now(), sent_to = coalesce(_sent_to, ''), sent_via = coalesce(_via, ''), updated_at = now() WHERE id = q.id;
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (q.lead_id, 'proposal', 'Proposal v' || q.version || ' sent', 'To ' || coalesce(nullif(_sent_to, ''), 'the client') || ' ' || CASE lower(coalesce(nullif(_via, ''), 'email')) WHEN 'whatsapp' THEN 'on WhatsApp' WHEN 'by hand' THEN 'by hand (in person)' ELSE 'by ' || coalesce(nullif(_via, ''), 'email') END,
    auth.uid(), me, coalesce((SELECT full_name FROM public.candidates WHERE id = me), ''));
  SELECT * INTO cur FROM public.crm_stages WHERE key = l.stage_key;
  UPDATE public.crm_leads SET last_activity_at = now(),
    stage_key = CASE WHEN cur.sort_order < 40 AND NOT cur.is_lost THEN 'quote_sent' ELSE stage_key END
  WHERE id = q.lead_id;
END $function$;

UPDATE public.crm_activities SET details = replace(details, ' by by hand', ' by hand (in person)') WHERE activity_type = 'proposal' AND details LIKE '% by by hand%';
UPDATE public.crm_activities SET details = replace(details, ' by whatsapp', ' on WhatsApp') WHERE activity_type = 'proposal' AND details LIKE '% by whatsapp';
