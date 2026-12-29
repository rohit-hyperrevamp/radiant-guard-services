-- Temporary guards (owner 30-Dec): a field officer sends a short request (name, mobile, photo, address, site, days);
-- the guards' recruiter accepts it; only then the guard gets a TEMP ID and the app, and only for those days.
-- Documents: one-week request with an alarm on the phone, and what is done / left for every person.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the days a temporary person may use the app
CREATE TABLE IF NOT EXISTS public.temporary_access (
  candidate_id uuid PRIMARY KEY REFERENCES public.candidates(id) ON DELETE CASCADE,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  stopped_at timestamptz,
  ending_told_on date,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on));
ALTER TABLE public.temporary_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.temporary_access FROM anon, authenticated;
GRANT SELECT ON public.temporary_access TO authenticated;
GRANT ALL ON public.temporary_access TO service_role;
DROP POLICY IF EXISTS temporary_access_read ON public.temporary_access;
CREATE POLICY temporary_access_read ON public.temporary_access FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id())
    OR ((SELECT public.current_user_is_backoffice()) AND EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = temporary_access.candidate_id)));
DROP TRIGGER IF EXISTS zz_audit ON public.temporary_access;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.temporary_access FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Employees');

-- ---------------------------------------------------------------- one approval step: Recruitment (editable in Workflow Manager)
INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path, is_active)
SELECT 'temporary_joining', 'Temporary guard approval', 'A temporary guard sent by a field officer. After the approval the guard gets a TEMP ID and the app for the chosen days.',
       'candidate', '/admin/hr/joiners', true
 WHERE NOT EXISTS (SELECT 1 FROM public.workflow_definitions WHERE key = 'temporary_joining');
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, action_label, is_active,
    approver_candidate_id, approver_candidate_ids, approver_department_id, approver_role_keys, approver_designation_ids)
SELECT t.id, 1, s.key, s.name, 'Recruitment checks the photo, the days and the site', s.approver_role_key, 'Approve', true,
       s.approver_candidate_id, s.approver_candidate_ids, s.approver_department_id, s.approver_role_keys, s.approver_designation_ids
  FROM public.workflow_definitions t, public.workflow_definitions j JOIN public.workflow_steps s ON s.workflow_id = j.id
 WHERE t.key = 'temporary_joining' AND j.key = 'employee_onboarding' AND s.is_active
   AND NOT EXISTS (SELECT 1 FROM public.workflow_steps x WHERE x.workflow_id = t.id)
 ORDER BY s.step_order LIMIT 1;

CREATE OR REPLACE FUNCTION public._joining_workflow(_details jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$ SELECT CASE WHEN _details ->> 'hire_kind' = 'temporary' THEN 'temporary_joining' ELSE 'employee_onboarding' END $$;
REVOKE ALL ON FUNCTION public._joining_workflow(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._joining_workflow(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.candidate_onboarding_request(_candidate uuid)
 RETURNS approval_requests
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a FROM public.approval_requests a
  WHERE a.workflow_key IN ('employee_onboarding', 'temporary_joining') AND a.entity_id = _candidate AND a.status = 'pending'
  ORDER BY a.created_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.candidates_onboarding_chain_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.approval_requests; site text; wf text := public._joining_workflow(NEW.onboarding_details); t jsonb := NEW.onboarding_details -> 'temporary';
BEGIN
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    IF public.candidate_onboarding_request(NEW.id) IS NULL AND public.approval_first_step(wf) IS NOT NULL THEN
      SELECT u.name INTO site FROM public.units u WHERE u.id = NEW.unit_id;
      PERFORM public.approval_create(wf, 'candidate', NEW.id,
        CASE WHEN wf = 'temporary_joining' THEN 'Temporary guard · ' ELSE 'New joiner · ' END || coalesce(NEW.full_name, 'unnamed') || coalesce(' · ' || site, '')
          || CASE WHEN wf = 'temporary_joining' THEN coalesce(' · ' || (t ->> 'days') || CASE WHEN t ->> 'days' = '1' THEN ' day' ELSE ' days' END, '') ELSE '' END,
        jsonb_build_object('non_billable', NEW.non_billable, 'unit_id', NEW.unit_id)
          || CASE WHEN wf = 'temporary_joining' THEN jsonb_build_object('starts_on', t -> 'starts_on', 'ends_on', t -> 'ends_on', 'days', t -> 'days') ELSE '{}'::jsonb END, '');
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status <> 'pending' THEN
    r := public.candidate_onboarding_request(NEW.id);
    IF r.id IS NOT NULL THEN
      UPDATE public.approval_requests SET
        status = CASE WHEN NEW.status IN ('approved','active') THEN 'approved' WHEN NEW.status = 'rejected' THEN 'rejected' ELSE 'cancelled' END,
        decided_by = public.current_user_candidate_id(), decided_at = now(), updated_at = now(),
        decision_note = coalesce(NEW.rejection_reason, '')
      WHERE id = r.id;
      INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note)
      VALUES (r.id, public.current_user_candidate_id(), r.current_step,
        CASE WHEN NEW.status IN ('approved','active') THEN 'approved' WHEN NEW.status = 'rejected' THEN 'rejected' ELSE 'cancelled' END,
        coalesce(NEW.rejection_reason, ''));
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.candidates_onboarding_step_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.approval_requests; s record; last_step int; me uuid; ok boolean; waiting text;
BEGIN
  -- A temporary guard is accepted only through the approval itself (it gives the TEMP ID and the days), whoever approves.
  IF OLD.status IN ('draft', 'pending', 'rejected') AND NEW.status IN ('approved', 'active') AND auth.uid() IS NOT NULL
     AND NEW.onboarding_details ->> 'hire_kind' = 'temporary' AND coalesce(current_setting('app.approval_engine', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Press Approve on the temporary guard request.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'pending' OR NEW.status = OLD.status OR auth.uid() IS NULL
     OR coalesce(current_setting('app.approval_engine', true), '') = 'on' OR public.is_admin_user() THEN
    RETURN NEW;
  END IF;
  r := public.candidate_onboarding_request(NEW.id);
  IF r.id IS NULL THEN RETURN NEW; END IF;
  me := public.current_user_candidate_id();
  IF NEW.status = 'draft' AND (OLD.created_by = auth.uid() OR r.requested_by = me) THEN RETURN NEW; END IF;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = r.workflow_key AND st.step_order = r.current_step LIMIT 1;
  ok := s.id IS NOT NULL AND public.workflow_step_matches(s.id, me, public.hiring_side(r.workflow_key, r.entity_id));
  IF NOT ok THEN
    SELECT string_agg(full_name, ', ') INTO waiting FROM (SELECT c.full_name FROM public.candidates c
      WHERE c.id IN (SELECT public.workflow_step_approver_ids(r.workflow_key, r.current_step, public.hiring_side(r.workflow_key, r.entity_id))) LIMIT 4) x;
    RAISE EXCEPTION 'This joiner is waiting at "%"%. Only that step can decide.', coalesce(s.name, 'approval'),
      coalesce(' (' || waiting || ')', '') USING ERRCODE = '42501';
  END IF;
  IF NEW.status IN ('approved', 'active') THEN
    SELECT max(st.step_order) INTO last_step FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
     WHERE d.key = r.workflow_key AND st.is_active;
    IF r.current_step < coalesce(last_step, r.current_step) THEN
      RAISE EXCEPTION 'Approve this step first — the joiner then goes to the next approver.' USING ERRCODE = '42501';
    END IF;
    IF r.requested_by = me THEN RAISE EXCEPTION 'You cannot approve a joiner you submitted' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.hiring_side(_workflow text, _entity uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE _workflow
    WHEN 'employee_onboarding' THEN public.hiring_side_of(_entity)
    WHEN 'temporary_joining' THEN public.hiring_side_of(_entity)
    WHEN 'rehire' THEN (SELECT public.hiring_side_of(r.previous_candidate_id) FROM public.rehire_requests r WHERE r.id = _entity)
    WHEN 'recruitment_onboarding' THEN (SELECT o.billing_class FROM public.rec_onboarding_requests q
      JOIN public.rec_candidates c ON c.id = q.candidate_id JOIN public.rec_openings o ON o.id = c.opening_id WHERE q.id = _entity)
  END;
$function$;

CREATE OR REPLACE FUNCTION public.joiner_approval_states()
 RETURNS TABLE(candidate_id uuid, request_id uuid, step_order integer, step_name text, step_count integer, is_last boolean, can_act boolean, waiting_on text[], since timestamp with time zone, last_nudged_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH steps AS (
    SELECT st.*, d.key AS wf FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key IN ('employee_onboarding', 'temporary_joining') AND st.is_active)
  SELECT r.entity_id, r.id, r.current_step, s.name,
    (SELECT count(*)::int FROM steps x WHERE x.wf = r.workflow_key),
    r.current_step >= (SELECT max(x.step_order) FROM steps x WHERE x.wf = r.workflow_key),
    public.is_admin_user() OR (coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false)
                               AND r.requested_by IS DISTINCT FROM public.current_user_candidate_id()),
    ARRAY(SELECT c.full_name FROM public.candidates c
          WHERE c.id IN (SELECT public.workflow_step_approver_ids(r.workflow_key, r.current_step, public.hiring_side(r.workflow_key, r.entity_id))) ORDER BY 1 LIMIT 5),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action IN ('submitted','approved')), r.created_at),
    (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged')
  FROM public.approval_requests r LEFT JOIN steps s ON s.step_order = r.current_step AND s.wf = r.workflow_key
  WHERE r.workflow_key IN ('employee_onboarding', 'temporary_joining') AND r.status = 'pending'
    AND ((public.current_user_sees_hiring() AND public.current_user_hires(public.hiring_side(r.workflow_key, r.entity_id))) OR public.current_user_sees_all_approvals()
         OR r.requested_by = public.current_user_candidate_id()
         OR coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false)
         OR EXISTS (SELECT 1 FROM public.candidates x WHERE x.id = r.entity_id AND x.created_by = auth.uid()));
$function$;

CREATE OR REPLACE FUNCTION public.approval_link(_req approval_requests)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE _req.workflow_key
    WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || _req.entity_id
    WHEN 'temporary_joining' THEN '/admin/hr/joiners?review=' || _req.entity_id
    WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || _req.entity_id || '?approve=1'
    ELSE '/admin/approvals?request=' || _req.id END;
$function$;

CREATE OR REPLACE FUNCTION public.approval_on_reject(_req approval_requests, _note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record;
BEGIN
  IF _req.workflow_key = 'recruitment_onboarding' THEN
    SELECT * INTO r FROM public.rec_onboarding_requests WHERE id = _req.entity_id;
    IF r.id IS NOT NULL AND r.status = 'pending' THEN
      UPDATE public.rec_onboarding_requests SET status = 'sent_back', decided_by = auth.uid(), decided_at = now(),
        decision_note = coalesce(_note,'') WHERE id = r.id;
      UPDATE public.rec_candidates SET stage = 'hr_approved' WHERE id = r.candidate_id;
      INSERT INTO public.rec_events(candidate_id, event, details) VALUES (r.candidate_id, 'sent_back', coalesce(_note,''));
    END IF;
  ELSIF _req.workflow_key IN ('employee_onboarding', 'temporary_joining') THEN
    PERFORM set_config('app.approval_engine', 'on', true);
    UPDATE public.candidates SET status = CASE WHEN _req.status = 'cancelled' THEN 'draft' ELSE 'rejected' END, rejection_reason = CASE WHEN _req.status = 'cancelled' THEN '' ELSE coalesce(nullif(_note,''), 'Sent back') END
    WHERE id = _req.entity_id AND status = 'pending';
    PERFORM set_config('app.approval_engine', 'off', true);
  ELSIF _req.workflow_key = 'attendance_correction' THEN
    PERFORM public._attendance_correction_back(_req, _note);
  ELSIF _req.workflow_key = 'sales_deal_approval' THEN
    PERFORM public.crm_deal_sent_back(_req, _note);
  ELSIF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval') THEN
    PERFORM public.crm_rate_revision_refused(_req, _note);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.approval_apply(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE k text; sets text[] := '{}'; newv jsonb := '{}'::jsonb;
BEGIN
  IF _req.workflow_key = 'employee_sensitive_change' THEN
    FOR k IN SELECT jsonb_object_keys(_req.payload -> 'changes') LOOP
      IF k = ANY (public.sensitive_employee_fields()) THEN
        newv := newv || jsonb_build_object(k, public.approval_change_value(_req, k, 'to'));
        sets := sets || format('%I = (jsonb_populate_record(NULL::public.candidates, $1)).%I', k, k);
      END IF;
    END LOOP;
    IF cardinality(sets) > 0 THEN
      PERFORM set_config('app.approved_change', 'on', true);
      EXECUTE 'UPDATE public.candidates SET ' || array_to_string(sets, ', ') || ' WHERE id = $2' USING newv, _req.entity_id;
      PERFORM set_config('app.approved_change', 'off', true);
    END IF;
  ELSIF _req.workflow_key = 'temporary_regularise' THEN
    PERFORM public.temporary_regularise_apply(_req);
  ELSIF _req.workflow_key = 'temporary_joining' THEN
    PERFORM public.temporary_joining_apply(_req.entity_id);
  ELSIF _req.workflow_key = 'recruitment_onboarding' THEN
    PERFORM public.rec_onboard_do(_req.entity_id);
  ELSIF _req.workflow_key = 'sales_deal_approval' THEN
    PERFORM public.crm_apply_deal(_req);
  ELSIF _req.workflow_key = 'contract_rate_backdate' THEN
    PERFORM public.contract_rate_backdate_apply(_req);
  ELSIF _req.workflow_key = 'attendance_correction' THEN
    PERFORM public._attendance_correction_apply(_req);
  ELSIF _req.workflow_key = 'period_reopen' THEN
    PERFORM public.period_reopen_apply(_req);
  ELSIF _req.workflow_key IN ('contract_rate_revision_access', 'contract_rate_revision_approval') THEN
    PERFORM public.crm_rate_revision_apply(_req);
  END IF;
END $function$;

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
    CASE a.workflow_key WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || a.entity_id WHEN 'temporary_joining' THEN '/admin/hr/joiners?review=' || a.entity_id WHEN 'sales_deal_approval' THEN '/admin/sales/prospects/' || a.entity_id ELSE '/admin/approvals?request=' || a.id END,
    coalesce(public.workflow_step_matches(a.step_id, me, a.side), false) AND a.requested_by IS DISTINCT FROM me,
    a.requested_by = me,
    (a.requested_by = me OR all_ OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding','temporary_joining') AND public.current_user_hires(a.side))),
    a.nudged
  FROM a LEFT JOIN ap ON ap.workflow_key = a.workflow_key AND ap.current_step = a.current_step AND ap.side IS NOT DISTINCT FROM a.side
  WHERE all_ OR a.requested_by = me OR coalesce(public.workflow_step_matches(a.step_id, me, a.side), false)
     OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding','temporary_joining') AND public.current_user_hires(a.side))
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
END $function$;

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
            OR (public.current_user_sees_hiring() AND r.workflow_key IN ('recruitment_onboarding','employee_onboarding','temporary_joining'))) THEN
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
END $function$;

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
         OR (public.current_user_sees_hiring() AND _workflow_key IN ('recruitment_onboarding','employee_onboarding','temporary_joining') AND public.current_user_hires(public.hiring_side(r.workflow_key, r.entity_id)))
         OR r.requested_by = public.current_user_candidate_id()
         OR coalesce(public.workflow_step_matches(s.id, public.current_user_candidate_id(), public.hiring_side(r.workflow_key, r.entity_id)), false));
$function$;

DROP FUNCTION IF EXISTS public.create_temporary_employee(text, text, text, uuid, uuid, integer, boolean, text, date, text, boolean, text, uuid);

CREATE OR REPLACE FUNCTION public.create_temporary_employee(_full_name text, _mobile text, _photo_url text, _unit_id uuid, _designation_id uuid, _shift_hours integer DEFAULT NULL::integer, _is_reliever boolean DEFAULT false, _aadhaar text DEFAULT NULL::text, _start_date date DEFAULT NULL::date, _kind text DEFAULT 'temporary'::text, _from_attendance boolean DEFAULT false, _sheet_code text DEFAULT NULL::text, _request_key uuid DEFAULT NULL::uuid, _days integer DEFAULT NULL::integer, _address text DEFAULT NULL::text, _aadhaar_front text DEFAULT NULL::text, _aadhaar_back text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  nm text := regexp_replace(btrim(coalesce(_full_name, '')), '\s+', ' ', 'g');
  m text := regexp_replace(coalesce(_mobile, ''), '\D', '', 'g');
  a text := regexp_replace(coalesce(_aadhaar, ''), '\D', '', 'g');
  today date := (now() at time zone 'Asia/Kolkata')::date;
  d date := coalesce(_start_date, today);
  other record; nid uuid; code text; again uuid; mine boolean := false; first_step uuid; details jsonb;
begin
  if auth.uid() is null or not public.current_user_can_submit_onboarding() then
    raise exception 'You do not have permission to add employees' using errcode = '42501';
  end if;
  if _from_attendance then
    if not public.current_user_can_create_from_attendance() then
      raise exception 'Creating employees from the attendance sheet is switched off' using errcode = '42501';
    end if;
    if _unit_id is null or not coalesce(public.current_user_can_manage_attendance_unit(_unit_id), false) then
      raise exception 'You cannot edit attendance for this site' using errcode = '42501';
    end if;
  elsif _unit_id is null then raise exception 'Choose the client site';
  elsif not coalesce(public.current_user_can_onboard_unit(_unit_id), false) then
    raise exception 'You can add people only at your own sites' using errcode = '42501';
  end if;
  if _kind not in ('temporary', 'regular') or (_kind = 'regular' and not _from_attendance) then raise exception 'Unknown type of employee'; end if;
  if length(nm) < 2 or length(nm) > 120 then raise exception 'Enter the full name'; end if;
  if m <> '' and m !~ '^[6-9]\d{9}$' then raise exception 'Mobile number must be 10 digits'; end if;
  if a <> '' and a !~ '^\d{12}$' then raise exception 'Aadhaar number must be 12 digits'; end if;
  if not _from_attendance then
    if m = '' then raise exception 'Enter the mobile number'; end if;
    if coalesce(_photo_url, '') = '' then raise exception 'Take a photo of the person'; end if;
    if _days is null then raise exception 'Close and open Radiant once, then try again: a temporary guard now needs the number of days'; end if;
    if _days not between 1 and 92 then raise exception 'Choose between 1 day and 3 months'; end if;
    if length(btrim(coalesce(_address, ''))) < 5 then raise exception 'Enter the address'; end if;
    if d < today or d > today + 30 then raise exception 'The first day can be today or within the next 30 days'; end if;
  elsif d > today or d < today - 100 then raise exception 'Check the start date'; end if;
  if coalesce(_shift_hours, 8) not between 1 and 24 then raise exception 'Check the duty length'; end if;
  if not exists (select 1 from public.client_contracts cc join public.contract_resources r on r.contract_id = cc.id
                  where cc.unit_id = _unit_id and r.designation_id = _designation_id) then
    raise exception 'Choose a role from this site''s contract';
  end if;

  -- The same tap sent twice gives the same person; two people adding one mobile or Aadhaar wait for each other.
  if _request_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('temp-employee:' || _request_key::text, 0));
    select c.id, c.employee_code, c.full_name into other from public.candidates c
     where c.created_by = auth.uid() and c.created_at > now() - interval '1 day'
       and c.onboarding_details -> 'temporary' ->> 'request_key' = _request_key::text limit 1;
    if found then return jsonb_build_object('id', other.id, 'employee_code', coalesce(other.employee_code, ''), 'full_name', other.full_name, 'waiting', coalesce(other.employee_code, '') = ''); end if;
  end if;
  if m <> '' then perform pg_advisory_xact_lock(hashtextextended('new-person:' || m, 0)); end if;
  if a <> '' then perform pg_advisory_xact_lock(hashtextextended('new-person:' || a, 0)); end if;

  -- A request sent back by Recruitment is corrected and sent again: the same record, never a second one.
  if not _from_attendance then
    select c.id into again from public.candidates c
     where c.status = 'rejected' and c.onboarding_details ->> 'hire_kind' = 'temporary' and coalesce(c.employee_code, '') = '' and not c.no_hire
       and (c.created_by = auth.uid() or public.is_admin_user())
       and ((a <> '' and regexp_replace(coalesce(c.aadhaar_number, ''), '\D', '', 'g') = a) or c.mobile = m)
     order by c.created_at desc limit 1 for update;
  end if;

  select c.full_name, c.employee_code, c.candidate_code, c.status, c.no_hire into other from public.candidates c
   where c.id is distinct from again and ((a <> '' and c.aadhaar_number in (a, substr(a, 1, 4) || ' ' || substr(a, 5, 4) || ' ' || substr(a, 9, 4)))
      or (m <> '' and c.mobile = m and c.status <> 'inactive'))
   order by c.no_hire desc, (c.status in ('active', 'approved')) desc, c.created_at desc limit 1;
  if found then
    if other.no_hire then raise exception '% is blacklisted (Do not rehire) and cannot be added again.', other.full_name using errcode = 'check_violation'; end if;
    raise exception 'Already in the system: % (%). %', other.full_name, coalesce(nullif(other.employee_code, ''), other.candidate_code, '-'),
      case when other.status = 'inactive' then 'Bring them back through Rehire.' else 'Use that person instead of adding a new one.' end
      using errcode = 'unique_violation';
  end if;

  if not _from_attendance then
    details := jsonb_build_object('hire_kind', 'temporary', 'temporary', jsonb_strip_nulls(jsonb_build_object('added_at', now(),
      'added_by', public.current_user_candidate_id(), 'request_key', _request_key, 'days', _days, 'starts_on', d, 'ends_on', d + _days - 1,
      'shift_hours', _shift_hours, 'is_reliever', _is_reliever)));
    if again is not null then
      update public.candidates set full_name = nm, mobile = m, aadhaar_number = a, photo_url = _photo_url, unit_id = _unit_id, designation_id = _designation_id,
        present_address1 = btrim(_address), aadhaar_image_url = coalesce(nullif(_aadhaar_front, ''), aadhaar_image_url),
        aadhaar_back_image_url = coalesce(nullif(_aadhaar_back, ''), aadhaar_back_image_url),
        preferred_joining_date = d, onboarding_details = details, rejection_reason = '', status = 'pending' where id = again;
      nid := again;
    else
      insert into public.candidates (full_name, mobile, aadhaar_number, photo_url, unit_id, designation_id, role_key, status, is_enabled, non_billable,
          application_date, preferred_joining_date, created_by, present_address1, aadhaar_image_url, aadhaar_back_image_url, onboarding_details)
      values (nm, m, a, _photo_url, _unit_id, _designation_id, 'guard', 'pending', true, false, today, d, auth.uid(), btrim(_address),
          coalesce(_aadhaar_front, ''), coalesce(_aadhaar_back, ''), details)
      returning id into nid;
    end if;
    -- The person who approves these requests does not have to ask anybody.
    select st.id into first_step from public.workflow_steps st join public.workflow_definitions w on w.id = st.workflow_id
     where w.key = 'temporary_joining' and st.is_active order by st.step_order limit 1;
    mine := public.is_admin_user() or coalesce(public.workflow_step_matches(first_step, public.current_user_candidate_id(), 'billable'), false);
    if mine then
      update public.approval_requests set status = 'approved', decided_by = public.current_user_candidate_id(), decided_at = now(), updated_at = now()
       where entity_id = nid and workflow_key = 'temporary_joining' and status = 'pending';
      perform public.temporary_joining_apply(nid);
    end if;
    return (select jsonb_build_object('id', c.id, 'employee_code', coalesce(c.employee_code, ''), 'full_name', c.full_name, 'waiting', c.status = 'pending')
              from public.candidates c where c.id = nid);
  end if;

  code := public._next_temp_code();
  insert into public.candidates (employee_code, full_name, mobile, aadhaar_number, photo_url, unit_id, designation_id, role_key,
      status, is_enabled, non_billable, application_date, preferred_joining_date, created_by, onboarding_details)
  values (code, nm, m, a, coalesce(_photo_url, ''), _unit_id, _designation_id, 'guard', 'active', true, false, d, d, auth.uid(),
      jsonb_build_object('hire_kind', _kind, 'temporary', jsonb_strip_nulls(jsonb_build_object('code', code, 'added_at', now(),
        'added_by', public.current_user_candidate_id(), 'from_attendance', _from_attendance,
        'sheet_code', nullif(btrim(coalesce(_sheet_code, '')), ''), 'request_key', _request_key))))
  returning id into nid;
  insert into public.candidate_units (candidate_id, unit_id, designation_id, shift_hours, is_primary, is_reliever, sort_order)
  values (nid, _unit_id, _designation_id, _shift_hours, not _is_reliever, _is_reliever, 0)
  on conflict do nothing;
  return jsonb_build_object('id', nid, 'employee_code', code, 'full_name', nm);
end $function$;
REVOKE ALL ON FUNCTION public.create_temporary_employee(text, text, text, uuid, uuid, integer, boolean, text, date, text, boolean, text, uuid, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_temporary_employee(text, text, text, uuid, uuid, integer, boolean, text, date, text, boolean, text, uuid, integer, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.person_check(_aadhaar text DEFAULT NULL::text, _mobile text DEFAULT NULL::text, _exclude uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a text := regexp_replace(coalesce(_aadhaar, ''), '\D', '', 'g');
  m text := right(regexp_replace(coalesce(_mobile, ''), '\D', '', 'g'), 10);
  k text; v text := 'new'; p record; pid uuid; n int := 0; hits uuid[]; recs jsonb := '[]'::jsonb; req record; res jsonb;
begin
  if auth.uid() is null or not public.current_user_can_submit_onboarding() then
    raise exception 'You do not have permission to add employees' using errcode = '42501';
  end if;
  if a <> '' then
    if length(a) <> 12 then raise exception 'Aadhaar number must be 12 digits'; end if;
    k := 'aadhaar';
  else
    if length(m) <> 10 then raise exception 'Mobile number must be 10 digits'; end if;
    k := 'mobile';
  end if;
  if (select count(*) from public.person_checks c where c.checked_by = auth.uid() and c.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Too many checks in a short time. Please wait 10 minutes and try again.';
  end if;

  select coalesce(array_agg(c.id), '{}') into hits from public.candidates c
   where c.id is distinct from _exclude
     and ((k = 'aadhaar' and c.aadhaar_number in (a, substr(a, 1, 4) || ' ' || substr(a, 5, 4) || ' ' || substr(a, 9, 4)))
       or (k = 'mobile' and c.mobile = m));
  n := cardinality(hits);

  if n > 0 then
    select c.id, c.full_name, c.employee_code, c.candidate_code, c.status, c.unit_id, c.offboarded_at, c.created_by,
           u.name as site, u.code as site_code, public._person_group(c.no_hire, c.status, c.is_enabled) as grp,
           (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
              then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
             where d.value ->> 'key' = 'resignation_letter' and coalesce(d.value ->> 'file_url', '') <> '' limit 1) as resignation_url,
           (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
              then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
             where d.value ->> 'key' = 'id_card_photo' and coalesce(d.value ->> 'file_url', '') <> '' limit 1) as id_card_url
      into p
      from public.candidates c left join public.units u on u.id = c.unit_id
     where c.id = any (hits)
     order by grp, coalesce(c.offboarded_at, c.updated_at, c.created_at) desc nulls last, c.created_at desc limit 1;
    pid := p.id;
    v := (array['blocked', 'active', 'in_progress', 'left'])[p.grp + 1];
    select coalesce(jsonb_agg(x order by x.at desc nulls last), '[]'::jsonb) into recs from (
      select c.employee_code, c.status, u.name as last_site, c.offboarded_at as left_on, coalesce(c.offboarded_at, c.updated_at, c.created_at) as at
        from public.candidates c left join public.units u on u.id = c.unit_id
       where c.id = any (hits) and c.id <> p.id order by 5 desc nulls last limit 5) x;
    select r.id, r.request_number into req from public.rehire_requests r
     where r.status in ('pending', 'approved') and (r.previous_candidate_id = any (hits)
        or (k = 'aadhaar' and r.aadhaar_number = a))
     order by r.created_at desc limit 1;
  end if;

  insert into public.person_checks (checked_by, checked_by_candidate, kind, last4, verdict, found_candidate_id)
  values (auth.uid(), public.current_user_candidate_id(), k, right(case when k = 'aadhaar' then a else m end, 4), v,
          pid);

  res := jsonb_build_object('verdict', v, 'by', k);
  if n > 0 then
    res := res || jsonb_build_object(
      'person', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'employee_code', p.employee_code,
        'candidate_code', p.candidate_code, 'status', p.status, 'unit_id', p.unit_id, 'last_site', p.site,
        'site_code', p.site_code, 'left_on', p.offboarded_at, 'mine', coalesce(p.created_by = auth.uid(), false),
        'temporary', p.employee_code ~ '^TEMP[0-9]+$',
        'sent_back', (select jsonb_build_object('note', x.rejection_reason) from public.candidates x where x.id = p.id and x.status = 'rejected'
           and x.onboarding_details ->> 'hire_kind' = 'temporary' and (x.created_by = auth.uid() or public.is_admin_user())),
        'resignation_url', case when v = 'left' then p.resignation_url end,
        'id_card_url', case when v = 'left' then p.id_card_url end),
      'other_records', recs,
      'block_reason', case when v = 'blocked' then public.rehire_block_reason(p.id) end,
      'open_rehire', case when req.id is not null then jsonb_build_object('id', req.id, 'request_number', req.request_number) end);
  end if;
  return res;
end $function$;

CREATE OR REPLACE FUNCTION public.temporary_access_open(_candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.temporary_access t WHERE t.candidate_id = _candidate AND t.stopped_at IS NULL
    AND (now() AT TIME ZONE 'Asia/Kolkata') < t.ends_on + interval '36 hours') $$;
REVOKE ALL ON FUNCTION public.temporary_access_open(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.temporary_access_open(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.can_phone_login(_mobile text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    -- Super-admin allowlist (matches is_admin_user() list)
    _mobile IN ('8373914073','8373149073','8373914072')
    OR EXISTS (
      SELECT 1 FROM public.candidates c
      WHERE c.mobile = _mobile
        AND c.status IN ('active','approved')
        AND COALESCE(c.is_enabled, true) = true
        -- temporary people: only while their days run (until noon after the last day, for a night duty)
        AND (coalesce(c.employee_code, '') !~ '^TEMP[0-9]+$' OR public.temporary_access_open(c.id))
    );
$function$;

-- Accepted: TEMP ID, posting at the site and the days. A late approval keeps the number of days from today.
CREATE OR REPLACE FUNCTION public.temporary_joining_apply(_candidate uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.candidates; t jsonb; code text; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; s date; n int;
BEGIN
  SELECT * INTO c FROM public.candidates WHERE id = _candidate FOR UPDATE;
  IF NOT FOUND OR c.status <> 'pending' OR c.onboarding_details ->> 'hire_kind' IS DISTINCT FROM 'temporary' THEN
    RAISE EXCEPTION 'This temporary guard is not waiting for approval'; END IF;
  IF c.unit_id IS NULL OR c.designation_id IS NULL THEN RAISE EXCEPTION 'The client site or the role is missing. Send it back.'; END IF;
  t := c.onboarding_details -> 'temporary';
  n := least(greatest(coalesce((t ->> 'days')::int, 1), 1), 92);
  s := greatest(coalesce((t ->> 'starts_on')::date, today), today);
  code := public._next_temp_code();
  PERFORM set_config('app.approval_engine', 'on', true);
  UPDATE public.candidates SET employee_code = code, status = 'active', is_enabled = true, approved_at = now(), preferred_joining_date = s,
    onboarding_details = c.onboarding_details || jsonb_build_object('temporary', t || jsonb_build_object('code', code, 'starts_on', s, 'ends_on', s + n - 1,
      'approved_by', public.current_user_candidate_id())) WHERE id = c.id;
  PERFORM set_config('app.approval_engine', 'off', true);
  INSERT INTO public.candidate_units (candidate_id, unit_id, designation_id, shift_hours, is_primary, is_reliever, sort_order)
  VALUES (c.id, c.unit_id, c.designation_id, (t ->> 'shift_hours')::int, NOT coalesce((t ->> 'is_reliever')::boolean, false), coalesce((t ->> 'is_reliever')::boolean, false), 0)
  ON CONFLICT DO NOTHING;
  INSERT INTO public.temporary_access (candidate_id, starts_on, ends_on, updated_by) VALUES (c.id, s, s + n - 1, public.current_user_candidate_id())
  ON CONFLICT (candidate_id) DO UPDATE SET starts_on = excluded.starts_on, ends_on = excluded.ends_on, stopped_at = NULL, ending_told_on = NULL,
    updated_by = excluded.updated_by, updated_at = now();
END $$;
REVOKE ALL ON FUNCTION public.temporary_joining_apply(uuid) FROM PUBLIC, anon, authenticated;

-- Who may change the days or stop the app: the same people who approve temporary guards, and leadership.
CREATE OR REPLACE FUNCTION public.current_user_can_set_temporary_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR coalesce(public.current_user_role_key(), '') = 'leadership' OR EXISTS (
    SELECT 1 FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
     WHERE d.key = 'temporary_joining' AND s.is_active AND public.workflow_step_matches(s.id, public.current_user_candidate_id(), 'billable')) $$;
REVOKE ALL ON FUNCTION public.current_user_can_set_temporary_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_set_temporary_access() TO authenticated, service_role;

-- Ends open log ins of temporary people whose days are over, who were stopped or switched off.
CREATE OR REPLACE FUNCTION public._temporary_end_sessions(_candidate uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n int;
BEGIN
  DELETE FROM auth.sessions s USING auth.users u, public.candidates c, public.temporary_access t
   WHERE t.candidate_id = c.id AND (_candidate IS NULL OR c.id = _candidate) AND coalesce(c.employee_code, '') ~ '^TEMP[0-9]+$' AND c.mobile <> ''
     AND u.email = 'phone-' || c.mobile || '@radiantguard.local' AND s.user_id = u.id AND NOT public.can_phone_login(c.mobile);
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public._temporary_end_sessions(uuid) FROM PUBLIC, anon, authenticated;

-- Switched off by the back office: the app closes at once, not at the next round.
CREATE OR REPLACE FUNCTION public.temporary_switched_off() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN PERFORM public._temporary_end_sessions(NEW.id); RETURN NULL; END $$;
REVOKE ALL ON FUNCTION public.temporary_switched_off() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_temporary_switched_off ON public.candidates;
CREATE TRIGGER zz_temporary_switched_off AFTER UPDATE OF is_enabled, status ON public.candidates FOR EACH ROW
  WHEN (NEW.employee_code ~ '^TEMP[0-9]+$' AND (NEW.is_enabled IS FALSE OR NEW.status NOT IN ('active', 'approved')))
  EXECUTE FUNCTION public.temporary_switched_off();

-- _ends_on = new last day (also starts the app again); _ends_on NULL = stop the app now. Attendance and pay are never touched.
CREATE OR REPLACE FUNCTION public.temporary_access_set(_candidate uuid, _ends_on date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c record; r public.temporary_access; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; uid uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_can_set_temporary_access() THEN
    RAISE EXCEPTION 'Only Recruitment can change the days of a temporary guard' USING ERRCODE = '42501'; END IF;
  SELECT id, employee_code, status, is_enabled, mobile, preferred_joining_date INTO c FROM public.candidates WHERE id = _candidate FOR UPDATE;
  IF NOT FOUND OR coalesce(c.employee_code, '') !~ '^TEMP[0-9]+$' THEN RAISE EXCEPTION 'This person is not a temporary employee'; END IF;
  IF _ends_on IS NULL THEN
    UPDATE public.temporary_access SET stopped_at = now(), updated_by = public.current_user_candidate_id(), updated_at = now() WHERE candidate_id = c.id RETURNING * INTO r;
    IF r.candidate_id IS NULL THEN RAISE EXCEPTION 'This person has no app access'; END IF;
    PERFORM public._temporary_end_sessions(c.id);
  ELSE
    IF c.status NOT IN ('active', 'approved') OR NOT coalesce(c.is_enabled, true) THEN RAISE EXCEPTION 'This person is switched off'; END IF;
    IF coalesce(c.mobile, '') !~ '^[6-9]\d{9}$' THEN RAISE EXCEPTION 'Add the mobile number first: the guard logs in with it'; END IF;
    IF _ends_on < today OR _ends_on > today + 92 THEN RAISE EXCEPTION 'The last day can be today or within 3 months'; END IF;
    INSERT INTO public.temporary_access (candidate_id, starts_on, ends_on, updated_by)
    VALUES (c.id, least(coalesce(c.preferred_joining_date, today), today), _ends_on, public.current_user_candidate_id())
    ON CONFLICT (candidate_id) DO UPDATE SET ends_on = greatest(excluded.ends_on, public.temporary_access.starts_on), stopped_at = NULL, ending_told_on = NULL,
      updated_by = excluded.updated_by, updated_at = now() RETURNING * INTO r;
    uid := public.get_user_id_by_candidate_id(c.id);
    IF uid IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
      VALUES (uid, auth.uid(), 'temporary_days', 'Your duty days changed', 'Your last duty day is now ' || to_char(r.ends_on, 'DD Mon YYYY') || '.', '/admin/employee-dashboard', 'candidates', c.id::text);
    END IF;
  END IF;
  RETURN jsonb_build_object('starts_on', r.starts_on, 'ends_on', r.ends_on, 'stopped_at', r.stopped_at);
END $$;
REVOKE ALL ON FUNCTION public.temporary_access_set(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.temporary_access_set(uuid, date) TO authenticated, service_role;

-- What the temporary guard sees: the duty and nothing else. NULL = not a temporary person.
CREATE OR REPLACE FUNCTION public.my_temporary_duty() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('employee_code', c.employee_code, 'full_name', c.full_name, 'starts_on', t.starts_on, 'ends_on', t.ends_on,
      'state', CASE WHEN NOT public.temporary_access_open(c.id) OR c.status NOT IN ('active', 'approved') OR NOT coalesce(c.is_enabled, true) THEN 'ended'
        WHEN (now() AT TIME ZONE 'Asia/Kolkata')::date < t.starts_on THEN 'upcoming'
        WHEN (now() AT TIME ZONE 'Asia/Kolkata')::date > t.ends_on THEN 'last_night' ELSE 'on' END,
      'days_left', greatest(t.ends_on - (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, 0),
      'site', u.name, 'address', coalesce(nullif(u.client_address, ''), nullif(concat_ws(', ', nullif(u.billing_address1, ''), nullif(u.billing_address2, '')), '')), 'role', d.name,
      'shift_hours', coalesce((SELECT cu.shift_hours FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = c.unit_id ORDER BY cu.is_primary DESC LIMIT 1),
        -- the contract's duty length, when the role has only one
        (SELECT CASE WHEN count(DISTINCT cr.shift_hours) = 1 THEN min(cr.shift_hours) END FROM public.client_contracts cc JOIN public.contract_resources cr ON cr.contract_id = cc.id
          WHERE cc.unit_id = c.unit_id AND cc.status = 'active' AND cr.designation_id = c.designation_id)),
      'officer', (SELECT jsonb_build_object('name', o.full_name, 'mobile', o.mobile) FROM public.candidates o WHERE o.id = c.reports_to AND o.status IN ('active', 'approved')))
    FROM public.candidates c LEFT JOIN public.temporary_access t ON t.candidate_id = c.id
    LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.designations d ON d.id = c.designation_id
   WHERE c.id = public.current_user_candidate_id() AND coalesce(c.employee_code, '') ~ '^TEMP[0-9]+$' $$;
REVOKE ALL ON FUNCTION public.my_temporary_duty() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_temporary_duty() TO authenticated, service_role;

-- A temporary guard can start a duty only on the chosen days (ending a duty already started always works).
CREATE OR REPLACE FUNCTION public.temporary_punch_days() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; t record; c record;
BEGIN
  SELECT x.employee_code, x.status, x.is_enabled INTO c FROM public.candidates x WHERE x.id = NEW.candidate_id;
  IF auth.uid() IS NULL OR coalesce(c.employee_code, '') !~ '^TEMP[0-9]+$' THEN RETURN NEW; END IF;
  IF c.status NOT IN ('active', 'approved') OR NOT coalesce(c.is_enabled, true) THEN RAISE EXCEPTION 'Your app access is switched off. Please call your field officer.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.temporary_access x WHERE x.candidate_id = NEW.candidate_id;
  IF NOT FOUND OR t.stopped_at IS NOT NULL OR today > t.ends_on THEN RAISE EXCEPTION 'Your temporary duty days are over. Please call your field officer.' USING ERRCODE = '42501'; END IF;
  IF today < t.starts_on THEN RAISE EXCEPTION 'Your duty starts on %.', to_char(t.starts_on, 'DD Mon YYYY') USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.temporary_punch_days() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a000_temporary_punch_days ON public.self_attendance_punches;
CREATE TRIGGER a000_temporary_punch_days BEFORE INSERT ON public.self_attendance_punches FOR EACH ROW EXECUTE FUNCTION public.temporary_punch_days();

-- Every 10 minutes: end log ins that are over; from 9 am tell the officer and Recruitment one day before the last day.
CREATE OR REPLACE FUNCTION public.temporary_access_tick() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n int; told int := 0; r record; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  n := public._temporary_end_sessions();
  IF extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata') >= 9 THEN
    FOR r IN SELECT t.candidate_id, t.ends_on, c.full_name, c.employee_code, c.created_by, u.name AS site
        FROM public.temporary_access t JOIN public.candidates c ON c.id = t.candidate_id LEFT JOIN public.units u ON u.id = c.unit_id
       WHERE t.stopped_at IS NULL AND t.ending_told_on IS DISTINCT FROM t.ends_on AND t.ends_on BETWEEN today AND today + 1
         AND c.employee_code ~ '^TEMP[0-9]+$' AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
       FOR UPDATE OF t LOOP
      INSERT INTO public.notifications(user_id, type, title, message, link, entity_type, entity_id)
      SELECT x.uid, 'temporary_ending', 'Temporary duty ends ' || CASE WHEN r.ends_on = today THEN 'today' ELSE 'tomorrow' END,
        r.full_name || ' (' || r.employee_code || ')' || coalesce(' at ' || r.site, '') || '. Add days or make the guard permanent if needed.',
        '/admin/employees?review=' || r.candidate_id, 'candidates', r.candidate_id::text
        FROM (SELECT r.created_by AS uid UNION SELECT public.document_reviewer_user_ids_for(r.candidate_id)) x WHERE x.uid IS NOT NULL;
      UPDATE public.temporary_access SET ending_told_on = r.ends_on WHERE candidate_id = r.candidate_id;
      told := told + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('sessions_ended', n, 'told', told);
END $$;
REVOKE ALL ON FUNCTION public.temporary_access_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.temporary_access_tick() TO service_role;

-- ---------------------------------------------------------------- documents: what is asked from a temporary guard, one-week requests
ALTER TABLE public.employee_document_policies DROP CONSTRAINT IF EXISTS employee_document_policies_purpose_check;
ALTER TABLE public.employee_document_policies ADD CONSTRAINT employee_document_policies_purpose_check CHECK (purpose IN ('onboarding', 'temporary', 'rehire', 'offboarding'));
INSERT INTO public.employee_document_policies (purpose, required_keys, required_details, deadline_days, owner_candidate_id)
SELECT 'temporary', '{photo,aadhaar_front,aadhaar_back}', '{aadhaar_number,mobile,present_address,bank_account,bank_ifsc}', 7,
       (SELECT owner_candidate_id FROM public.employee_document_policies WHERE purpose = 'onboarding')
 WHERE NOT EXISTS (SELECT 1 FROM public.employee_document_policies WHERE purpose = 'temporary');

CREATE TABLE IF NOT EXISTS public.document_requests (
  candidate_id uuid PRIMARY KEY REFERENCES public.candidates(id) ON DELETE CASCADE,
  due_on date NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT now(),
  asked_by uuid,
  times integer NOT NULL DEFAULT 1);
ALTER TABLE public.document_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_requests FROM anon, authenticated;
GRANT ALL ON public.document_requests TO service_role;

CREATE OR REPLACE FUNCTION public._document_followup_pending_rows(p_candidate uuid)
 RETURNS TABLE(id uuid, rec_id uuid, full_name text, code text, purpose text, start_date text, missing text[], missing_details text[], due date, overdue boolean, active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with pol as (select p.purpose, p.required_keys, p.required_details, p.deadline_days from employee_document_policies p),
  today as (select (now() at time zone 'Asia/Kolkata')::date d),
  emp as (select * from public.document_followup_employees_for(p_candidate) e),
  rec_link as (
    select distinct on (r.employee_candidate_id) r.employee_candidate_id, r.id, r.onboarded_at
    from rec_candidates r where r.employee_candidate_id is not null and (p_candidate is null or r.employee_candidate_id=p_candidate) order by r.employee_candidate_id, r.created_at desc),
  rec_ev as (
    select x.rid, array_agg(x.k) ks from (
      select rc.rec_candidate_id rid, rc.document_key k from employee_document_receipts rc where rc.rec_candidate_id is not null and rc.review_status <> 'rejected'
        and (p_candidate is null or rc.rec_candidate_id in (select rl0.id from rec_link rl0))
      union all
      select d.candidate_id, case d.category when '10th_certificate' then 'tenth' when '12th_certificate' then 'twelfth'
        when 'graduation_certificate' then 'graduation' when 'salary_slip' then 'salary_slip' when 'resignation_letter' then 'resignation'
        when 'relieving_letter' then 'relieving' when 'experience_letter' then 'experience' end
      from rec_candidate_documents d where d.file_path is not null and d.file_path<>''
        and (p_candidate is null or d.candidate_id in (select rl1.id from rec_link rl1))
    ) x where x.k is not null group by x.rid),
  emp_ev as (select rc.candidate_id cid, array_agg(rc.document_key) || case when bool_or(rc.document_key='signed_resignation') then array['resignation'] else '{}'::text[] end ks from employee_document_receipts rc where rc.candidate_id is not null and rc.review_status <> 'rejected' and (p_candidate is null or rc.candidate_id=p_candidate) group by rc.candidate_id),
  emp_det as (
    select c.id cid, array_remove(array[
      case when coalesce(c.aadhaar_number,'')<>'' then 'aadhaar_number' end,
      case when coalesce(c.pan_number,'')<>'' then 'pan_number' end,
      case when coalesce(c.bank_account_number,'')<>'' then 'bank_account' end,
      case when coalesce(c.bank_ifsc,'')<>'' then 'bank_ifsc' end,
      case when coalesce(c.bank_name,'')<>'' then 'bank_name' end,
      case when c.date_of_birth is not null then 'date_of_birth' end,
      case when coalesce(c.mobile,'')<>'' then 'mobile' end,
      case when coalesce(c.present_address1,'')<>'' then 'present_address' end,
      case when coalesce(c.permanent_address1,'')<>'' then 'permanent_address' end,
      case when coalesce(c.emergency_contact_mobile,'')<>'' then 'emergency_contact' end,
      case when coalesce(c.offboarding_details->>'date_of_last_working','')<>'' then 'last_working_date' end,
      case when coalesce(c.offboarding_details->>'reason_text','')<>'' then 'exit_reason' end
    ]::text[], null) ks
    from candidates c where c.id in (select e.id from emp e)),
  rh as (
    select distinct on (pid) pid, r.status, r.new_candidate_id, r.previous_candidate_id, r.created_at, r.resignation_url, r.id_card_url
    from rehire_requests r, lateral (values (r.previous_candidate_id),(r.new_candidate_id)) v(pid)
    where pid is not null and (p_candidate is null or pid=p_candidate) order by pid, r.created_at desc),
  people as (
    select e.id, rl.id rec_id, e.full_name, e.code, case when e.code ~ '^TEMP[0-9]+$' then 'temporary' else 'onboarding' end::text purpose, coalesce(e.start_date, rl.onboarded_at::text) st,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}') ev, coalesce(dt.ks,'{}') det, e.active act
    from emp e left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where e.active
    union all
    select e.id, null, e.full_name, e.code, 'offboarding', e.exit_date,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}'), coalesce(dt.ks,'{}'), e.active
    from emp e left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where e.exit_pending
    union all
    select e.id, null, e.full_name, e.code, 'rehire', h.created_at::text,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}')
        || case when coalesce(h.resignation_url,'')<>'' then array['resignation'] else '{}'::text[] end
        || case when coalesce(h.id_card_url,'')<>'' then array['id_card'] else '{}'::text[] end, coalesce(dt.ks,'{}'), e.active
    from emp e join rh h on h.pid=e.id left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where coalesce(h.status,'') not in ('rejected','cancelled') and e.id = coalesce(h.new_candidate_id, h.previous_candidate_id)
    union all
    select r.id, r.id, r.full_name, coalesce(r.code,''), 'onboarding', nullif(r.offer->>'joining_date',''), coalesce(re.ks,'{}'),
      case when coalesce(r.mobile,'')<>'' then array['mobile'] else '{}'::text[] end, true
    from rec_candidates r left join rec_ev re on re.rid=r.id
    where p_candidate is null and r.employee_candidate_id is null and coalesce(r.stage,'') not in ('rejected','withdrawn')
  ),
  scored as (
    select p.*, array(select k from unnest(pol.required_keys) k where not (k = any(p.ev))) miss,
      array(select k from unnest(pol.required_details) k where not (k = any(p.det))
        and (p.rec_id is distinct from p.id or k='mobile')) mdet,
      -- a request from HR gives a fresh week; it never shortens the normal date. A temporary guard's app closes on the last day.
      least(case when p.purpose='temporary' then ta.ends_on end, greatest(case when p.st ~ '^\d{4}-\d{2}-\d{2}' then left(p.st,10)::date + pol.deadline_days end,
        case when p.purpose <> 'offboarding' then dr.due_on end)) dd
    from people p join pol on pol.purpose=p.purpose left join public.document_requests dr on dr.candidate_id=p.id
      left join public.temporary_access ta on ta.candidate_id=p.id
  )
  select s.id, s.rec_id, s.full_name, s.code, s.purpose, s.st, s.miss, s.mdet, s.dd, (s.dd is not null and s.dd < (select d from today)), s.act
  from scored s where cardinality(s.miss) > 0 or cardinality(s.mdet) > 0;
  return query
  select c.id, null::uuid, c.full_name, coalesce(c.employee_code,c.candidate_code,''),
    case when d.rendered_body::jsonb->>'kind' in ('resignation','termination','experience','relieving') then 'offboarding' else 'onboarding' end,
    d.issued_at::text, array['signed_'||(d.rendered_body::jsonb->>'kind')], '{}'::text[],
    (d.issued_at at time zone 'Asia/Kolkata')::date + coalesce(pol.deadline_days,10),
    (d.issued_at at time zone 'Asia/Kolkata')::date + coalesce(pol.deadline_days,10) < (now() at time zone 'Asia/Kolkata')::date,
    c.status is distinct from 'inactive' and c.is_enabled is distinct from false
  from employee_signed_documents d join candidates c on c.id=d.candidate_id
  left join employee_document_policies pol on pol.purpose=case when d.rendered_body::jsonb->>'kind' in ('resignation','termination','experience','relieving') then 'offboarding' else 'onboarding' end
  where d.issued_at is not null and (p_candidate is null or c.id=p_candidate)
    and not exists(select 1 from employee_document_receipts r where r.letter_copy_id=d.id and r.candidate_id=c.id and r.review_status <> 'rejected');
end $function$;

CREATE OR REPLACE FUNCTION public.document_followup_list(p_type text, p_purpose text, p_overdue boolean, p_words text[], p_offset integer, p_limit integer, p_status text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE res jsonb; v_side text;
BEGIN
  -- "complete": working people with nothing left to send (green in the list).
  IF p_status = 'complete' THEN
    IF NOT public.current_user_can_recruit() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
    v_side := public.current_user_hiring_side();
    WITH left_ AS MATERIALIZED (SELECT DISTINCT p.id FROM public.document_followup_pending() p WHERE p.active),
    f AS (SELECT c.id, NULL::uuid AS rec_id, c.full_name, coalesce(c.employee_code, '') AS code, CASE WHEN c.employee_code ~ '^TEMP[0-9]+$' THEN 'temporary' ELSE 'onboarding' END AS purpose,
        c.preferred_joining_date::text AS start_date, '{}'::text[] AS missing, '{}'::text[] AS missing_details, NULL::date AS due, false AS overdue, true AS active
      FROM public.candidates c
      WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true) AND NOT EXISTS (SELECT 1 FROM left_ l WHERE l.id = c.id)
        AND (v_side IS NULL OR (CASE WHEN c.non_billable THEN 'non_billable' ELSE 'billable' END) = v_side)
        AND (p_from IS NULL OR c.preferred_joining_date >= p_from) AND (p_to IS NULL OR c.preferred_joining_date <= p_to)
        AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p_words, '{}')) w WHERE w <> '' AND position(lower(w) IN lower(coalesce(c.full_name, '') || ' ' || coalesce(c.employee_code, ''))) = 0))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM f), 'rows', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM
      (SELECT * FROM f ORDER BY full_name, id OFFSET greatest(p_offset, 0) LIMIT least(greatest(p_limit, 1), 100)) x), '[]'::jsonb)) INTO res;
  ELSE
with f as (
    select p.* from public.document_followup_pending() p
    where (p_type is null or p_type = any(p.missing) or p_type = any(p.missing_details))
      and (p_purpose is null or p.purpose = p_purpose)
      and (coalesce(p_status,'all')='all' or (p_status='exits' and p.purpose='offboarding') or (p_status in ('active','inactive') and (p_status='active') = p.active))
      and (p_from is null or left(p.start_date,10) >= p_from::text)
      and (p_to is null or left(p.start_date,10) <= p_to::text)
      and (not coalesce(p_overdue,false) or p.overdue)
      and not exists (select 1 from unnest(coalesce(p_words,'{}')) w where w<>'' and position(lower(w) in lower(coalesce(p.full_name,'')||' '||coalesce(p.code,'')))=0)
  )
    select jsonb_build_object('total',(select count(*) from f),
    'rows',coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by overdue desc,due nulls last,full_name,id,purpose offset greatest(p_offset,0) limit least(greatest(p_limit,1),100)) x),'[]'::jsonb)) INTO res;
  END IF;
  -- For the people on this page: what is asked, what waits for a check, and when they were last asked.
  RETURN res || jsonb_build_object('rows', coalesce((SELECT jsonb_agg(r.v || jsonb_build_object(
      'required', to_jsonb(pol.required_keys), 'required_details', to_jsonb(pol.required_details),
      'to_check', (SELECT count(*) FROM public.employee_document_receipts e WHERE e.candidate_id = (r.v ->> 'id')::uuid AND e.review_status = 'submitted')
        + (SELECT count(*) FROM public.employee_detail_submissions e WHERE e.candidate_id = (r.v ->> 'id')::uuid AND e.status = 'submitted'),
      'asked_at', q.asked_at) ORDER BY r.o)
    FROM jsonb_array_elements(res -> 'rows') WITH ORDINALITY r(v, o)
    LEFT JOIN public.employee_document_policies pol ON pol.purpose = r.v ->> 'purpose'
    LEFT JOIN public.document_requests q ON q.candidate_id = (r.v ->> 'id')::uuid), '[]'::jsonb));
END $function$;


-- One person or many: a fresh week, a notice in the app and an alarm on the phone. Asking again inside the week keeps the date.
CREATE OR REPLACE FUNCTION public._document_request_send(_people uuid[], _by uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; res jsonb;
BEGIN
  INSERT INTO public.document_requests AS q (candidate_id, due_on, asked_by) SELECT x, today + 7, _by FROM unnest(_people) x
  ON CONFLICT (candidate_id) DO UPDATE SET due_on = CASE WHEN q.due_on >= today THEN q.due_on ELSE excluded.due_on END, asked_at = now(), asked_by = excluded.asked_by, times = q.times + 1;
  WITH who AS (SELECT DISTINCT ON (u.id) u.id AS uid, q.candidate_id, q.due_on FROM public.document_requests q JOIN public.candidates c ON c.id = q.candidate_id
      JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local' WHERE q.candidate_id = ANY (_people) AND c.mobile <> ''),
  n AS (INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT uid, _by, 'document_followup', 'Fill your documents and details', 'Please send your pending documents and details by ' || to_char(due_on, 'DD Mon YYYY') || '. Open Radiant and tap Documents.',
      '/admin/profile', 'candidates', candidate_id::text FROM who RETURNING 1),
  p AS (INSERT INTO public.presence_check_pushes(user_id, title, body, link, alarm)
    SELECT uid, 'Fill your documents and details', 'Please send them by ' || to_char(due_on, 'DD Mon YYYY') || '. Tap to open.', '/admin/profile', true
      FROM who WHERE EXISTS (SELECT 1 FROM public.device_push_tokens d WHERE d.user_id = who.uid) RETURNING 1)
  SELECT jsonb_build_object('people', cardinality(_people), 'in_app', (SELECT count(*) FROM n), 'phones', (SELECT count(*) FROM p)) INTO res;
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public._document_request_send(uuid[], uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_document_followup(p_candidate uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE side text; r jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_module_access('recruitment', 'edit') OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Not allowed' USING errcode = '42501'; END IF;
  side := public.current_user_hiring_side();
  IF side IS NOT NULL AND public.hiring_side_of(p_candidate) IS DISTINCT FROM side THEN RAISE EXCEPTION 'The other recruitment side follows this person' USING errcode = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_followup_pending_for(p_candidate)) THEN RETURN jsonb_build_object('status', 'complete'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('document-reminder-' || p_candidate::text));
  IF EXISTS (SELECT 1 FROM public.document_requests q WHERE q.candidate_id = p_candidate AND q.asked_at > now() - interval '4 hours') THEN RETURN jsonb_build_object('status', 'already_sent'); END IF;
  r := public._document_request_send(ARRAY[p_candidate], auth.uid());
  RETURN r || jsonb_build_object('status', CASE WHEN (r ->> 'in_app')::int = 0 THEN 'no_account' ELSE 'sent' END,
    'due_on', (SELECT q.due_on FROM public.document_requests q WHERE q.candidate_id = p_candidate));
END $$;

-- Everyone on my side at once. _send false = only the numbers, nothing is sent. People asked in the last day are skipped.
CREATE OR REPLACE FUNCTION public.document_request_everyone(_send boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_module_access('recruitment', 'edit') OR NOT public.current_user_can_review_documents() OR NOT public.guard_absence_access_allowed() THEN
    RAISE EXCEPTION 'Not allowed' USING errcode = '42501'; END IF;
  IF _send THEN PERFORM pg_advisory_xact_lock(hashtext('document-request-everyone')); END IF;
  SELECT coalesce(array_agg(DISTINCT p.id), '{}') INTO ids FROM public.document_followup_pending() p JOIN public.candidates c ON c.id = p.id
   WHERE p.active AND p.purpose <> 'offboarding' AND NOT EXISTS (SELECT 1 FROM public.document_requests q WHERE q.candidate_id = p.id AND q.asked_at > now() - interval '20 hours');
  IF _send THEN RETURN public._document_request_send(ids, auth.uid()) || jsonb_build_object('sent', true); END IF;
  RETURN (SELECT jsonb_build_object('people', cardinality(ids), 'in_app', count(DISTINCT u.id), 'phones', count(DISTINCT u.id) FILTER (WHERE EXISTS (SELECT 1 FROM public.device_push_tokens d WHERE d.user_id = u.id)), 'sent', false)
    FROM public.candidates c JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local' WHERE c.id = ANY (ids) AND c.mobile <> '');
END $$;
REVOKE ALL ON FUNCTION public.document_request_everyone(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.document_request_everyone(boolean) TO authenticated, service_role;

SELECT cron.schedule('temporary-access-tick', '*/10 * * * *', 'select public.temporary_access_tick()');
DELETE FROM public.rpc_cache WHERE key LIKE 'document_followup_%';
NOTIFY pgrst, 'reload schema';
