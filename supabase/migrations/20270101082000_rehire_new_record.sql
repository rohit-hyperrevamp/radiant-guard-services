-- Rehire = a new employee record (owner, 1-Jan-2027): new ID, new joining date, new client and field officer.
-- The old record stays as it was: old ID, dates, attendance, payslips, dues and uniform.
alter table public.rehire_requests add column if not exists joining_date date;
alter table public.rehire_requests add column if not exists reports_to_candidate_id uuid references public.candidates(id) on delete set null;

-- Who the person was with us: shown when the Aadhaar matches.
create or replace function public.rehire_old_details(_candidate uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
DECLARE r jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.guard_absence_access_allowed() OR NOT (public.current_user_can_submit_onboarding() OR public.current_user_can_approve_onboarding()
     OR public.current_user_can_recruit() OR public.current_user_module_access('employees','edit')) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('unit_id', u.id, 'site', nullif(concat_ws(' — ', cu.name, u.name), ''), 'site_active', coalesce(u.status = 'active', false),
      'bank_last4', nullif(right(regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g'), 4), ''), 'bank_name', nullif(c.bank_name, ''),
      'employee_code', nullif(c.employee_code, ''), 'designation', d.name, 'joined_on', c.preferred_joining_date,
      'left_on', coalesce(case when c.offboarding_details ->> 'date_of_last_working' ~ '^\d{4}-\d{2}-\d{2}' then left(c.offboarding_details ->> 'date_of_last_working', 10)::date end,
                          (c.offboarded_at at time zone 'Asia/Kolkata')::date),
      'reason', coalesce(o.name, nullif(c.offboarding_details ->> 'reason_text', '')),
      'field_officer', coalesce(m.full_name, (select f.full_name from public.field_officer_scope s join public.candidates f on f.id = s.candidate_id
          where s.unit_id = c.unit_id and f.role_key = 'field_officer' and f.status = 'active' order by s.is_primary desc nulls last, f.full_name limit 1)),
      'uniform_pieces', (select sum(b.qty) from public.inv_stock_balances b where b.location_type = 'guard' and b.location_id = c.id and b.qty > 0)) INTO r
    FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.customers cu ON cu.id = u.customer_id
    LEFT JOIN public.designations d ON d.id = c.designation_id LEFT JOIN public.offboarding_reasons o ON o.id = c.offboarding_reason_id
    LEFT JOIN public.candidates m ON m.id = c.reports_to
   WHERE c.id = _candidate AND c.status = 'inactive';
  RETURN coalesce(r, '{}'::jsonb);
END $function$;

-- The field officers a rehired person can come under: those of the new client first.
create or replace function public.rehire_field_officers(_unit uuid)
returns table (id uuid, full_name text, employee_code text, at_site boolean)
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
begin
  if auth.uid() is null or not (public.current_user_can_submit_onboarding() or public.current_user_can_approve_onboarding()
     or public.current_user_can_recruit() or public.current_user_module_access('employees','edit')) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select c.id, c.full_name, c.employee_code, s.candidate_id is not null
    from public.candidates c left join public.field_officer_scope s on s.candidate_id = c.id and s.unit_id = _unit
   where c.role_key = 'field_officer' and c.status = 'active' and coalesce(c.is_enabled, true)
   order by s.candidate_id is not null desc, s.is_primary desc nulls last, c.full_name;
end $function$;

-- The last step of a rehire: everything in one go, or nothing.
create or replace function public.rehire_enable(_request uuid, _note text default '')
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare r public.rehire_requests; o public.candidates; n jsonb; new_id uuid := gen_random_uuid(); code text; boss uuid; joined date;
begin
  select * into r from public.rehire_requests where id = _request for update;
  if not found then raise exception 'Rehire request not found'; end if;
  if r.status = 'completed' then return jsonb_build_object('candidate_id', r.new_candidate_id, 'employee_code', r.new_employee_code, 'already', true); end if;
  if r.status <> 'pending' or not public.current_user_can_action_rehire(_request) then
    raise exception 'This rehire request is waiting for its current approver. Only that step can decide.' using errcode = '42501'; end if;
  if exists (select 1 from public.workflow_steps s join public.workflow_definitions d on d.id = s.workflow_id
              where d.key = r.workflow_key and s.is_active and s.step_order > r.current_step_order) then
    raise exception 'Only the last step can complete a rehire' using errcode = '42501'; end if;
  select * into o from public.candidates where id = r.previous_candidate_id for update;
  if not found then raise exception 'No employee record is linked to this rehire request.'; end if;
  if o.no_hire then raise exception 'This person is blacklisted (Do not rehire). Remove the blacklist first if this is intended.' using errcode = 'check_violation'; end if;
  if o.status <> 'inactive' then raise exception '% (%) is not marked as left. Finish the exit first.', o.full_name, coalesce(nullif(o.employee_code, ''), '-') using errcode = 'check_violation'; end if;
  if exists (select 1 from public.candidates x where x.id <> o.id and x.status <> 'inactive'
              and length(regexp_replace(o.aadhaar_number, '\D', '', 'g')) = 12
              and x.aadhaar_number in (regexp_replace(o.aadhaar_number, '\D', '', 'g'), regexp_replace(regexp_replace(o.aadhaar_number, '\D', '', 'g'), '(\d{4})(\d{4})(\d{4})', '\1 \2 \3'))) then
    raise exception 'This person already has a working record. Open that record instead.' using errcode = 'check_violation'; end if;
  joined := coalesce(r.joining_date, (now() at time zone 'Asia/Kolkata')::date);
  select c.id into boss from public.candidates c where c.id in (r.reports_to_candidate_id, r.requested_by_candidate_id) and c.status = 'active' and coalesce(c.is_enabled, true)
   order by c.id = r.reports_to_candidate_id desc nulls last limit 1;

  -- Personal details come along; everything about the old job stays on the old record.
  n := to_jsonb(o) - array['id', 'candidate_code', 'employee_code', 'created_at', 'updated_at', 'approved_at', 'rejected_at', 'rejection_reason',
         'offboarding_reason_id', 'offboarded_at', 'offboarding_details', 'onboarding_details', 'assigned_asset_ids', 'pages_employee_id', 'pages_files_synced_at',
         'role_key', 'unit_id', 'designation_id', 'reports_to', 'is_disabled', 'no_hire', 'created_by', 'application_date'];
  n := n || jsonb_build_object('id', new_id, 'candidate_code', '', 'employee_code', '', 'created_at', now(), 'updated_at', now(), 'rejection_reason', '',
         'offboarding_details', '{}'::jsonb, 'assigned_asset_ids', '[]'::jsonb, 'role_key', '', 'is_disabled', false, 'no_hire', false, 'status', 'inactive', 'is_enabled', false,
         'application_date', (r.created_at at time zone 'Asia/Kolkata')::date, 'preferred_joining_date', joined, 'created_by', r.requested_by,
         'onboarding_details', jsonb_build_object('rehired_from', jsonb_build_object('candidate_id', o.id, 'employee_code', o.employee_code, 'request', r.request_number)));
  -- Added switched off first, then switched on, so every rule for switching a person on runs as usual.
  insert into public.candidates select * from jsonb_populate_record(null::public.candidates, n);
  update public.candidates set status = 'active', is_enabled = true, unit_id = r.unit_id, role_key = coalesce(nullif(r.role_key, ''), 'guard'),
      designation_id = r.designation_id, reports_to = boss, approved_at = now() where id = new_id;
  select employee_code into code from public.candidates where id = new_id;
  if coalesce(code, '') = '' or code = o.employee_code then raise exception 'A new employee ID could not be given. Nothing was changed.'; end if;

  if r.unit_id is not null and not exists (select 1 from public.candidate_units where candidate_id = new_id and unit_id = r.unit_id) then
    insert into public.candidate_units (candidate_id, unit_id, is_primary, designation_id) values (new_id, r.unit_id, true, r.designation_id);
  end if;
  if r.designation_id is not null and not exists (select 1 from public.candidate_designations where candidate_id = new_id and designation_id = r.designation_id) then
    insert into public.candidate_designations (candidate_id, designation_id, is_primary) values (new_id, r.designation_id, true);
  end if;
  if boss is not null then
    insert into public.candidate_reporting_managers (candidate_id, manager_id, unit_id, is_primary, source) values (new_id, boss, r.unit_id, true, 'rehire')
    on conflict (candidate_id, manager_id) do update set is_primary = true, unit_id = excluded.unit_id, source = 'rehire';
  end if;

  update public.rehire_requests set status = 'completed', completed_at = now(), new_candidate_id = new_id, new_employee_code = code, joining_date = joined where id = _request;
  insert into public.rehire_request_events (request_id, step_order, step_name, actor_id, actor_name, actor_role_key, action, notes)
  select _request, s.step_order, s.name, auth.uid(), coalesce(me.full_name, ''), coalesce(me.role_key, ''), 'enabled', coalesce(_note, '')
    from public.workflow_steps s join public.workflow_definitions d on d.id = s.workflow_id
    left join public.candidates me on me.id = public.current_user_candidate_id()
   where d.key = r.workflow_key and s.step_order = r.current_step_order limit 1;
  return jsonb_build_object('candidate_id', new_id, 'employee_code', code, 'previous_code', o.employee_code);
end $function$;

-- Earlier and later records of the same person (by rehire), for the employee view.
create or replace function public.employee_rehire_links(_candidate uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'employee_code', c.employee_code, 'candidate_id', c.id, 'joined_on', c.preferred_joining_date,
      'left_on', (c.offboarded_at at time zone 'Asia/Kolkata')::date, 'site', u.name) order by c.created_at), '[]')
    from (select 'earlier' kind, previous_candidate_id id from public.rehire_requests where new_candidate_id = _candidate and status = 'completed' and previous_candidate_id <> _candidate
          union all select 'later', new_candidate_id from public.rehire_requests where previous_candidate_id = _candidate and status = 'completed' and new_candidate_id <> _candidate) x
    join public.candidates c on c.id = x.id left join public.units u on u.id = c.unit_id
   where public.current_user_is_backoffice() or _candidate = public.current_user_candidate_id();
$$;
revoke all on function public.rehire_enable(uuid, text), public.rehire_field_officers(uuid), public.employee_rehire_links(uuid) from public, anon;
grant execute on function public.rehire_enable(uuid, text), public.rehire_field_officers(uuid), public.employee_rehire_links(uuid) to authenticated;
