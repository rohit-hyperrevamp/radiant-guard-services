-- Configurable approvals for hiring (Workflow Manager decides who approves, step by step).
--
--  1. A workflow step's approvers can be roles (one or many), designations, departments or named
--     people. People / departments / designations, when set, replace the role (as before).
--  2. Recruitment offers ("recruitment_onboarding") and new joiners added by field officers / HR
--     ("employee_onboarding") run through the shared approval engine (approval_requests):
--     each step notifies its approvers, nobody approves their own request, the final step completes
--     the hire. Default chains: offer → HR Head → Leadership; joiner → HR (roles that approve today).
--  3. Pending work is visible: pending_overview() lists what waits on whom (leadership sees all,
--     recruiters see hiring, everyone sees their own), and nudges re-notify the people it waits on.
--  4. Non-billable (internal) staff can only be added by people with the employees::non_billable
--     switch (HR / leadership by default); field officers add billable guards. Others refer people
--     to open positions instead (rec_refer_candidate).
--  5. Recruitment hires take billable / non-billable from the opening.
BEGIN;

-- 1 ── approver types --------------------------------------------------------------------------
ALTER TABLE public.workflow_steps
  ADD COLUMN IF NOT EXISTS approver_role_keys text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS approver_designation_ids uuid[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.workflow_step_matches(_step_id uuid, _candidate uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workflow_steps s JOIN public.candidates c ON c.id = _candidate
    WHERE s.id = _step_id AND s.is_active AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) AND
      CASE WHEN s.approver_candidate_id IS NOT NULL OR cardinality(s.approver_candidate_ids) > 0
             OR s.approver_department_id IS NOT NULL OR cardinality(s.approver_designation_ids) > 0
        THEN c.id = s.approver_candidate_id OR c.id = ANY (s.approver_candidate_ids)
          OR c.department_id = s.approver_department_id OR c.designation_id = ANY (s.approver_designation_ids)
        ELSE (coalesce(s.approver_role_key,'') <> '' AND c.role_key = s.approver_role_key)
          OR c.role_key = ANY (s.approver_role_keys) END);
$$;

-- Names of the people a step waits on (for "waiting on …" and nudges).
CREATE OR REPLACE FUNCTION public.workflow_step_approver_ids(_workflow_key text, _step_order int)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
  JOIN public.candidates c ON public.workflow_step_matches(s.id, c.id)
  WHERE d.key = _workflow_key AND s.step_order = _step_order AND s.is_active;
$$;

-- Logins of everyone Access Control gives a module (evaluated as each person; caller identity restored).
CREATE OR REPLACE FUNCTION public.user_ids_with_module_access(_module text, _action text DEFAULT 'view')
RETURNS TABLE(user_id uuid) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE saved text := current_setting('request.jwt.claims', true); r record; ok boolean; out uuid[] := '{}';
BEGIN
  FOR r IN SELECT DISTINCT ON (u.id) u.id, u.email FROM auth.users u
           JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
           WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated', 'email', r.email)::text, true);
    BEGIN ok := public.current_user_module_access(_module, _action); EXCEPTION WHEN others THEN ok := false; END;
    IF ok THEN out := out || r.id; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(saved, ''), true);
  RETURN QUERY SELECT unnest(out);
END $$;
REVOKE ALL ON FUNCTION public.user_ids_with_module_access(text, text) FROM PUBLIC, anon, authenticated;

-- 2 ── workflows and default chains ---------------------------------------------------------------
INSERT INTO public.workflow_definitions(key, name, description, entity_type, route_path, is_active)
VALUES ('employee_onboarding', 'New joiner approval',
        'A new joiner added by a field officer or HR is approved step by step before joining.',
        'candidate', '/admin/hr/joiners', true)
ON CONFLICT (key) DO NOTHING;
UPDATE public.workflow_definitions SET route_path = '/admin/approvals',
  description = 'An offer from Recruitment is approved step by step; the last approval creates the employee.'
WHERE key = 'recruitment_onboarding';

-- Offer chain: HR Head (existing step) → Leadership (new, last).
UPDATE public.workflow_steps s SET name = 'HR Head review', description = 'Check the offer and salary.', action_label = 'Approve'
FROM public.workflow_definitions d WHERE d.id = s.workflow_id AND d.key = 'recruitment_onboarding' AND s.key = 'hr_head_onboard';
INSERT INTO public.workflow_steps(workflow_id, step_order, key, name, description, approver_role_key, action_label, is_active)
SELECT d.id, 2, 'leadership_final', 'Leadership final approval', 'Final approval; the employee ID is created.', 'leadership', 'Approve & onboard', true
FROM public.workflow_definitions d WHERE d.key = 'recruitment_onboarding'
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id AND s.key = 'leadership_final');

-- Joiner chain: the roles that approve joiners today (Access Control employees::approvals).
INSERT INTO public.workflow_steps(workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label, is_active)
SELECT d.id, 1, 'hr_review', 'HR approval', 'Check the joiner''s details and documents.', '',
       ARRAY(SELECT DISTINCT rp.role_key FROM public.role_permissions rp
             WHERE rp.module_key = 'employees' AND rp.sub_module_key = 'approvals' AND rp.can_approve
               AND rp.role_key NOT IN ('admin','super_admin')),
       'Approve', true
FROM public.workflow_definitions d WHERE d.key = 'employee_onboarding'
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

-- 3 ── engine: links, reject hook, final step for joiners ----------------------------------------
CREATE OR REPLACE FUNCTION public.approval_link(_req public.approval_requests)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE _req.workflow_key
    WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || _req.entity_id
    ELSE '/admin/approvals?request=' || _req.id END;
$$;

CREATE OR REPLACE FUNCTION public.approval_notify(_candidate uuid, _req approval_requests, _title text, _msg text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _uid uuid := public.get_user_id_by_candidate(_candidate);
BEGIN
  IF _uid IS NULL OR _uid IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  INSERT INTO public.notifications(id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
  VALUES (gen_random_uuid(), _uid, auth.uid(), 'approval:' || _req.workflow_key, _title, coalesce(_msg,''),
          public.approval_link(_req), 'approval_request', _req.id::text);
END $$;

CREATE OR REPLACE FUNCTION public.approval_on_reject(_req public.approval_requests, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
  ELSIF _req.workflow_key = 'employee_onboarding' THEN
    PERFORM set_config('app.approval_engine', 'on', true);
    UPDATE public.candidates SET status = 'rejected', rejection_reason = coalesce(nullif(_note,''), 'Sent back')
    WHERE id = _req.entity_id AND status = 'pending';
    PERFORM set_config('app.approval_engine', 'off', true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.approval_decide(_id uuid, _decision text, _note text DEFAULT ''::text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.approval_requests; me uuid := public.current_user_candidate_id(); s record; nxt int; sa boolean;
BEGIN
  SELECT * INTO r FROM public.approval_requests WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'This request is already %', r.status; END IF;
  sa := public.is_admin_user() OR COALESCE(public.current_user_role_key(),'') IN ('super_admin','admin');
  IF _decision = 'cancel' THEN
    IF r.requested_by IS DISTINCT FROM me AND NOT sa THEN RAISE EXCEPTION 'Only the requester can withdraw this'; END IF;
    UPDATE public.approval_requests SET status='cancelled', decided_by=me, decision_note=coalesce(_note,''), decided_at=now(), updated_at=now() WHERE id=_id RETURNING * INTO r;
    INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (_id, me, r.current_step, 'cancelled', coalesce(_note,''));
    PERFORM public.approval_on_reject(r, coalesce(nullif(_note,''), 'Withdrawn'));
    RETURN 'cancelled';
  END IF;
  SELECT st.* INTO s FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
   WHERE d.key = r.workflow_key AND st.step_order = r.current_step LIMIT 1;
  IF NOT (sa OR (s.id IS NOT NULL AND public.workflow_step_matches(s.id, me))) THEN
    RAISE EXCEPTION 'You are not an approver for this step' USING ERRCODE='42501';
  END IF;
  IF r.requested_by = me AND NOT sa THEN RAISE EXCEPTION 'You cannot approve your own request'; END IF;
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
END $$;

-- Recruitment offer, final approval: create the employee.
CREATE OR REPLACE FUNCTION public.rec_onboard_do(_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
declare r record; c record; prev record; o jsonb; d jsonb; _new uuid; _code text; _doj date; _live boolean; _nb boolean; mgr uuid; who text;
begin
  select * into r from public.rec_onboarding_requests where id = _request_id for update;
  if not found or r.status <> 'pending' then raise exception 'Request is not pending'; end if;
  select * into c from public.rec_candidates where id = r.candidate_id for update;
  o := r.offer; d := coalesce(c.employee_details, '{}'::jsonb);
  select x.full_name, x.employee_code, x.status, x.no_hire into prev from public.candidates x
   where (coalesce(c.mobile, '') <> '' and x.mobile = c.mobile)
      or (coalesce(d->>'aadhaar_number','') <> '' and x.aadhaar_number = d->>'aadhaar_number')
   order by x.created_at desc limit 1;
  if found then
    if prev.no_hire then
      raise exception '% (employee %) is blacklisted (Do not rehire) and cannot be onboarded again.', prev.full_name, coalesce(prev.employee_code, '-');
    elsif prev.status = 'inactive' then
      raise exception '% is a former employee (%). Bring them back through Rehire instead of onboarding a new ID.', prev.full_name, coalesce(prev.employee_code, '-');
    else
      raise exception 'An employee with this mobile or Aadhaar already exists: % (%).', prev.full_name, coalesce(prev.employee_code, '-');
    end if;
  end if;
  _doj := nullif(o->>'joining_date','')::date;
  _live := _doj is null or _doj <= (now() at time zone 'Asia/Kolkata')::date;
  select coalesce(op.billing_class, 'non_billable') <> 'billable' into _nb from public.rec_openings op where op.id = c.opening_id;
  _nb := coalesce(_nb, true);
  insert into public.candidates(full_name, mobile, email, designation_id, department_id, unit_id, reports_to,
      preferred_joining_date, non_billable, status, role_key, is_enabled, onboarding_details,
      date_of_birth, gender, marital_status, religion, caste_category, alt_mobile,
      aadhaar_number, pan_number,
      permanent_address1, permanent_address2, permanent_landmark, permanent_city, permanent_district, permanent_state, permanent_pincode, permanent_country,
      same_as_permanent, present_address1, present_address2, present_landmark, present_city, present_district, present_state, present_pincode, present_country,
      bank_account_holder, bank_account_number, bank_ifsc, bank_name, bank_branch, bank_account_type,
      emergency_contact_name, emergency_contact_relation, emergency_contact_mobile,
      compliance, physical_health, other_info)
  values (c.full_name, coalesce(c.mobile, ''), coalesce(c.email, ''),
      nullif(o->>'designation_id','')::uuid, nullif(o->>'department_id','')::uuid,
      coalesce(nullif(o->>'unit_id','')::uuid, (select u.id from public.units u where upper(u.code) = 'NOMANS' limit 1)),
      nullif(o->>'reports_to','')::uuid, _doj,
      _nb, 'approved', coalesce(o->>'role_key',''), _live,
      jsonb_build_object('recruitment', jsonb_build_object('rec_candidate_id', c.id, 'code', c.code, 'offer', o,
        'activation', case when _live then 'done' else 'scheduled' end)),
      nullif(d->>'date_of_birth','')::date, coalesce(d->>'gender',''), coalesce(d->>'marital_status',''), coalesce(d->>'religion',''), coalesce(d->>'caste_category',''), coalesce(d->>'alt_mobile',''),
      nullif(d->>'aadhaar_number',''), upper(nullif(d->>'pan_number','')),
      coalesce(d->>'permanent_address1',''), coalesce(d->>'permanent_address2',''), coalesce(d->>'permanent_landmark',''), coalesce(d->>'permanent_city',''), coalesce(d->>'permanent_district',''), coalesce(d->>'permanent_state',''), coalesce(d->>'permanent_pincode',''), coalesce(nullif(d->>'permanent_country',''), 'India'),
      coalesce((d->>'same_as_permanent')::boolean, true),
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address1','') else coalesce(d->>'present_address1','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address2','') else coalesce(d->>'present_address2','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_landmark','') else coalesce(d->>'present_landmark','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_city','') else coalesce(d->>'present_city','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_district','') else coalesce(d->>'present_district','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_state','') else coalesce(d->>'present_state','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_pincode','') else coalesce(d->>'present_pincode','') end,
      'India',
      coalesce(nullif(d->>'bank_account_holder',''), c.full_name), coalesce(d->>'bank_account_number',''), upper(coalesce(d->>'bank_ifsc','')), coalesce(d->>'bank_name',''), coalesce(d->>'bank_branch',''), coalesce(nullif(d->>'bank_account_type',''), 'Savings'),
      coalesce(d->>'emergency_contact_name',''), coalesce(d->>'emergency_contact_relation',''), coalesce(d->>'emergency_contact_mobile',''),
      jsonb_strip_nulls(jsonb_build_object('uan', nullif(d->>'uan',''), 'esic_number', nullif(d->>'esic_number',''))),
      jsonb_strip_nulls(jsonb_build_object('blood_group', nullif(d->>'blood_group',''))),
      jsonb_strip_nulls(jsonb_build_object('father_name', nullif(d->>'father_name',''), 'mother_name', nullif(d->>'mother_name',''), 'spouse_name', nullif(d->>'spouse_name',''))))
  returning id, employee_code into _new, _code;
  insert into public.candidate_units(candidate_id, unit_id, is_primary)
  select _new, x.unit_id, true from public.candidates x
   where x.id = _new and x.unit_id is not null
     and not exists (select 1 from public.candidate_units cu where cu.candidate_id = _new and cu.unit_id = x.unit_id);
  if nullif(o->>'reports_to','') is not null then
    insert into public.candidate_reporting_managers(candidate_id, manager_id, unit_id, is_primary, source)
    select _new, (o->>'reports_to')::uuid, x.unit_id, true, 'recruitment' from public.candidates x where x.id = _new
    on conflict (candidate_id, manager_id) do update set is_primary = true, source = 'recruitment';
  end if;
  update public.rec_onboarding_requests set status = 'onboarded', decided_by = auth.uid(), decided_at = now(), employee_candidate_id = _new where id = r.id;
  update public.rec_candidates set stage = 'onboarded', employee_candidate_id = _new, onboarded_at = now() where id = c.id;
  insert into public.rec_events(candidate_id, event, details)
  values (c.id, 'onboarded', 'Employee ID ' || _code || case when _live then ' · live now' else ' · goes live on ' || to_char(_doj, 'DD Mon YYYY') end);
  -- New team member: the person's reporting managers and the recruiter who sent the offer.
  who := c.full_name || ' (employee ' || _code || ') ' || case when _live then 'has joined' else 'joins on ' || to_char(_doj, 'DD Mon YYYY') end;
  for mgr in select distinct x from (
      select (o->>'reports_to')::uuid x where nullif(o->>'reports_to','') is not null
      union select crm.manager_id from public.candidate_reporting_managers crm where crm.candidate_id = _new) m loop
    perform public.rec_notify(public.get_user_id_by_candidate_id(mgr), 'new_team_member', 'New team member · ' || c.full_name,
      who || '.', '/admin/candidates/' || _new || '/details', _new);
  end loop;
  perform public.rec_notify(r.requested_by, 'recruitment', 'Onboarded · ' || c.full_name,
    who || '. Set up the salary next.', '/admin/employees?tab=employee&edit=' || _new, _new);
  return _code;
end; $function$;
REVOKE ALL ON FUNCTION public.rec_onboard_do(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approval_apply(_req approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE k text; sets text[] := '{}'; newv jsonb := '{}'::jsonb;
BEGIN
  IF _req.workflow_key = 'employee_sensitive_change' THEN
    FOR k IN SELECT jsonb_object_keys(_req.payload -> 'changes') LOOP
      IF k = ANY (public.sensitive_employee_fields()) THEN
        newv := newv || jsonb_build_object(k, _req.payload -> 'changes' -> k -> 'to');
        sets := sets || format('%I = (jsonb_populate_record(NULL::public.candidates, $1)).%I', k, k);
      END IF;
    END LOOP;
    IF cardinality(sets) > 0 THEN
      PERFORM set_config('app.approved_change', 'on', true);
      EXECUTE 'UPDATE public.candidates SET ' || array_to_string(sets, ', ') || ' WHERE id = $2' USING newv, _req.entity_id;
      PERFORM set_config('app.approved_change', 'off', true);
    END IF;
  ELSIF _req.workflow_key = 'recruitment_onboarding' THEN
    PERFORM public.rec_onboard_do(_req.entity_id);
  END IF;
END $$;

-- Offers enter the chain as soon as the recruiter sends them.
CREATE OR REPLACE FUNCTION public.rec_onboarding_request_start_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE nm text;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  SELECT c.full_name || coalesce(' · ' || op.title, '') INTO nm FROM public.rec_candidates c
    LEFT JOIN public.rec_openings op ON op.id = c.opening_id WHERE c.id = NEW.candidate_id;
  PERFORM public.approval_create('recruitment_onboarding', 'rec_onboarding', NEW.id, 'Onboard ' || coalesce(nm, 'candidate'),
    jsonb_build_object('rec_candidate_id', NEW.candidate_id, 'offer', NEW.offer), coalesce(NEW.offer->>'notes', ''));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_rec_onboarding_request_approval ON public.rec_onboarding_requests;
CREATE TRIGGER zz_rec_onboarding_request_approval AFTER INSERT ON public.rec_onboarding_requests
  FOR EACH ROW EXECUTE FUNCTION public.rec_onboarding_request_start_approval();

-- Old entry points stay working (rolling deploys): they act on the request's approval.
CREATE OR REPLACE FUNCTION public.rec_onboard_candidate(_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE req uuid; res text; code text;
BEGIN
  SELECT id INTO req FROM public.approval_requests
   WHERE workflow_key = 'recruitment_onboarding' AND entity_id = _request_id AND status = 'pending' LIMIT 1;
  IF req IS NULL THEN
    IF NOT public.current_user_can_onboard_recruit() THEN RAISE EXCEPTION 'Not allowed'; END IF;
    RETURN public.rec_onboard_do(_request_id);
  END IF;
  res := public.approval_decide(req, 'approve', '');
  IF res = 'approved' THEN
    SELECT c.employee_code INTO code FROM public.rec_onboarding_requests r JOIN public.candidates c ON c.id = r.employee_candidate_id WHERE r.id = _request_id;
    RETURN code;
  END IF;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.rec_send_back(_request_id uuid, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE req uuid;
BEGIN
  SELECT id INTO req FROM public.approval_requests
   WHERE workflow_key = 'recruitment_onboarding' AND entity_id = _request_id AND status = 'pending' LIMIT 1;
  IF req IS NOT NULL THEN PERFORM public.approval_decide(req, 'reject', _note); RETURN; END IF;
  IF NOT public.current_user_can_onboard_recruit() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.rec_onboarding_requests SET status = 'sent_back', decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(_note,'')
   WHERE id = _request_id AND status = 'pending';
  UPDATE public.rec_candidates SET stage = 'hr_approved' WHERE id = (SELECT candidate_id FROM public.rec_onboarding_requests WHERE id = _request_id);
END $$;

-- 4 ── new joiners (candidates) in the chain ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.candidate_onboarding_request(_candidate uuid)
RETURNS public.approval_requests LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT a FROM public.approval_requests a
  WHERE a.workflow_key = 'employee_onboarding' AND a.entity_id = _candidate AND a.status = 'pending'
  ORDER BY a.created_at DESC LIMIT 1;
$$;

-- Status gate: a pending joiner moves only through its current step; the final step completes it.
CREATE OR REPLACE FUNCTION public.candidates_onboarding_step_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
  ok := s.id IS NOT NULL AND public.workflow_step_matches(s.id, me);
  IF NOT ok THEN
    SELECT string_agg(full_name, ', ') INTO waiting FROM (SELECT c.full_name FROM public.candidates c
      WHERE c.id IN (SELECT public.workflow_step_approver_ids('employee_onboarding', r.current_step)) LIMIT 4) x;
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
END $$;
DROP TRIGGER IF EXISTS a0_candidates_onboarding_step_gate ON public.candidates;
CREATE TRIGGER a0_candidates_onboarding_step_gate BEFORE UPDATE OF status ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.candidates_onboarding_step_gate();

-- Open the chain when a joiner is submitted; close it when the joiner leaves "pending".
CREATE OR REPLACE FUNCTION public.candidates_onboarding_chain_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.approval_requests; site text;
BEGIN
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    IF public.candidate_onboarding_request(NEW.id) IS NULL AND public.approval_first_step('employee_onboarding') IS NOT NULL THEN
      SELECT u.name INTO site FROM public.units u WHERE u.id = NEW.unit_id;
      PERFORM public.approval_create('employee_onboarding', 'candidate', NEW.id,
        'New joiner · ' || coalesce(NEW.full_name, 'unnamed') || coalesce(' · ' || site, ''),
        jsonb_build_object('non_billable', NEW.non_billable, 'unit_id', NEW.unit_id), '');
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
END $$;
DROP TRIGGER IF EXISTS zz_candidates_onboarding_chain ON public.candidates;
CREATE TRIGGER zz_candidates_onboarding_chain AFTER INSERT OR UPDATE OF status ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.candidates_onboarding_chain_sync();

-- 5 ── non-billable staff: HR / leadership only ---------------------------------------------------
INSERT INTO public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'employees', sub, r.key = ANY (allow), r.key = ANY (allow), false, false
FROM public.roles r,
  (VALUES ('non_billable', ARRAY['hr','leadership','admin','super_admin','vp_operations','control_center_head']),
          ('joiners', ARRAY['hr','leadership','admin','super_admin','vp_operations','field_officer','control_center_head'])) v(sub, allow)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.candidates_non_billable_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.non_billable IS TRUE AND NEW.status IN ('draft', 'pending') AND auth.uid() IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.non_billable IS DISTINCT FROM true)
     AND NOT (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('employees', 'non_billable', 'edit'), false)) THEN
    RAISE EXCEPTION 'Only HR or leadership can add non-billable (internal) staff. Refer the person to an open position instead.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_candidates_non_billable_gate ON public.candidates;
CREATE TRIGGER a0_candidates_non_billable_gate BEFORE INSERT OR UPDATE OF non_billable, status ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.candidates_non_billable_gate();

-- 6 ── visibility and nudges ------------------------------------------------------------------------
ALTER TABLE public.rec_interviews ADD COLUMN IF NOT EXISTS last_nudged_at timestamptz;

CREATE OR REPLACE FUNCTION public.current_user_sees_hiring() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.current_user_sees_all_approvals() OR public.current_user_can_recruit()
      OR coalesce(public.current_user_explicit_permission('employees', 'joiners', 'view'), false);
$$;

-- Everything waiting on someone, newest problems first. Leadership/admin: all. Recruiters / joiner
-- handlers: hiring. Everyone: what they asked for and what waits on them.
CREATE OR REPLACE FUNCTION public.pending_overview()
RETURNS TABLE(kind text, id uuid, title text, workflow text, step text, waiting_on text[], waiting_count int,
              since timestamptz, link text, mine_to_act boolean, requested_by_me boolean, can_nudge boolean, last_nudged_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); all_ boolean := public.current_user_sees_all_approvals();
        hiring boolean := public.current_user_sees_hiring();
BEGIN
  IF NOT (public.is_current_employee_active() OR public.is_admin_user()) THEN RETURN; END IF;
  RETURN QUERY
  WITH a AS (
    SELECT r.*, st.id step_id, st.name step_name, d.name wf_name,
      (SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = r.id AND e.action = 'nudged') nudged
    FROM public.approval_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    LEFT JOIN public.workflow_steps st ON st.workflow_id = d.id AND st.step_order = r.current_step
    WHERE r.status = 'pending')
  SELECT 'approval'::text, a.id, a.title, a.wf_name, a.step_name,
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids(a.workflow_key, a.current_step)) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids(a.workflow_key, a.current_step)),
    coalesce((SELECT max(e.created_at) FROM public.approval_request_events e WHERE e.request_id = a.id AND e.action IN ('submitted','approved')), a.created_at),
    CASE a.workflow_key WHEN 'employee_onboarding' THEN '/admin/hr/joiners?review=' || a.entity_id ELSE '/admin/approvals?request=' || a.id END,
    coalesce(public.workflow_step_matches(a.step_id, me), false) AND a.requested_by IS DISTINCT FROM me,
    a.requested_by = me,
    (a.requested_by = me OR all_ OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))),
    a.nudged
  FROM a
  WHERE all_ OR a.requested_by = me OR coalesce(public.workflow_step_matches(a.step_id, me), false)
     OR (hiring AND a.workflow_key IN ('recruitment_onboarding','employee_onboarding'))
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
    ARRAY(SELECT c.full_name FROM public.candidates c WHERE c.id IN (SELECT public.workflow_step_approver_ids('rehire', rr.current_step_order)) ORDER BY c.full_name LIMIT 5),
    (SELECT count(*)::int FROM public.workflow_step_approver_ids('rehire', rr.current_step_order)),
    rr.updated_at, '/admin/hr/joiners?rehire=' || rr.id,
    coalesce(public.current_user_can_action_rehire(rr.id), false), rr.requested_by = auth.uid(),
    all_ OR hiring OR rr.requested_by = auth.uid(), NULL::timestamptz
  FROM public.rehire_requests rr
  LEFT JOIN public.workflow_definitions d ON d.key = coalesce(rr.workflow_key, 'rehire')
  LEFT JOIN public.workflow_steps ws ON ws.workflow_id = d.id AND ws.step_order = rr.current_step_order
  WHERE rr.status = 'pending' AND (all_ OR hiring OR rr.requested_by = auth.uid() OR coalesce(public.current_user_can_action_rehire(rr.id), false))
  ORDER BY 8 ASC;
END $$;
GRANT EXECUTE ON FUNCTION public.pending_overview() TO authenticated;

CREATE OR REPLACE FUNCTION public.pending_nudge(_kind text, _id uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
    FOR c IN SELECT public.workflow_step_approver_ids(coalesce(rr.workflow_key, 'rehire'), rr.current_step_order) LOOP
      PERFORM public.rec_notify(public.get_user_id_by_candidate_id(c), 'rehire_request_pending', 'Reminder: rehire waiting · ' || rr.full_name,
        'A rehire request is waiting for your approval.', '/admin/hr/joiners?rehire=' || rr.id, rr.id);
      n := n + 1;
    END LOOP;
  ELSE RAISE EXCEPTION 'Unknown item';
  END IF;
  RETURN n;
END $$;
GRANT EXECUTE ON FUNCTION public.pending_nudge(text, uuid) TO authenticated;

-- Approvals page: anyone in a workflow, with their own requests, or who oversees approvals.
CREATE OR REPLACE FUNCTION public.current_user_has_approvals() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.current_user_sees_all_approvals() OR public.current_user_sees_hiring()
    OR EXISTS (SELECT 1 FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
               WHERE d.is_active AND public.workflow_step_matches(s.id, public.current_user_candidate_id()))
    OR EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.requested_by = public.current_user_candidate_id());
$$;
GRANT EXECUTE ON FUNCTION public.current_user_has_approvals() TO authenticated;

-- Hiring roles read all hiring requests (not only their own).
DROP POLICY IF EXISTS approval_requests_hiring_read ON public.approval_requests;
CREATE POLICY approval_requests_hiring_read ON public.approval_requests FOR SELECT TO authenticated
  USING (workflow_key IN ('recruitment_onboarding','employee_onboarding') AND (SELECT public.current_user_sees_hiring()));

-- 7 ── referrals to open positions -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rec_refer_candidate(_opening uuid, _name text, _mobile text, _note text DEFAULT '')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE op public.rec_openings; me record; newid uuid; u uuid; m text := regexp_replace(coalesce(_mobile,''), '\D', '', 'g');
BEGIN
  IF NOT public.is_current_employee_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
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
  FOR u IN SELECT op.created_by UNION SELECT user_id FROM public.user_ids_with_module_access('recruitment', 'edit') LOOP
    PERFORM public.rec_notify(u, 'recruitment', 'New referral · ' || trim(_name), me.full_name || ' referred ' || trim(_name) || ' for ' || op.title || '.',
      '/admin/hr/recruitment/candidates/' || newid, newid);
  END LOOP;
  RETURN newid;
END $$;
GRANT EXECUTE ON FUNCTION public.rec_refer_candidate(uuid, text, text, text) TO authenticated;

-- rec_open_positions: also says billable / non-billable.
DROP FUNCTION IF EXISTS public.rec_open_positions();
CREATE FUNCTION public.rec_open_positions()
RETURNS TABLE(id uuid, title text, designation text, department text, branch text, positions integer, salary_min numeric,
              salary_max numeric, description text, created_at timestamptz, billing_class text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT o.id, o.title, d.name, dp.name, b.name, o.positions, o.salary_min, o.salary_max, o.description, o.created_at, o.billing_class
  FROM public.rec_openings o
  LEFT JOIN public.designations d ON d.id = o.designation_id
  LEFT JOIN public.departments dp ON dp.id = o.department_id
  LEFT JOIN public.branches b ON b.id = o.branch_id
  WHERE o.status = 'open' AND (public.is_current_employee_active() OR public.is_admin_user())
  ORDER BY o.created_at DESC LIMIT 50;
$$;
GRANT EXECUTE ON FUNCTION public.rec_open_positions() TO authenticated;

-- 8 ── backfill: requests for joiners / offers already waiting ---------------------------------------
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT id, full_name, unit_id, non_billable, created_by FROM public.candidates
           WHERE status = 'pending' AND public.candidate_onboarding_request(id) IS NULL LOOP
    INSERT INTO public.approval_requests(workflow_key, entity_type, entity_id, title, payload, reason, requested_by, current_step)
    VALUES ('employee_onboarding', 'candidate', c.id,
            'New joiner · ' || coalesce(c.full_name,'unnamed') || coalesce(' · ' || (SELECT name FROM public.units WHERE id = c.unit_id), ''),
            jsonb_build_object('non_billable', c.non_billable, 'unit_id', c.unit_id), '',
            (SELECT public.get_candidate_id_by_user(c.created_by)), public.approval_first_step('employee_onboarding'));
  END LOOP;
EXCEPTION WHEN undefined_function THEN
  INSERT INTO public.approval_requests(workflow_key, entity_type, entity_id, title, payload, reason, requested_by, current_step)
  SELECT 'employee_onboarding', 'candidate', x.id, 'New joiner · ' || coalesce(x.full_name,'unnamed'), '{}'::jsonb, '',
         (SELECT k.id FROM auth.users u JOIN public.candidates k ON u.email = 'phone-' || k.mobile || '@radiantguard.local' WHERE u.id = x.created_by LIMIT 1),
         public.approval_first_step('employee_onboarding')
  FROM public.candidates x WHERE x.status = 'pending' AND public.candidate_onboarding_request(x.id) IS NULL;
END $$;

COMMIT;
