-- Interviewer response, reassignment and cancellation, with notifications sent by the database
-- (so a notice is never lost when the browser closes). Also:
--   * only the assigned interviewer (or Super Admin) records a round result — a recruiter
--     reassigns instead of deciding for someone else;
--   * a reschedule by the recruiter asks the interviewer to confirm again;
--   * the reschedule timeline text had its placeholders shifted ("Round  moved from 2 to …").
BEGIN;

ALTER TABLE public.rec_interviews
  ADD COLUMN IF NOT EXISTS response text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS response_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS responded_at timestamptz;
ALTER TABLE public.rec_interviews DROP CONSTRAINT IF EXISTS rec_interviews_response_check;
ALTER TABLE public.rec_interviews ADD CONSTRAINT rec_interviews_response_check
  CHECK (response IN ('pending', 'accepted', 'declined'));

-- Internal: one notification row (definer rights; never exposed to clients).
CREATE OR REPLACE FUNCTION public.rec_notify(_user uuid, _type text, _title text, _message text, _link text, _entity uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
  SELECT _user, auth.uid(), _type, _title, _message, coalesce(_link, ''), 'rec_interview', coalesce(_entity::text, '')
  WHERE _user IS NOT NULL AND _user IS DISTINCT FROM auth.uid();
$$;
REVOKE ALL ON FUNCTION public.rec_notify(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- Who hears about an interview's changes: the person who scheduled it, else every recruiter/onboarder.
CREATE OR REPLACE FUNCTION public.rec_interview_owner_user_ids(_interview_id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT created_by FROM public.rec_interviews WHERE id = _interview_id AND created_by IS NOT NULL
  UNION
  SELECT user_id FROM public.get_recruitment_onboarder_user_ids() AS g(user_id)
  WHERE NOT EXISTS (SELECT 1 FROM public.rec_interviews WHERE id = _interview_id AND created_by IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.rec_interview_owner_user_ids(uuid) FROM PUBLIC, anon, authenticated;

-- Interviewer accepts, or declines with a reason. The recruiter is told either way.
CREATE OR REPLACE FUNCTION public.rec_respond_interview(_interview_id uuid, _accept boolean, _note text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i public.rec_interviews; c public.rec_candidates; who text; u uuid;
BEGIN
  SELECT * INTO i FROM public.rec_interviews WHERE id = _interview_id FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Interview not found'; END IF;
  IF i.interviewer_id IS DISTINCT FROM public.current_user_candidate_id() THEN
    RAISE EXCEPTION 'Only the assigned interviewer can respond';
  END IF;
  IF i.status <> 'scheduled' THEN RAISE EXCEPTION 'This interview is no longer scheduled'; END IF;
  IF NOT _accept AND coalesce(trim(_note), '') = '' THEN RAISE EXCEPTION 'Say why you cannot take it'; END IF;
  UPDATE public.rec_interviews
     SET response = CASE WHEN _accept THEN 'accepted' ELSE 'declined' END,
         response_note = coalesce(trim(_note), ''), responded_at = now()
   WHERE id = i.id;
  SELECT * INTO c FROM public.rec_candidates WHERE id = i.candidate_id;
  SELECT full_name INTO who FROM public.candidates WHERE id = i.interviewer_id;
  INSERT INTO public.rec_events(candidate_id, event, details) VALUES (i.candidate_id,
    CASE WHEN _accept THEN 'interview_accepted' ELSE 'interview_declined' END,
    format('Round %s (%s): %s %s%s', i.round_no, i.round_name, coalesce(who, 'Interviewer'),
      CASE WHEN _accept THEN 'confirmed' ELSE 'cannot take it' END,
      CASE WHEN coalesce(trim(_note), '') <> '' THEN ' — ' || trim(_note) ELSE '' END));
  FOR u IN SELECT public.rec_interview_owner_user_ids(i.id) LOOP
    PERFORM public.rec_notify(u,
      CASE WHEN _accept THEN 'interview_accepted' ELSE 'interview_declined' END,
      CASE WHEN _accept THEN 'Interview confirmed' ELSE 'Interviewer declined — reassign needed' END,
      format('%s · %s — Round %s (%s) on %s IST%s', coalesce(who, 'Interviewer'), c.full_name, i.round_no, i.round_name,
        to_char(i.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
        CASE WHEN _accept THEN '' ELSE '. Reason: ' || trim(_note) END),
      '/admin/hr/recruitment/candidates/' || i.candidate_id, i.id);
  END LOOP;
  RETURN CASE WHEN _accept THEN 'accepted' ELSE 'declined' END;
END $$;

-- Recruiter hands a scheduled round to another interviewer. Both people are told.
CREATE OR REPLACE FUNCTION public.rec_reassign_interview(_interview_id uuid, _interviewer uuid, _reason text DEFAULT '')
RETURNS TABLE(new_interviewer_can_be_notified boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i public.rec_interviews; c public.rec_candidates; old_name text; new_name text; new_user uuid;
BEGIN
  IF NOT public.current_user_can_recruit() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO i FROM public.rec_interviews WHERE id = _interview_id FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Interview not found'; END IF;
  IF i.status <> 'scheduled' THEN RAISE EXCEPTION 'Only scheduled interviews can be reassigned'; END IF;
  IF _interviewer IS NULL OR _interviewer = i.interviewer_id THEN RAISE EXCEPTION 'Pick a different interviewer'; END IF;
  SELECT full_name INTO new_name FROM public.candidates
   WHERE id = _interviewer AND status IN ('active', 'approved') AND coalesce(is_enabled, true);
  IF new_name IS NULL THEN RAISE EXCEPTION 'The new interviewer must be an active employee'; END IF;
  SELECT full_name INTO old_name FROM public.candidates WHERE id = i.interviewer_id;
  SELECT * INTO c FROM public.rec_candidates WHERE id = i.candidate_id;
  UPDATE public.rec_interviews
     SET interviewer_id = _interviewer, response = 'pending', response_note = '', responded_at = NULL
   WHERE id = i.id;
  INSERT INTO public.rec_events(candidate_id, event, details) VALUES (i.candidate_id, 'interview_reassigned',
    format('Round %s (%s): %s → %s%s', i.round_no, i.round_name, coalesce(old_name, 'Interviewer'), new_name,
      CASE WHEN coalesce(trim(_reason), '') <> '' THEN '. Reason: ' || trim(_reason) ELSE '' END));
  new_user := public.get_user_id_by_candidate_id(_interviewer);
  PERFORM public.rec_notify(new_user, 'interview_assigned', 'Interview assigned',
    format('%s — Round %s (%s) on %s IST. Please confirm.', c.full_name, i.round_no, i.round_name,
      to_char(i.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM')),
    '/admin/hr/recruitment/interviews', i.id);
  PERFORM public.rec_notify(public.get_user_id_by_candidate_id(i.interviewer_id), 'interview_unassigned',
    'Interview handed to someone else',
    format('%s — Round %s is now with %s. No action needed from you.', c.full_name, i.round_no, new_name),
    '/admin/hr/recruitment/interviews', i.id);
  RETURN QUERY SELECT new_user IS NOT NULL;
END $$;

-- Recruiter cancels a scheduled round; the interviewer is told.
CREATE OR REPLACE FUNCTION public.rec_cancel_interview(_interview_id uuid, _reason text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i public.rec_interviews; c public.rec_candidates;
BEGIN
  IF NOT public.current_user_can_recruit() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO i FROM public.rec_interviews WHERE id = _interview_id FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Interview not found'; END IF;
  IF i.status <> 'scheduled' THEN RAISE EXCEPTION 'Only scheduled interviews can be cancelled'; END IF;
  SELECT * INTO c FROM public.rec_candidates WHERE id = i.candidate_id;
  UPDATE public.rec_interviews SET status = 'cancelled' WHERE id = i.id;
  INSERT INTO public.rec_events(candidate_id, event, details) VALUES (i.candidate_id, 'interview_cancelled',
    format('Round %s (%s)%s', i.round_no, i.round_name,
      CASE WHEN coalesce(trim(_reason), '') <> '' THEN ': ' || trim(_reason) ELSE '' END));
  PERFORM public.rec_notify(public.get_user_id_by_candidate_id(i.interviewer_id), 'interview_cancelled',
    'Interview cancelled',
    format('%s — Round %s on %s IST was cancelled%s', c.full_name, i.round_no,
      to_char(i.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      CASE WHEN coalesce(trim(_reason), '') <> '' THEN ': ' || trim(_reason) ELSE '.' END),
    '/admin/hr/recruitment/interviews', i.id);
END $$;

-- Reschedule: fixed timeline text; a recruiter's change asks the interviewer to confirm again.
CREATE OR REPLACE FUNCTION public.rec_reschedule_interview(_interview_id uuid, _new_at timestamptz, _reason text, _availability text DEFAULT '')
RETURNS TABLE(candidate_id uuid, interviewer_user_id uuid, creator_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.rec_interviews; by_interviewer boolean;
BEGIN
  SELECT * INTO r FROM public.rec_interviews WHERE id = _interview_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Interview not found'; END IF;
  IF r.status <> 'scheduled' THEN RAISE EXCEPTION 'Only scheduled interviews can be rescheduled'; END IF;
  by_interviewer := r.interviewer_id = public.current_user_candidate_id();
  IF NOT (public.current_user_can_recruit() OR by_interviewer) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF coalesce(trim(_reason), '') = '' THEN RAISE EXCEPTION 'Reason is required'; END IF;
  UPDATE public.rec_interviews
     SET scheduled_at = _new_at,
         response = CASE WHEN by_interviewer THEN 'accepted' ELSE 'pending' END,
         responded_at = CASE WHEN by_interviewer THEN now() ELSE NULL END,
         response_note = CASE WHEN by_interviewer THEN '' ELSE response_note END
   WHERE id = _interview_id;
  INSERT INTO public.rec_events(candidate_id, event, details) VALUES (r.candidate_id, 'interview_rescheduled',
    format('Round %s moved from %s to %s IST. Reason: %s%s', r.round_no,
      to_char(r.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      to_char(_new_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'), trim(_reason),
      CASE WHEN coalesce(trim(_availability), '') <> '' THEN '. Availability: ' || trim(_availability) ELSE '' END));
  RETURN QUERY SELECT r.candidate_id, public.get_user_id_by_candidate_id(r.interviewer_id), r.created_by;
END $$;

-- Only the assigned interviewer (or Super Admin) records a result.
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.rec_submit_interview_result(uuid,text,text,integer)'::regprocedure) INTO def;
  def := regexp_replace(def,
    'or\s+public\.current_user_can_recruit\(\)\s*\)\s*then\s+raise\s+exception\s+''Not allowed''',
    'or public.current_user_is_super_admin()) then raise exception ''Only the assigned interviewer can record this result — reassign the round instead''', 'i');
  IF position('current_user_is_super_admin' in def) = 0 THEN RAISE EXCEPTION 'rec_submit_interview_result guard not found; not changed'; END IF;
  EXECUTE def;
END $$;

REVOKE ALL ON FUNCTION public.rec_respond_interview(uuid, boolean, text), public.rec_reassign_interview(uuid, uuid, text),
  public.rec_cancel_interview(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rec_respond_interview(uuid, boolean, text), public.rec_reassign_interview(uuid, uuid, text),
  public.rec_cancel_interview(uuid, text), public.rec_reschedule_interview(uuid, timestamptz, text, text) TO authenticated;

COMMIT;
