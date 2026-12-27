-- 1. "Approval needed" / "Nobody can approve" notices stay unread in the bell, My pending and on the phone
--    after the request was decided (or moved to the next step) by someone else. They are now marked read
--    in the same moment. The result notices ("Approved: …", "Rejected: …") are untouched.
CREATE INDEX IF NOT EXISTS notifications_open_approval_idx ON public.notifications (entity_id)
  WHERE read_at IS NULL AND type LIKE 'approval:%';

CREATE OR REPLACE FUNCTION public.approval_clear_waiting_notices()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  -- Notices of the new step are written in this same transaction (created_at = now()) and stay unread.
  UPDATE public.notifications n SET read_at = now()
   WHERE n.entity_id = NEW.id::text AND n.read_at IS NULL AND n.type LIKE 'approval:%'
     AND (n.title LIKE 'Approval needed:%' OR n.title LIKE 'Nobody can approve:%' OR n.title LIKE 'Reminder: approval waiting%')
     AND n.created_at < now();
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.approval_clear_waiting_notices() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_clear_waiting_notices ON public.approval_requests;
CREATE TRIGGER zz_clear_waiting_notices AFTER UPDATE ON public.approval_requests FOR EACH ROW
  WHEN (OLD.status = 'pending' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.current_step IS DISTINCT FROM OLD.current_step))
  EXECUTE FUNCTION public.approval_clear_waiting_notices();

-- Requests already decided.
UPDATE public.notifications n SET read_at = now()
  FROM public.approval_requests r
 WHERE r.id::text = n.entity_id AND r.status <> 'pending' AND n.read_at IS NULL AND n.type LIKE 'approval:%'
   AND (n.title LIKE 'Approval needed:%' OR n.title LIKE 'Nobody can approve:%' OR n.title LIKE 'Reminder: approval waiting%');

-- 2. Who may approve joiners: the same people as before, without evaluating Access Control for every
--    sign-in in the company. Only a person with an Employees approve row at their own level can qualify.
CREATE OR REPLACE FUNCTION public.get_onboarding_approver_user_ids()
 RETURNS TABLE(user_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  saved text := current_setting('request.jwt.claims', true);
  r record;
  ok boolean;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _onb_approvers(id uuid PRIMARY KEY) ON COMMIT DROP;
  DELETE FROM _onb_approvers WHERE true;
  INSERT INTO _onb_approvers
  SELECT DISTINCT u.id FROM auth.users u
  JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE c.status = 'active'
    AND (c.role_key IN ('hr', 'leadership', 'admin', 'super_admin')
         OR c.role_key IN (SELECT role_key FROM public.role_permissions WHERE module_key = 'employees' AND can_approve))
  ON CONFLICT DO NOTHING;
  -- Everyone else Access Control lets approve onboarding (evaluated as that person).
  FOR r IN
    SELECT DISTINCT ON (u.id) u.id, u.email FROM auth.users u
    JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
    WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
      AND u.id NOT IN (SELECT id FROM _onb_approvers)
      AND (c.role_key IN (SELECT rp.role_key FROM public.role_permissions rp WHERE rp.module_key = 'employees' AND rp.can_approve)
           OR EXISTS (SELECT 1 FROM public.access_overrides o
                       WHERE o.module_key = 'employees' AND o.can_approve
                         AND (o.scope_id IN (c.id, c.designation_id, c.department_id)
                              OR o.scope_id IN (SELECT cu.designation_id FROM public.candidate_units cu WHERE cu.candidate_id = c.id))))
  LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated', 'email', r.email)::text, true);
    BEGIN ok := public.current_user_can_approve_onboarding(); EXCEPTION WHEN others THEN ok := false; END;
    IF ok THEN INSERT INTO _onb_approvers VALUES (r.id) ON CONFLICT DO NOTHING; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(saved, ''), true);
  RETURN QUERY SELECT id FROM _onb_approvers;
END $function$;

-- 3. "Remind" on a rehire had no waiting time (approvals and interviews: once in 30 minutes). Same limit now.
CREATE INDEX IF NOT EXISTS notifications_rehire_entity_idx ON public.notifications (entity_id, created_at) WHERE type = 'rehire_request_pending';
CREATE OR REPLACE FUNCTION public.pending_nudge(_kind text, _id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.approval_requests; i public.rec_interviews; rr record; n int := 0; me uuid := public.current_user_candidate_id();
        c uuid; last timestamptz; nm text;
BEGIN
  IF _kind = 'approval' THEN
    SELECT * INTO r FROM public.approval_requests WHERE id = _id AND status = 'pending';
    IF r.id IS NULL THEN RAISE EXCEPTION 'Nothing pending'; END IF;
    IF NOT (r.requested_by = me OR public.current_user_sees_all_approvals()
            OR (public.current_user_sees_hiring() AND r.workflow_key IN ('recruitment_onboarding','employee_onboarding'))) THEN
      RAISE EXCEPTION 'Not allowed'; END IF;
    SELECT max(created_at) INTO last FROM public.approval_request_events WHERE request_id = r.id AND action = 'nudged';
    IF last > now() - interval '30 minutes' THEN RAISE EXCEPTION 'Already reminded at % — try again in a while', to_char(last AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'); END IF;
    SELECT full_name INTO nm FROM public.candidates WHERE id = me;
    FOR c IN SELECT public.workflow_step_approver_ids(r.workflow_key, r.current_step) LOOP
      PERFORM public.approval_notify(c, r, 'Reminder: approval waiting · ' || r.title, coalesce(nm, 'A colleague') || ' is waiting for your decision.');
      n := n + 1;
    END LOOP;
    INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (r.id, me, r.current_step, 'nudged', '');
  ELSIF _kind = 'interview' THEN
    SELECT * INTO i FROM public.rec_interviews WHERE id = _id AND status = 'scheduled';
    IF i.id IS NULL THEN RAISE EXCEPTION 'Nothing pending'; END IF;
    IF NOT (public.current_user_can_recruit() OR public.current_user_sees_all_approvals()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    IF i.last_nudged_at > now() - interval '30 minutes' THEN RAISE EXCEPTION 'Already reminded — try again in a while'; END IF;
    SELECT full_name INTO nm FROM public.rec_candidates WHERE id = i.candidate_id;
    PERFORM public.rec_notify(public.get_user_id_by_candidate_id(i.interviewer_id), 'interview_assigned',
      CASE WHEN i.scheduled_at < now() THEN 'Reminder: interview feedback due' ELSE 'Reminder: please confirm the interview' END,
      nm || ' — Round ' || i.round_no || ' (' || i.round_name || ') on ' || to_char(i.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM') || ' IST',
      '/admin/hr/recruitment/interviews', i.id);
    UPDATE public.rec_interviews SET last_nudged_at = now() WHERE id = i.id;
    n := 1;
  ELSIF _kind = 'rehire' THEN
    SELECT * INTO rr FROM public.rehire_requests WHERE id = _id AND status = 'pending';
    IF rr.id IS NULL THEN RAISE EXCEPTION 'Nothing pending'; END IF;
    IF NOT (rr.requested_by = auth.uid() OR public.current_user_sees_all_approvals() OR public.current_user_sees_hiring()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    SELECT max(created_at) INTO last FROM public.notifications
     WHERE entity_id = rr.id::text AND type = 'rehire_request_pending' AND title LIKE 'Reminder: rehire waiting%' AND created_at > now() - interval '30 minutes';
    IF last IS NOT NULL THEN RAISE EXCEPTION 'Already reminded at % — try again in a while', to_char(last AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'); END IF;
    FOR c IN SELECT public.workflow_step_approver_ids(coalesce(rr.workflow_key, 'rehire'), rr.current_step_order) LOOP
      PERFORM public.rec_notify(public.get_user_id_by_candidate_id(c), 'rehire_request_pending', 'Reminder: rehire waiting · ' || rr.full_name,
        'A rehire request is waiting for your approval.', '/admin/hr/joiners?rehire=' || rr.id, rr.id);
      n := n + 1;
    END LOOP;
  ELSE RAISE EXCEPTION 'Unknown item';
  END IF;
  RETURN n;
END $function$;

-- 4. The same clearing for rehire requests (runs before the notice to the next approver is written).
CREATE OR REPLACE FUNCTION public.rehire_clear_waiting_notices()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE public.notifications n SET read_at = now()
   WHERE n.entity_id = NEW.id::text AND n.type = 'rehire_request_pending' AND n.read_at IS NULL AND n.created_at < now();
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.rehire_clear_waiting_notices() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a2_clear_waiting_notices ON public.rehire_requests;
CREATE TRIGGER a2_clear_waiting_notices AFTER UPDATE ON public.rehire_requests FOR EACH ROW
  WHEN (OLD.status = 'pending' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.current_step_order IS DISTINCT FROM OLD.current_step_order))
  EXECUTE FUNCTION public.rehire_clear_waiting_notices();
