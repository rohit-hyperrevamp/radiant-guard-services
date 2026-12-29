-- Recruitment in two sides (owner, 30-Dec): staff hiring (non-billable) and field hiring (billable).
-- Two Access Control switches decide who works on which side: recruitment::staff_hiring and recruitment::field_hiring.
-- One switched on = that side only; none on = both sides, so nothing changes for anyone until a switch is turned on.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.candidate_hiring_sides(_candidate uuid)
 RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  -- Same order as current_user_effective_permissions: the nearest scope that has Recruitment rows decides for the whole module.
  WITH me AS (SELECT c.id, c.role_key, c.department_id, c.designation_id FROM public.candidates c WHERE c.id = _candidate),
  lvl AS (
    SELECT o.sub_module_key, o.can_edit, CASE
      WHEN o.scope_type = 'employee' AND o.scope_id = me.id THEN 1
      WHEN o.scope_type = 'designation' AND o.scope_id = me.designation_id AND o.department_id = me.department_id THEN 2
      WHEN o.scope_type = 'designation' AND o.scope_id = me.designation_id AND o.department_id IS NULL THEN 3
      WHEN o.scope_type = 'department' AND o.scope_id = me.department_id THEN 4 END AS lv
    FROM public.access_overrides o, me WHERE o.module_key = 'recruitment'),
  best AS (SELECT min(lv) AS lv FROM lvl WHERE lv IS NOT NULL),
  sides AS (
    SELECT l.sub_module_key AS sub FROM lvl l, best b WHERE l.lv = b.lv AND l.can_edit AND l.sub_module_key IN ('staff_hiring', 'field_hiring')
    UNION ALL
    SELECT p.sub_module_key FROM public.role_permissions p, me, best b
     WHERE b.lv IS NULL AND p.role_key = me.role_key AND p.module_key = 'recruitment' AND p.can_edit AND p.sub_module_key IN ('staff_hiring', 'field_hiring'))
  SELECT coalesce(array_agg(CASE sub WHEN 'field_hiring' THEN 'billable' ELSE 'non_billable' END), '{}') FROM sides;
$function$;

CREATE OR REPLACE FUNCTION public.candidate_hires(_candidate uuid, _side text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _side IS NULL OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.role_key IN ('super_admin', 'admin'))
    OR (SELECT cardinality(x.s) = 0 OR _side = ANY (x.s) FROM (SELECT public.candidate_hiring_sides(_candidate) AS s) x);
$function$;

-- True when this person is the one asked about a side: assigned to it, or nobody is assigned and they recruit.
CREATE OR REPLACE FUNCTION public.candidate_is_asked_for_hiring(_candidate uuid, _side text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _side = ANY (public.candidate_hiring_sides(_candidate)) OR NOT EXISTS (
    SELECT 1 FROM public.candidates c
     WHERE coalesce(c.is_enabled, true) AND c.status IN ('active', 'approved')
       AND (c.id IN (SELECT o.scope_id FROM public.access_overrides o WHERE o.scope_type = 'employee' AND o.module_key = 'recruitment'
                       AND o.can_edit AND o.sub_module_key IN ('staff_hiring', 'field_hiring'))
         OR c.department_id IN (SELECT o.scope_id FROM public.access_overrides o WHERE o.scope_type = 'department' AND o.module_key = 'recruitment'
                       AND o.can_edit AND o.sub_module_key IN ('staff_hiring', 'field_hiring'))
         OR c.designation_id IN (SELECT o.scope_id FROM public.access_overrides o WHERE o.scope_type = 'designation' AND o.module_key = 'recruitment'
                       AND o.can_edit AND o.sub_module_key IN ('staff_hiring', 'field_hiring'))
         OR c.role_key IN (SELECT p.role_key FROM public.role_permissions p WHERE p.module_key = 'recruitment'
                       AND p.can_edit AND p.sub_module_key IN ('staff_hiring', 'field_hiring')))
       AND _side = ANY (public.candidate_hiring_sides(c.id)));
$function$;

CREATE OR REPLACE FUNCTION public.current_user_hires(_side text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _side IS NULL OR public.is_admin_user() OR public.candidate_hires(public.current_user_candidate_id(), _side);
$function$;

CREATE OR REPLACE FUNCTION public.hiring_side_of(_candidate uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN c.non_billable THEN 'non_billable' ELSE 'billable' END FROM public.candidates c WHERE c.id = _candidate;
$function$;

-- Which side of hiring a waiting request belongs to; NULL for everything that is not hiring.
CREATE OR REPLACE FUNCTION public.hiring_side(_workflow text, _entity uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE _workflow
    WHEN 'employee_onboarding' THEN public.hiring_side_of(_entity)
    WHEN 'rehire' THEN (SELECT public.hiring_side_of(r.previous_candidate_id) FROM public.rehire_requests r WHERE r.id = _entity)
    WHEN 'recruitment_onboarding' THEN (SELECT o.billing_class FROM public.rec_onboarding_requests q
      JOIN public.rec_candidates c ON c.id = q.candidate_id JOIN public.rec_openings o ON o.id = c.opening_id WHERE q.id = _entity)
  END;
$function$;

CREATE OR REPLACE FUNCTION public.workflow_step_matches(_step_id uuid, _candidate uuid, _side text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.workflow_step_matches(_step_id, _candidate) AND public.candidate_hires(_candidate, _side);
$function$;

CREATE OR REPLACE FUNCTION public.workflow_step_approver_ids(_workflow_key text, _step_order integer, _side text)
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT x.id FROM public.workflow_step_approver_ids(_workflow_key, _step_order) x(id) WHERE public.candidate_hires(x.id, _side);
$function$;

-- Logins of the recruitment team for one side of hiring (notices).
CREATE OR REPLACE FUNCTION public.hiring_team_user_ids(_side text)
 RETURNS TABLE(user_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT a.user_id FROM public.user_ids_with_module_access('recruitment', 'edit') a
  JOIN auth.users u ON u.id = a.user_id
  WHERE coalesce((SELECT public.candidate_is_asked_for_hiring(c.id, _side) FROM public.candidates c
    WHERE u.email = 'phone-' || c.mobile || '@radiantguard.local' AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
    ORDER BY c.created_at DESC LIMIT 1), false);
$function$;

CREATE OR REPLACE FUNCTION public.rec_opening_side(_opening uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT o.billing_class FROM public.rec_openings o WHERE o.id = _opening; $function$;

CREATE OR REPLACE FUNCTION public.rec_applicant_side(_applicant uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT o.billing_class FROM public.rec_candidates c JOIN public.rec_openings o ON o.id = c.opening_id WHERE c.id = _applicant; $function$;

REVOKE ALL ON FUNCTION public.candidate_hiring_sides(uuid), public.candidate_is_asked_for_hiring(uuid, text), public.candidate_hires(uuid, text), public.hiring_side_of(uuid), public.hiring_side(text, uuid),
  public.workflow_step_matches(uuid, uuid, text), public.workflow_step_approver_ids(text, integer, text),
  public.hiring_team_user_ids(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rec_opening_side(uuid), public.rec_applicant_side(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rec_opening_side(uuid), public.rec_applicant_side(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_hires(text) TO authenticated;

-- Openings, applicants, interviews and offers: each side sees its own. Applicants without an opening show to both.
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_openings;
CREATE POLICY hiring_side_gate ON public.rec_openings AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(billing_class))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(billing_class));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_opening_rounds;
CREATE POLICY hiring_side_gate ON public.rec_opening_rounds AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_opening_side(opening_id)))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_opening_side(opening_id)));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_candidates;
CREATE POLICY hiring_side_gate ON public.rec_candidates AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_opening_side(opening_id)))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_opening_side(opening_id)));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_interviews;
CREATE POLICY hiring_side_gate ON public.rec_interviews AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)) OR interviewer_id = (SELECT public.current_user_candidate_id()))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)) OR interviewer_id = (SELECT public.current_user_candidate_id()));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_events;
CREATE POLICY hiring_side_gate ON public.rec_events AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_candidate_documents;
CREATE POLICY hiring_side_gate ON public.rec_candidate_documents AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_onboarding_requests;
CREATE POLICY hiring_side_gate ON public.rec_onboarding_requests AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)))
  WITH CHECK ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR public.current_user_hires(public.rec_applicant_side(candidate_id)));
DROP POLICY IF EXISTS hiring_side_gate ON public.rec_hire_requests;
CREATE POLICY hiring_side_gate ON public.rec_hire_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hires('billable') AND public.current_user_hires('non_billable')) OR requested_by = (SELECT public.current_user_candidate_id()) OR public.current_user_hires('non_billable'));

-- Who decides, who is told and what each person sees as waiting.
CREATE OR REPLACE FUNCTION public._tell_step_without_approver(_workflow text, _step integer, _title text, _requester uuid, _link text, _entity_type text, _entity uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _name text; _side text; c record;
BEGIN
  IF _entity_type = 'approval_request' THEN SELECT public.hiring_side(r.workflow_key, r.entity_id) INTO _side FROM public.approval_requests r WHERE r.id = _entity;
  ELSE _side := public.hiring_side(_workflow, _entity); END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_step_approver_ids(_workflow, _step, _side) x(id)
              WHERE x.id IS DISTINCT FROM _requester
                 OR EXISTS (SELECT 1 FROM public.candidates s WHERE s.id = x.id AND s.role_key = 'super_admin')) THEN RETURN; END IF;
  SELECT st.name INTO _name FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = _workflow AND st.step_order = _step AND st.is_active LIMIT 1;
  FOR c IN SELECT id FROM public.candidates WHERE role_key = 'super_admin' AND status IN ('active', 'approved') AND coalesce(is_enabled, true) LOOP
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(c.id), 'approval:no_approver', 'Nobody can approve: ' || coalesce(_title, 'a request'),
      'No active person is set for the step "' || coalesce(_name, 'Approval') || '". Decide it yourself, or choose an approver in Workflow Manager.',
      _link, _entity_type, _entity::text);
  END LOOP;
  IF _requester IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _requester AND role_key = 'super_admin') THEN
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_requester), 'own_request_waiting', 'Your request is waiting: ' || coalesce(_title, 'request'),
      'Nobody is set to approve the step "' || coalesce(_name, 'Approval') || '" yet. The Super Admin has been told.', '/admin/dashboard', _entity_type, _entity::text);
  END IF;
EXCEPTION WHEN others THEN NULL; -- a notice must never stop the request itself
END $function$
;

CREATE OR REPLACE FUNCTION public.approval_can_decide(_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce((
    SELECT r.status = 'pending'
       AND (r.requested_by IS DISTINCT FROM public.current_user_candidate_id() OR public.current_user_is_super_admin())
       AND (public.current_user_is_super_admin()
            OR (r.workflow_key NOT IN ('period_reopen', 'attendance_correction')
                AND (public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('super_admin', 'admin')))
            OR EXISTS (SELECT 1 FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
                        WHERE d.key = r.workflow_key AND s.step_order = r.current_step
                          AND public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id))))
      FROM public.approval_requests r WHERE r.id = _id), false);
$function$
;

CREATE OR REPLACE FUNCTION public.approval_chain_states(_workflow_key text)
 RETURNS TABLE(entity_id uuid, request_id uuid, step_order integer, step_name text, action_label text, step_count integer, is_last boolean, can_act boolean, waiting_on text[], since timestamp with time zone, last_nudged_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH steps AS (
    SELECT st.* FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key = _workflow_key AND st.is_active)
  SELECT r.entity_id, r.id, r.current_step, s.name, s.action_label,
    (SELECT count(*)::int FROM steps),
    r.current_step >= (SELECT max(step_order) FROM steps),
    public.is_admin_user() OR (coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false)
                               AND r.requested_by IS DISTINCT FROM public.current_user_candidate_id()),
    ARRAY(SELECT c.full_name FROM public.candidates c
          WHERE c.id IN (SELECT public.workflow_step_approver_ids(_workflow_key, r.current_step, public.hiring_side(r.workflow_key, r.entity_id))) ORDER BY 1 LIMIT 5),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action IN ('submitted','approved')), r.created_at),
    (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged')
  FROM public.approval_requests r LEFT JOIN steps s ON s.step_order = r.current_step
  WHERE r.workflow_key = _workflow_key AND r.status = 'pending'
    AND (public.current_user_sees_all_approvals()
         OR (public.current_user_sees_hiring() AND _workflow_key IN ('recruitment_onboarding','employee_onboarding') AND public.current_user_hires(public.hiring_side(r.workflow_key, r.entity_id)))
         OR r.requested_by = public.current_user_candidate_id()
         OR coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false));
$function$
;

CREATE OR REPLACE FUNCTION public.approval_decide(_id uuid, _decision text, _note text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.approval_requests; me uuid := public.current_user_candidate_id(); s record; nxt int; sa boolean;
BEGIN
  SELECT * INTO r FROM public.approval_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'This request is already %', r.status; END IF;
  sa := public.is_admin_user() OR COALESCE(public.current_user_role_key(),'') IN ('super_admin','admin');
  IF r.workflow_key IN ('period_reopen', 'attendance_correction') THEN sa := public.current_user_is_super_admin(); END IF;
  IF _decision = 'cancel' THEN
    IF r.requested_by IS DISTINCT FROM me AND NOT sa THEN RAISE EXCEPTION 'Only the requester can withdraw this'; END IF;
    UPDATE public.approval_requests SET status='cancelled', decided_by=me, decision_note=coalesce(_note,''), decided_at=now(), updated_at=now() WHERE id=_id RETURNING * INTO r;
    INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (_id, me, r.current_step, 'cancelled', coalesce(_note,''));
    PERFORM public.approval_on_reject(r, coalesce(nullif(_note,''), 'Withdrawn'));
    RETURN 'cancelled';
  END IF;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = r.workflow_key AND st.step_order = r.current_step LIMIT 1;
  IF NOT (sa OR (s.id IS NOT NULL AND public.workflow_step_matches(s.id, me, public.hiring_side(r.workflow_key, r.entity_id)))) THEN
    RAISE EXCEPTION 'You are not an approver for this step' USING ERRCODE='42501';
  END IF;
  IF r.requested_by = me AND NOT public.current_user_is_super_admin() THEN RAISE EXCEPTION 'You cannot approve your own request'; END IF;
  IF _decision = 'reject' THEN
    IF coalesce(trim(_note),'') = '' THEN RAISE EXCEPTION 'Say what needs to change'; END IF;
    UPDATE public.approval_requests SET status='rejected', decided_by=me, decision_note=coalesce(_note,''), decided_at=now(), updated_at=now() WHERE id=_id RETURNING * INTO r;
    INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (_id, me, r.current_step, 'rejected', coalesce(_note,''));
    PERFORM public.approval_on_reject(r, _note);
    PERFORM public.approval_notify(r.requested_by, r, 'Sent back: ' || r.title, coalesce(NULLIF(_note,''), 'No message'));
    RETURN 'rejected';
  ELSIF _decision <> 'approve' THEN RAISE EXCEPTION 'Unknown decision';
  END IF;
  SELECT min(st.step_order) INTO nxt FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = r.workflow_key AND st.is_active AND st.step_order > r.current_step;
  IF nxt IS NULL AND r.workflow_key = 'employee_onboarding' AND coalesce(current_setting('app.approval_engine', true),'') <> 'on' THEN
    RAISE EXCEPTION 'This is the final approval — open the joiner and press Approve there (it issues the employee ID and kit).';
  END IF;
  INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (_id, me, r.current_step, 'approved', coalesce(_note,''));
  IF nxt IS NOT NULL THEN
    UPDATE public.approval_requests SET current_step = nxt, updated_at = now() WHERE id=_id RETURNING * INTO r;
    PERFORM public.approval_notify_step(r);
    PERFORM public.approval_notify(r.requested_by, r, 'Moved to the next approval: ' || r.title, coalesce(NULLIF(_note,''), ''));
    RETURN 'next_step';
  END IF;
  UPDATE public.approval_requests SET status='approved', decided_by=me, decision_note=coalesce(_note,''), decided_at=now(), updated_at=now() WHERE id=_id RETURNING * INTO r;
  PERFORM public.approval_apply(r);
  PERFORM public.approval_notify(r.requested_by, r, 'Approved: ' || r.title, coalesce(NULLIF(_note,''), 'Approved'));
  RETURN 'approved';
END $function$
;

CREATE OR REPLACE FUNCTION public.approval_notify_step(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s record; c record; who text;
BEGIN
  SELECT full_name INTO who FROM public.candidates WHERE id = _req.requested_by;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = _req.workflow_key AND st.step_order = _req.current_step AND st.is_active LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  FOR c IN SELECT ca.id FROM public.candidates ca WHERE public.workflow_step_matches(s.id, ca.id, public.hiring_side(_req.workflow_key, _req.entity_id)) LOOP
    PERFORM public.approval_notify(c.id, _req, 'Approval needed: ' || _req.title,
      coalesce(who,'Someone') || ' sent a request for your approval (' || s.name || ').');
  END LOOP;
END $function$
;

CREATE OR REPLACE FUNCTION public.candidates_non_billable_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.non_billable IS TRUE AND NEW.status IN ('draft', 'pending') AND auth.uid() IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.non_billable IS DISTINCT FROM true)
     AND NOT (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('employees', 'non_billable', 'edit'), false)) THEN
    RAISE EXCEPTION 'Only HR or leadership can add non-billable (internal) staff. Refer the person to an open position instead.' USING ERRCODE = '42501';
  END IF;
  -- Someone who hires office staff only does not add guards.
  IF NEW.non_billable IS NOT TRUE AND NEW.status IN ('draft', 'pending') AND auth.uid() IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.non_billable IS TRUE) AND NOT public.current_user_hires('billable') THEN
    RAISE EXCEPTION 'You hire office staff only. Guards and field staff are added by the field hiring person.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.candidates_onboarding_step_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.approval_requests; s record; last_step int; me uuid; ok boolean; waiting text;
BEGIN
  IF OLD.status <> 'pending' OR NEW.status = OLD.status OR auth.uid() IS NULL
     OR coalesce(current_setting('app.approval_engine', true), '') = 'on' OR public.is_admin_user() THEN
    RETURN NEW;
  END IF;
  r := public.candidate_onboarding_request(NEW.id);
  IF r.id IS NULL THEN RETURN NEW; END IF;
  me := public.current_user_candidate_id();
  IF NEW.status = 'draft' AND (OLD.created_by = auth.uid() OR r.requested_by = me) THEN RETURN NEW; END IF;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = 'employee_onboarding' AND st.step_order = r.current_step LIMIT 1;
  ok := s.id IS NOT NULL AND public.workflow_step_matches(s.id, me, public.hiring_side(r.workflow_key, r.entity_id));
  IF NOT ok THEN
    SELECT string_agg(full_name, ', ') INTO waiting FROM (SELECT c.full_name FROM public.candidates c
      WHERE c.id IN (SELECT public.workflow_step_approver_ids('employee_onboarding', r.current_step, public.hiring_side(r.workflow_key, r.entity_id))) LIMIT 4) x;
    RAISE EXCEPTION 'This joiner is waiting at "%"%. Only that step can decide.', coalesce(s.name, 'approval'),
      coalesce(' (' || waiting || ')', '') USING ERRCODE = '42501';
  END IF;
  IF NEW.status IN ('approved', 'active') THEN
    SELECT max(st.step_order) INTO last_step FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
     WHERE d.key = 'employee_onboarding' AND st.is_active;
    IF r.current_step < coalesce(last_step, r.current_step) THEN
      RAISE EXCEPTION 'Approve this step first — the joiner then goes to the next approver.' USING ERRCODE = '42501';
    END IF;
    IF r.requested_by = me THEN RAISE EXCEPTION 'You cannot approve a joiner you submitted' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.crm_apply_deal(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads; c record; code text; first_c uuid; first_u uuid; cust uuid; opened int := 0; total_pos int := 0;
        r record; u uuid; approver text; owner_user uuid; requester_user uuid; total numeric;
BEGIN
  SELECT * INTO l FROM public.crm_leads WHERE id = _req.entity_id FOR UPDATE;
  IF l.id IS NULL THEN RAISE EXCEPTION 'The deal no longer exists'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  FOR c IN SELECT cc.*, un.customer_id AS cust_id, un.branch_id AS unit_branch, un.name AS unit_name, un.code AS unit_code, lc.site_name
           FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
           JOIN public.units un ON un.id = cc.unit_id
           WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid
             AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
           ORDER BY lc.created_at LOOP
    IF EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = c.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> c.id) THEN
      RAISE EXCEPTION 'Site % already has a live contract. End it before approving this deal.', c.unit_code;
    END IF;
    UPDATE public.customers SET status = 'active' WHERE id = c.cust_id AND status = 'inactive';
    UPDATE public.units SET status = 'active', contract_start_date = coalesce(contract_start_date, c.start_date),
      contract_end_date = coalesce(contract_end_date, c.end_date), onboarding_date = coalesce(onboarding_date, c.start_date)
    WHERE id = c.unit_id;
    code := public.crm_next_code('contract', 'CON');
    UPDATE public.client_contracts SET approval_status = 'approved', approved_by = auth.uid(), approved_at = now(),
      status = 'active', rejection_reason = '', rejected_by = NULL, rejected_at = NULL, record_type = 'client',
      promoted_at = coalesce(promoted_at, now()), contract_code = coalesce(nullif(contract_code, ''), code), prospect_stage = 'closed'
    WHERE id = c.id;
    first_c := coalesce(first_c, c.id); first_u := coalesce(first_u, c.unit_id); cust := coalesce(cust, c.cust_id);
    FOR r IN SELECT cr.designation_id, cr.quantity, cr.shift_hours, d.name dname, coalesce(d.billable, false) billable,
               -- Monthly gross wage of the role (pay lines + benefits, never reliever / fee) = the opening's salary.
               round((SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.components, '[]'::jsonb)) x)
                 + (SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.benefits, '[]'::jsonb)) x
                     WHERE coalesce(x->>'name', '') !~* 'reliev|management|mgmt|service\s*(fee|charge)|agency')) gross_wage
             FROM public.contract_resources cr LEFT JOIN public.designations d ON d.id = cr.designation_id
             WHERE cr.contract_id = c.id AND cr.quantity > 0 ORDER BY cr.sort_order LOOP
      INSERT INTO public.rec_openings(title, designation_id, branch_id, positions, description, status, workforce_class, billing_class,
        unit_id, crm_lead_id, created_by, salary_min, salary_max)
      VALUES (coalesce(r.dname, 'Staff') || ' — ' || c.unit_name || ' (' || c.unit_code || ')', r.designation_id, c.unit_branch, r.quantity,
        'New client ' || l.company_name || ', site ' || c.unit_name || ' (' || c.unit_code || '). ' || r.quantity || ' × ' || coalesce(r.dname, 'staff')
          || ', ' || r.shift_hours || '-hour shift. Contract starts ' || coalesce(to_char(c.start_date, 'DD Mon YYYY'), 'soon') || '. From sales deal ' || l.lead_code || '.',
        'open', CASE WHEN r.billable THEN 'blue_collar' ELSE 'white_collar' END, CASE WHEN r.billable THEN 'billable' ELSE 'non_billable' END,
        c.unit_id, l.id, auth.uid(), nullif(r.gross_wage, 0), nullif(r.gross_wage, 0));
      opened := opened + 1; total_pos := total_pos + r.quantity;
    END LOOP;
  END LOOP;
  IF first_c IS NULL THEN RAISE EXCEPTION 'No contract draft is waiting for this deal — ask the rep to build it again'; END IF;
  SELECT total_monthly INTO total FROM public.crm_quotes WHERE id = (_req.payload->>'quote_id')::uuid;
  UPDATE public.crm_leads SET stage_key = 'won', won_at = now(), converted_at = now(), converted_contract_id = first_c,
    customer_id = cust, unit_id = first_u, estimated_monthly_value = coalesce(total, estimated_monthly_value),
    next_follow_up_at = NULL, last_activity_at = now(), lost_reason = ''
  WHERE id = l.id;
  SELECT full_name INTO approver FROM public.candidates WHERE id = public.current_user_candidate_id();
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (l.id, 'approval', 'Approved by ' || coalesce(approver, 'leadership') || ' — deal won',
    'Contract live. ' || opened || ' job opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ' (' || total_pos || ' people) sent to recruitment.',
    auth.uid(), public.current_user_candidate_id(), coalesce(approver, ''));
  owner_user := public.get_user_id_by_candidate(l.owner_id);
  requester_user := public.get_user_id_by_candidate(_req.requested_by);
  IF owner_user IS DISTINCT FROM requester_user THEN
    PERFORM public.crm_notify_user(owner_user, 'crm_lead', 'Deal won · ' || l.company_name,
      'Leadership approved the deal. The contract is live and recruitment has the openings.', '/admin/sales/prospects/' || l.id, l.id);
  END IF;
  FOR u IN SELECT user_id FROM public.hiring_team_user_ids('billable') LOOP
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT u, auth.uid(), 'recruitment', 'New openings · ' || l.company_name,
      total_pos || ' people needed (' || opened || ' opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ') for the new client ' || l.company_name || '. Assign staff from Recruitment → Openings.',
      '/admin/hr/recruitment/openings', 'rec_opening', l.id::text
    WHERE u IS DISTINCT FROM auth.uid();
  END LOOP;
  -- Who closed it (owner 15-Dec): a permanent record per won deal — the lead's owner (the sales person), the
  -- client, monthly value, month, contracts and the approver — so leadership can see who closed what, when.
  INSERT INTO public.crm_deal_wins(lead_id, lead_code, company_name, closed_by, closed_by_name, closed_month, won_at,
    monthly_value, quote_id, contract_ids, sites, people, approved_by, approved_by_name, approval_request_id)
  SELECT l.id, l.lead_code, l.company_name, l.owner_id,
         coalesce((SELECT full_name FROM public.candidates WHERE id = l.owner_id), l.owner_name, ''),
         date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date, now(), coalesce(total, l.estimated_monthly_value, 0),
         (_req.payload->>'quote_id')::uuid,
         (SELECT coalesce(array_agg(lc.contract_id), '{}') FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         (SELECT count(*) FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         total_pos, public.current_user_candidate_id(), coalesce(approver, ''), _req.id
  ON CONFLICT (lead_id) DO UPDATE SET closed_by = EXCLUDED.closed_by, closed_by_name = EXCLUDED.closed_by_name,
    closed_month = EXCLUDED.closed_month, won_at = EXCLUDED.won_at, monthly_value = EXCLUDED.monthly_value, quote_id = EXCLUDED.quote_id,
    contract_ids = EXCLUDED.contract_ids, sites = EXCLUDED.sites, people = EXCLUDED.people, approved_by = EXCLUDED.approved_by,
    approved_by_name = EXCLUDED.approved_by_name, approval_request_id = EXCLUDED.approval_request_id;
  PERFORM set_config('app.crm_deal', 'off', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.current_user_can_action_rehire(_request_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user() OR EXISTS (
    SELECT 1 FROM public.rehire_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    JOIN public.workflow_steps s ON s.workflow_id = d.id AND s.step_order = r.current_step_order AND s.is_active
    WHERE r.id = _request_id AND public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side('rehire', r.id)));
$function$
;

CREATE OR REPLACE FUNCTION public.joiner_approval_states()
 RETURNS TABLE(candidate_id uuid, request_id uuid, step_order integer, step_name text, step_count integer, is_last boolean, can_act boolean, waiting_on text[], since timestamp with time zone, last_nudged_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH steps AS (
    SELECT st.* FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key = 'employee_onboarding' AND st.is_active)
  SELECT r.entity_id, r.id, r.current_step, s.name,
    (SELECT count(*)::int FROM steps),
    r.current_step >= (SELECT max(step_order) FROM steps),
    public.is_admin_user() OR (coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false)
                               AND r.requested_by IS DISTINCT FROM public.current_user_candidate_id()),
    ARRAY(SELECT c.full_name FROM public.candidates c
          WHERE c.id IN (SELECT public.workflow_step_approver_ids('employee_onboarding', r.current_step, public.hiring_side(r.workflow_key, r.entity_id))) ORDER BY 1 LIMIT 5),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action IN ('submitted','approved')), r.created_at),
    (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged')
  FROM public.approval_requests r LEFT JOIN steps s ON s.step_order = r.current_step
  WHERE r.workflow_key = 'employee_onboarding' AND r.status = 'pending'
    AND ((public.current_user_sees_hiring() AND public.current_user_hires(public.hiring_side(r.workflow_key, r.entity_id))) OR public.current_user_sees_all_approvals()
         OR r.requested_by = public.current_user_candidate_id()
         OR coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false)
         OR EXISTS (SELECT 1 FROM public.candidates x WHERE x.id = r.entity_id AND x.created_by = auth.uid()));
$function$
;

CREATE OR REPLACE FUNCTION public.notify_rehire_current_approver()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_step record; c uuid; u uuid;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.current_step_order = OLD.current_step_order AND OLD.status = 'pending' THEN RETURN NEW; END IF;
  SELECT s.name INTO v_step FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
   WHERE d.key = NEW.workflow_key AND s.is_active AND s.step_order = NEW.current_step_order LIMIT 1;
  FOR c IN SELECT public.workflow_step_approver_ids(NEW.workflow_key, NEW.current_step_order, public.hiring_side_of(NEW.previous_candidate_id)) LOOP
    u := public.get_user_id_by_candidate_id(c);
    IF u IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.notifications n WHERE n.user_id = u AND n.entity_type = 'rehire_request'
        AND n.entity_id = NEW.id::text AND n.type = 'rehire_request_pending' AND n.read_at IS NULL) THEN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
      VALUES (u, NEW.requested_by, 'rehire_request_pending', 'Rehire pending: ' || coalesce(v_step.name, 'approval'),
        coalesce(nullif(NEW.full_name, ''), 'A rehire request') || ' is waiting for your approval.',
        '/admin/hr/joiners?rehire=' || NEW.id::text, 'rehire_request', NEW.id::text);
    END IF;
  END LOOP;
  RETURN NEW;
END $function$
;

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
    SELECT r.id AS rid, r.workflow_key AS wf, r.current_step AS st, r.requested_by AS asker, public.hiring_side(r.workflow_key, r.entity_id) AS side
    FROM items i JOIN public.approval_requests r ON r.id = i.i
    WHERE i.k = 'approval' AND r.status = 'pending'),
  reh AS (
    SELECT rr.id AS rid, rr.current_step_order AS st, public.hiring_side_of(rr.previous_candidate_id) AS side
    FROM items i JOIN public.rehire_requests rr ON rr.id = i.i
    WHERE i.k = 'rehire' AND rr.status = 'pending'),
  -- Approvers are worked out once per step, not once per request.
  steps AS MATERIALIZED (
    SELECT s.wf, s.st, s.side, p.pid
    FROM (SELECT wf, st, side FROM req UNION SELECT 'rehire', st, side FROM reh) s
    CROSS JOIN LATERAL public.workflow_step_approver_ids(s.wf, s.st, s.side) AS p(pid)),
  who AS (
    SELECT 'approval'::text AS k, req.rid, steps.pid, req.asker
    FROM req JOIN steps ON steps.wf = req.wf AND steps.st = req.st AND steps.side IS NOT DISTINCT FROM req.side
    UNION ALL
    SELECT 'rehire', reh.rid, steps.pid, NULL::uuid
    FROM reh JOIN steps ON steps.wf = 'rehire' AND steps.st = reh.st AND steps.side IS NOT DISTINCT FROM reh.side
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
END $function$
;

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
    FOR c IN SELECT public.workflow_step_approver_ids(r.workflow_key, r.current_step, public.hiring_side(r.workflow_key, r.entity_id)) LOOP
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
    FOR c IN SELECT public.workflow_step_approver_ids(coalesce(rr.workflow_key, 'rehire'), rr.current_step_order, public.hiring_side_of(rr.previous_candidate_id)) LOOP
      PERFORM public.rec_notify(public.get_user_id_by_candidate_id(c), 'rehire_request_pending', 'Reminder: rehire waiting · ' || rr.full_name,
        'A rehire request is waiting for your approval.', '/admin/hr/joiners?rehire=' || rr.id, rr.id);
      n := n + 1;
    END LOOP;
  ELSE RAISE EXCEPTION 'Unknown item';
  END IF;
  RETURN n;
END $function$
;

CREATE OR REPLACE FUNCTION public.pending_overview()
 RETURNS TABLE(kind text, id uuid, title text, workflow text, step text, waiting_on text[], waiting_count integer, since timestamp with time zone, link text, mine_to_act boolean, requested_by_me boolean, can_nudge boolean, last_nudged_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); all_ boolean := public.current_user_sees_all_approvals();
        hiring boolean := public.current_user_sees_hiring();
        travel_reviewer boolean := public.fo_travel_is_reviewer('edit');
BEGIN
  IF NOT (public.is_current_employee_active() OR public.is_admin_user()) THEN RETURN; END IF;
  RETURN QUERY
  WITH a AS (
    SELECT r.*, st.id step_id, st.name step_name, d.name wf_name, public.hiring_side(r.workflow_key, r.entity_id) side,
      (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged') nudged
    FROM public.approval_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    LEFT JOIN public.workflow_steps st ON st.workflow_id = d.id AND st.step_order = r.current_step
    WHERE r.status = 'pending'),
  -- Who approves a step: worked out once per step, not twice per waiting row.
  ap AS MATERIALIZED (
    SELECT k.workflow_key, k.current_step, k.side, count(*)::int n,
      coalesce((array_agg(c.full_name ORDER BY c.full_name))[1:5], ARRAY[]::text[]) names
    FROM (SELECT DISTINCT a.workflow_key, a.current_step, a.side FROM a) k
    CROSS JOIN LATERAL public.workflow_step_approver_ids(k.workflow_key, k.current_step, k.side) x(cid)
    JOIN public.candidates c ON c.id = x.cid
    GROUP BY 1, 2, 3)
  SELECT 'approval'::text, a.id, a.title, a.wf_name, a.step_name,
    coalesce(ap.names, ARRAY[]::text[]), coalesce(ap.n, 0),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = a.id AND e.action IN ('submitted','approved')), a.created_at),
    CASE a.workflow_key WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || a.entity_id WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || a.entity_id ELSE '/admin/approvals?request=' || a.id END,
    coalesce(public.workflow_step_matches(a.step_id, me, a.side), false) AND a.requested_by IS DISTINCT FROM me,
    a.requested_by = me,
    (a.requested_by = me OR all_ OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding') AND public.current_user_hires(a.side))),
    a.nudged
  FROM a LEFT JOIN ap ON ap.workflow_key = a.workflow_key AND ap.current_step = a.current_step AND ap.side IS NOT DISTINCT FROM a.side
  WHERE all_ OR a.requested_by = me OR coalesce(public.workflow_step_matches(a.step_id, me, a.side), false)
     OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding') AND public.current_user_hires(a.side))
  UNION ALL
  SELECT 'interview'::text, i.id,
    c.full_name || ' · Round ' || i.round_no || ' (' || i.round_name || ')',
    'Interview', CASE WHEN i.response = 'declined' THEN 'Declined — reassign' WHEN i.scheduled_at < now() THEN 'Feedback due'
                      WHEN i.response = 'pending' THEN 'Awaiting confirmation' ELSE 'Confirmed' END,
    ARRAY[(SELECT x.full_name FROM public.candidates x WHERE x.id = i.interviewer_id)], 1,
    CASE WHEN i.scheduled_at < now() THEN i.scheduled_at ELSE coalesce(i.responded_at, i.created_at) END,
    '/admin/hr/recruitment/candidates/' || i.candidate_id,
    i.interviewer_id = me, i.created_by = auth.uid(),
    (all_ OR public.current_user_can_recruit()) AND i.response <> 'declined',
    i.last_nudged_at
  FROM public.rec_interviews i JOIN public.rec_candidates c ON c.id = i.candidate_id
  WHERE i.status = 'scheduled' AND (i.response <> 'accepted' OR i.scheduled_at < now())
    AND (all_ OR public.current_user_can_recruit() OR i.interviewer_id = me)
  UNION ALL
  SELECT 'rehire'::text, rr.id, 'Rehire · ' || rr.full_name || coalesce(' (' || rr.request_number || ')', ''),
    'Rehire approval', ws.name,
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids('rehire', rr.current_step_order, public.hiring_side_of(rr.previous_candidate_id))) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids('rehire', rr.current_step_order, public.hiring_side_of(rr.previous_candidate_id))),
    rr.updated_at, '/admin/hr/joiners?rehire=' || rr.id,
    coalesce(public.current_user_can_action_rehire(rr.id), false), rr.requested_by = auth.uid(),
    all_ OR (hiring AND public.current_user_hires(public.hiring_side_of(rr.previous_candidate_id))) OR rr.requested_by = auth.uid(), NULL::timestamptz
  FROM public.rehire_requests rr
  LEFT JOIN public.workflow_definitions d ON d.key = coalesce(rr.workflow_key, 'rehire')
  LEFT JOIN public.workflow_steps ws ON ws.workflow_id = d.id AND ws.step_order = rr.current_step_order
  WHERE rr.status = 'pending' AND (all_ OR (hiring AND public.current_user_hires(public.hiring_side_of(rr.previous_candidate_id))) OR rr.requested_by = auth.uid() OR coalesce(public.current_user_can_action_rehire(rr.id), false))
  UNION ALL
  SELECT 'documents'::text, '00000000-0000-0000-0000-000000000000'::uuid,
    q.n || CASE WHEN q.n = 1 THEN ' document or detail to verify' ELSE ' documents or details to verify' END,
    'Employee documents', 'Verify'::text, ARRAY[]::text[], 0, q.oldest, '/admin/hr/recruitment/documents'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(d.created_at) oldest FROM public.document_review_items() d WHERE public.current_user_is_asked_for_documents()) q
  WHERE q.n > 0
  UNION ALL
  SELECT 'travel'::text, '00000000-0000-0000-0000-000000000001'::uuid,
    tq.n || CASE WHEN tq.n = 1 THEN ' field travel claim to review' ELSE ' field travel claims to review' END,
    'Fuel & Expenses', 'Review'::text, ARRAY[]::text[], 0, tq.oldest, '/admin/vehicles/expense-manager?status=submitted'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(tc.submitted_at) oldest
        FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
        WHERE travel_reviewer AND tc.candidate_id IS DISTINCT FROM me) tq
  WHERE tq.n > 0
  UNION ALL
  SELECT 'travel'::text, tc.id,
    'Travel claim · ' || to_char(tc.travel_date, 'DD Mon') || ' · ' || tc.total_km || ' km',
    'Field travel', 'Transport review'::text, public.fo_travel_manager_names(tc.candidate_id),
    cardinality(public.fo_travel_manager_names(tc.candidate_id)), tc.submitted_at, '/admin/field-dashboard'::text,
    false, true, false, NULL::timestamptz
  FROM public.fo_travel_claims tc JOIN public.vehicle_fuel_entries te ON te.id = tc.expense_id AND te.status = 'submitted'
  WHERE tc.candidate_id = me
  ORDER BY 8 ASC;
END $function$
;

CREATE OR REPLACE FUNCTION public.rec_hire_request_decide(_id uuid, _accept boolean, _note text DEFAULT ''::text, _billing_class text DEFAULT 'non_billable'::text, _workforce_class text DEFAULT 'white_collar'::text, _title text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r rec_hire_requests; op uuid; dname text; req_user uuid; former_name text; me record; rc uuid; d jsonb; who text;
begin
  if not (public.current_user_is_super_admin() or public.current_user_module_access('recruitment', 'edit')) then
    raise exception 'Only Recruitment can decide hiring requests' using errcode = '42501';
  end if;
  if not public.current_user_hires('non_billable') then
    raise exception 'Requests from departments are handled by staff hiring' using errcode = '42501';
  end if;
  if _accept and not public.current_user_hires(_billing_class) then
    raise exception 'You can open jobs for one side of hiring only. Choose the other billing type.' using errcode = '42501';
  end if;
  select * into r from rec_hire_requests where id = _id for update;
  if r.id is null or r.status <> 'requested' then raise exception 'This request is no longer waiting' using errcode = '22023'; end if;
  if not _accept and coalesce(trim(_note), '') = '' then raise exception 'Give a reason the manager will see' using errcode = '22023'; end if;
  select name into dname from designations where id = r.designation_id;
  select full_name into former_name from candidates where id = r.rehire_candidate_id;
  d := coalesce(r.candidate_details, '{}'::jsonb); who := d->>'full_name';
  if _accept and r.kind = 'new' then
    insert into rec_openings(title, designation_id, department_id, branch_id, positions, description, status, created_by, billing_class, workforce_class)
    values (coalesce(nullif(trim(_title), ''), dname, 'New position'), r.designation_id, r.department_id, r.branch_id, r.positions,
      'From hiring request ' || r.request_no || ': ' || r.reason || case when r.notes <> '' then E'\n' || r.notes else '' end,
      'open', auth.uid(), _billing_class, _workforce_class)
    returning id into op;
    if who is not null then
      if exists (select 1 from rec_candidates x where x.mobile = d->>'mobile' and x.stage not in ('rejected','withdrawn')) then
        raise exception 'This person is already with Recruitment' using errcode = '22023';
      end if;
      select c.full_name, c.employee_code into me from candidates c where c.id = r.requested_by;
      insert into rec_candidates(full_name, mobile, email, current_location, experience_years, source, referred_by, opening_id, notes, stage, created_by, employee_details)
      values (who, d->>'mobile', coalesce(d->>'email', ''), coalesce(d->>'present_city', ''),
        coalesce(case when d->>'experience_years' ~ '^\d+(\.\d+)?$' then (d->>'experience_years')::numeric end, 0),
        'Manager request', me.full_name || coalesce(' (' || me.employee_code || ')', ''), op,
        concat_ws(E'\n', 'Hiring request ' || r.request_no || ': ' || r.reason,
          case when d ? 'licence_number' or d ? 'licence_type' then 'Driving licence: ' || concat_ws(' · ', d->>'licence_type', d->>'licence_number') end,
          case when d ? 'expected_salary' then 'Expected salary: ' || (d->>'expected_salary') end,
          case when d ? 'languages' then 'Languages: ' || (d->>'languages') end,
          nullif(d->>'notes', ''), nullif(r.notes, '')),
        'new', auth.uid(),
        (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(d) e(k, v)
          where k in ('date_of_birth','gender','father_name','present_address1','present_city')))
      returning id into rc;
      insert into rec_events(candidate_id, event, details) values (rc, 'referred', 'From hiring request ' || r.request_no || ' by ' || me.full_name);
    end if;
  end if;
  update rec_hire_requests set status = case when _accept then 'accepted' else 'declined' end, decided_by = auth.uid(), decided_at = now(),
    decision_note = coalesce(trim(_note), ''), opening_id = op, rec_candidate_id = rc, updated_at = now() where id = _id;
  req_user := r.requested_by_user;
  perform public.rec_notify(req_user, 'own_hire_request',
    'Hiring request ' || r.request_no || case when _accept then ' accepted' else ' declined' end,
    case when not _accept then 'Reason: ' || trim(_note)
         when r.kind = 'rehire' then 'HR will start the rehire of ' || coalesce(former_name, 'the person') || '.' || coalesce(' ' || nullif(trim(_note), ''), '')
         when who is not null then who || ' is now with Recruitment. After the offer is approved they become an employee and can log in.' || coalesce(' ' || nullif(trim(_note), ''), '')
         else 'An opening for ' || coalesce(dname, 'the position') || ' is now open.' || coalesce(' ' || nullif(trim(_note), ''), '') end,
    '/admin/dashboard', _id);
  return coalesce(rc, op, _id);
end $function$
;

CREATE OR REPLACE FUNCTION public.rec_hire_requests_to_review()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when public.current_user_is_super_admin() or (public.current_user_module_access('recruitment', 'edit') and public.candidate_is_asked_for_hiring(public.current_user_candidate_id(), 'non_billable'))
    then (select count(*)::int from rec_hire_requests where status = 'requested') else 0 end;
$function$
;

CREATE OR REPLACE FUNCTION public.rec_refer_candidate(_opening uuid, _name text, _mobile text, _note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE op public.rec_openings; me record; newid uuid; u uuid; m text := regexp_replace(coalesce(_mobile,''), '\D', '', 'g');
BEGIN
  IF NOT public.is_current_employee_active() OR NOT (public.is_admin_user() OR public.current_user_is_backoffice()) THEN RAISE EXCEPTION 'Referrals are made by staff — ask your field officer or HR'; END IF;
  SELECT * INTO op FROM public.rec_openings WHERE id = _opening AND status = 'open';
  IF op.id IS NULL THEN RAISE EXCEPTION 'This position is no longer open'; END IF;
  IF coalesce(trim(_name),'') = '' OR length(m) < 10 THEN RAISE EXCEPTION 'Give the person''s name and 10-digit mobile'; END IF;
  m := right(m, 10);
  IF EXISTS (SELECT 1 FROM public.rec_candidates WHERE mobile = m AND stage NOT IN ('rejected','withdrawn')) THEN
    RAISE EXCEPTION 'This person is already in the hiring pipeline'; END IF;
  SELECT id, full_name, employee_code INTO me FROM public.candidates WHERE id = public.current_user_candidate_id();
  INSERT INTO public.rec_candidates(full_name, mobile, source, referred_by, opening_id, notes, stage, created_by)
  VALUES (trim(_name), m, 'Referral', me.full_name || coalesce(' (' || me.employee_code || ')', ''), op.id, coalesce(trim(_note), ''), 'new', auth.uid())
  RETURNING id INTO newid;
  INSERT INTO public.rec_events(candidate_id, event, details) VALUES (newid, 'referred', 'Referred by ' || me.full_name || ' for ' || op.title);
  FOR u IN SELECT op.created_by UNION SELECT user_id FROM public.hiring_team_user_ids(op.billing_class) LOOP
    PERFORM public.rec_notify(u, 'recruitment', 'New referral · ' || trim(_name), me.full_name || ' referred ' || trim(_name) || ' for ' || op.title || '.',
      '/admin/hr/recruitment/candidates/' || newid, newid);
  END LOOP;
  RETURN newid;
END $function$
;

CREATE OR REPLACE FUNCTION public.rec_request_hire(_kind text, _designation uuid, _positions integer, _reason text, _notes text DEFAULT ''::text, _needed_by date DEFAULT NULL::date, _branch uuid DEFAULT NULL::uuid, _rehire_candidate uuid DEFAULT NULL::uuid, _details jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me record; newid uuid; u uuid; dname text; label text; former record; former_label text := '';
  det jsonb := public._hire_request_clean_details(_details); m text; who text;
begin
  if not public.current_user_can_request_hire() then
    raise exception 'Hiring requests are raised by department heads' using errcode = '42501';
  end if;
  if _kind not in ('new','rehire') then raise exception 'Choose new hire or rehire' using errcode = '22023'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Say why the person is needed' using errcode = '22023'; end if;
  select c.id, c.full_name, c.employee_code, c.department_id into me from candidates c where c.id = public.current_user_candidate_id();
  if me.id is null then raise exception 'Your employee record was not found' using errcode = '42501'; end if;
  if _kind = 'rehire' then
    det := '{}'::jsonb;
    if _rehire_candidate is null then raise exception 'Choose the former employee to rehire' using errcode = '22023'; end if;
    select c.id, c.full_name, c.employee_code, c.designation_id, c.no_hire, c.is_enabled, c.status into former from candidates c where c.id = _rehire_candidate;
    if former.id is null then raise exception 'Former employee not found' using errcode = '22023'; end if;
    if coalesce(former.no_hire, false) then raise exception '% is marked do-not-rehire', former.full_name using errcode = '22023'; end if;
    if former.is_enabled and former.status in ('active','approved') then raise exception '% is still working — no rehire needed', former.full_name using errcode = '22023'; end if;
    former_label := former.full_name || coalesce(' (' || former.employee_code || ')', '');
    _designation := coalesce(_designation, former.designation_id);
    _positions := 1;
  elsif det <> '{}'::jsonb then
    -- A named person: name + 10-digit mobile required, one position, not already working or in the pipeline.
    m := right(regexp_replace(coalesce(det->>'mobile', ''), '\D', '', 'g'), 10);
    if coalesce(det->>'full_name', '') = '' or length(m) < 10 then
      raise exception 'Give the person''s name and 10-digit mobile' using errcode = '22023';
    end if;
    det := det || jsonb_build_object('mobile', m);
    if exists (select 1 from candidates c where right(regexp_replace(coalesce(c.mobile,''), '\D', '', 'g'), 10) = m and c.is_enabled and c.status in ('active','approved')) then
      raise exception 'This mobile already belongs to a working employee' using errcode = '22023';
    end if;
    if exists (select 1 from candidates c where right(regexp_replace(coalesce(c.mobile,''), '\D', '', 'g'), 10) = m and c.employee_code is not null) then
      raise exception 'This person worked here before — use Request rehire instead' using errcode = '22023';
    end if;
    if exists (select 1 from rec_candidates r where r.mobile = m and r.stage not in ('rejected','withdrawn')) then
      raise exception 'This person is already with Recruitment' using errcode = '22023';
    end if;
    if exists (select 1 from rec_hire_requests h where h.status = 'requested' and h.candidate_details->>'mobile' = m) then
      raise exception 'A request for this person is already waiting' using errcode = '22023';
    end if;
    _positions := 1;
  end if;
  if _designation is null then raise exception 'Choose the designation' using errcode = '22023'; end if;
  select name into dname from designations where id = _designation;
  insert into rec_hire_requests(request_no, kind, requested_by, designation_id, department_id, branch_id, positions,
    rehire_candidate_id, needed_by, reason, notes, candidate_details)
  values ('HR-' || nextval('rec_hire_request_no_seq'), _kind, me.id, _designation, me.department_id, _branch,
    greatest(1, coalesce(_positions, 1)), _rehire_candidate, _needed_by, trim(_reason), coalesce(trim(_notes), ''), det)
  returning id into newid;
  who := det->>'full_name';
  label := case when _kind = 'rehire' then 'Rehire ' || former_label || ' as ' || coalesce(dname, 'staff')
                when who is not null then coalesce(dname, 'staff') || ' · ' || who
                else greatest(1, coalesce(_positions,1)) || ' × ' || coalesce(dname, 'staff') end;
  for u in select user_id from public.hiring_team_user_ids('non_billable') loop
    perform public.rec_notify(u, 'recruitment', 'Hiring request · ' || label,
      me.full_name || ' asked for ' || label || case when who is not null then ' (details filled in)' else '' end
        || '. Reason: ' || left(trim(_reason), 140),
      '/admin/hr/recruitment/openings?requests=1', newid);
  end loop;
  return newid;
end $function$
;

-- The first check of a new joiner and the last step of a rehire belong to the Recruitment department (change it in Workflow Manager).
UPDATE public.workflow_steps s SET approver_department_id = dp.id
  FROM public.workflow_definitions d, public.departments dp
 WHERE d.id = s.workflow_id AND dp.name = 'Recruitment'
   AND ((d.key = 'employee_onboarding' AND s.name = 'Recruitment review') OR (d.key = 'rehire' AND s.step_order = 4 AND s.approver_role_key = 'hr'))
   AND s.approver_department_id IS NULL AND s.approver_candidate_id IS NULL
   AND cardinality(s.approver_candidate_ids) = 0 AND cardinality(s.approver_designation_ids) = 0;
