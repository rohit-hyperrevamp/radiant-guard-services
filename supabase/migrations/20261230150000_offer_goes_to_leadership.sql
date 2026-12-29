-- Owner 30-Dec: the recruiter's offer goes straight to leadership, whose approval creates the employee.
-- The HR Head step is switched off, not removed: Workflow Manager can switch it on again.
UPDATE public.workflow_steps s SET is_active = false
  FROM public.workflow_definitions d
 WHERE d.id = s.workflow_id AND d.key = 'recruitment_onboarding' AND s.key = 'hr_head_onboard' AND s.is_active;

CREATE OR REPLACE FUNCTION public.rec_send_to_hr_head(_candidate_id uuid, _offer jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c record; prev record; _req uuid; d jsonb; _missing text[] := '{}'; k text;
begin
  if not public.current_user_can_recruit() then raise exception 'You do not have Recruitment access'; end if;
  select * into c from public.rec_candidates where id = _candidate_id for update;
  if not found then raise exception 'Candidate not found'; end if;
  if c.stage not in ('hr_approved', 'pending_onboarding') then
    raise exception 'Candidate must clear all rounds before the offer is sent (current stage: %)', c.stage;
  end if;
  if coalesce((_offer->>'monthly_ctc')::numeric, 0) <= 0 then raise exception 'Enter the offered monthly CTC'; end if;
  if coalesce(_offer->>'joining_date', '') = '' then raise exception 'Enter the date of joining'; end if;
  if coalesce(_offer->>'designation_id', '') = '' or coalesce(_offer->>'department_id', '') = '' then
    raise exception 'Pick designation and department';
  end if;
  if public.rec_applicant_side(c.id) = 'billable' and not coalesce(public.is_active_client_site(nullif(_offer->>'unit_id', '')::uuid), false) then
    raise exception 'Choose the client site this person will work at';
  end if;
  d := coalesce(c.employee_details, '{}'::jsonb);
  foreach k in array array['date_of_birth','gender','aadhaar_number','pan_number','permanent_address1','permanent_city','permanent_state','permanent_pincode','bank_account_number','bank_ifsc','emergency_contact_name','emergency_contact_mobile'] loop
    if coalesce(trim(d->>k), '') = '' then _missing := _missing || k; end if;
  end loop;
  if array_length(_missing, 1) > 0 then
    raise exception 'Complete the employee details first (missing: %)', array_to_string(_missing, ', ');
  end if;

  -- Someone already in our records is stopped here, not after every approver has worked on it (same rule as rec_onboard_do).
  select x.full_name, x.employee_code, x.status, x.no_hire into prev from public.candidates x
   where (coalesce(c.mobile, '') <> '' and x.mobile = c.mobile)
      or (coalesce(d->>'aadhaar_number','') <> '' and x.aadhaar_number = d->>'aadhaar_number')
   order by x.created_at desc limit 1;
  if found then
    if prev.no_hire then
      raise exception '% (employee %) is blacklisted (Do not rehire) and cannot be hired again.', prev.full_name, coalesce(prev.employee_code, '-');
    elsif prev.status = 'inactive' then
      raise exception '% is a former employee (%). Bring them back through Rehire instead.', prev.full_name, coalesce(prev.employee_code, '-');
    else
      raise exception 'An employee with this mobile or Aadhaar already exists: % (%).', prev.full_name, coalesce(prev.employee_code, '-');
    end if;
  end if;

  update public.rec_candidates set offer = _offer, stage = 'pending_onboarding' where id = c.id;
  select id into _req from public.rec_onboarding_requests where candidate_id = c.id and status = 'pending' limit 1;
  if _req is null then
    insert into public.rec_onboarding_requests(candidate_id, offer, requested_by) values (c.id, _offer, auth.uid()) returning id into _req;
  else
    update public.rec_onboarding_requests set offer = _offer where id = _req;
  end if;
  insert into public.rec_events(candidate_id, event, details)
  values (c.id, 'sent_to_hr_head', 'Offer ₹' || (_offer->>'monthly_ctc') || ' / month, joining ' || (_offer->>'joining_date'));
  return _req;
end; $function$;

-- "Step 1 of 1", also when an earlier step is switched off.
CREATE OR REPLACE FUNCTION public.approval_chain_states(_workflow_key text)
 RETURNS TABLE(entity_id uuid, request_id uuid, step_order integer, step_name text, action_label text, step_count integer, is_last boolean, can_act boolean, waiting_on text[], since timestamp with time zone, last_nudged_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH steps AS (
    SELECT st.* FROM public.workflow_steps st JOIN public.workflow_definitions d ON d.id = st.workflow_id
    WHERE d.key = _workflow_key AND st.is_active)
  SELECT r.entity_id, r.id, (SELECT count(*)::int FROM steps x WHERE x.step_order <= r.current_step), s.name, s.action_label,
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
