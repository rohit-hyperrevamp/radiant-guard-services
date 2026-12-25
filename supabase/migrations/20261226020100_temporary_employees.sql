-- Temporary employees: name, mobile, photo, site and role are enough to start. They get the next TEMP number,
-- are active at once (attendance works), cannot sign in, and become regular on the SAME record through the
-- approval "Temporary to regular" (Workflow Manager; starts with the New joiner approval steps).
-- Temporary = an employee ID of the form TEMP<number>. "To complete" = the same, but created as a regular person
-- from an attendance sheet (onboarding_details.hire_kind = 'regular') and still missing details.

-- ---------------------------------------------------------------- the switch (Access Control: Employees)
-- employees::create_from_attendance. No row = not allowed. The Super Admin role is locked to full access in Access
-- Control, so for a Super Admin the button follows the others: off for everyone else = off for them too.
insert into public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select role_key, 'employees', 'create_from_attendance', true, true, false, false
  from public.role_permissions where module_key = 'employees' and sub_module_key = 'create' and can_edit
on conflict (role_key, module_key, sub_module_key) do nothing;
insert into public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select o.scope_type, o.scope_id, o.department_id, 'employees', 'create_from_attendance', true, true, false, false
  from public.access_overrides o
 where o.module_key = 'employees' and o.sub_module_key = 'create' and o.can_edit
   and not exists (select 1 from public.access_overrides x where x.scope_type = o.scope_type and x.scope_id = o.scope_id
                    and x.department_id is not distinct from o.department_id
                    and x.module_key = 'employees' and x.sub_module_key = 'create_from_attendance');

create or replace function public.current_user_can_create_from_attendance()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select case
    when auth.uid() is null or not public.current_user_can_submit_onboarding() then false
    when public.current_user_is_super_admin() then
      exists (select 1 from public.role_permissions r where r.module_key = 'employees' and r.sub_module_key = 'create_from_attendance'
                and r.can_edit and r.role_key <> 'super_admin')
      or exists (select 1 from public.access_overrides o where o.module_key = 'employees' and o.sub_module_key = 'create_from_attendance' and o.can_edit)
    else coalesce(public.current_user_explicit_permission('employees', 'create_from_attendance', 'edit'), false) end;
$$;
revoke all on function public.current_user_can_create_from_attendance() from public, anon;
grant execute on function public.current_user_can_create_from_attendance() to authenticated;

-- ---------------------------------------------------------------- the TEMP number series
create sequence if not exists public.candidates_temp_code_seq;
revoke all on sequence public.candidates_temp_code_seq from public, anon, authenticated;
do $$
declare top bigint; cur bigint;
begin
  select coalesce(max(substr(employee_code, 5)::bigint), 0) into top from public.candidates where employee_code ~ '^TEMP[0-9]{1,9}$';
  select case when is_called then last_value else 0 end into cur from public.candidates_temp_code_seq;
  if top > cur then perform setval('public.candidates_temp_code_seq', top, true); end if;
end $$;
create unique index if not exists candidates_temp_code_unique on public.candidates (employee_code) where employee_code ~ '^TEMP[0-9]+$';

-- A sequence never gives one number twice, even to two people saving at the same moment, and a number is not used
-- again after its person becomes regular.
create or replace function public._next_temp_code() returns text language plpgsql security definer set search_path to 'public' as $$
declare c text;
begin
  loop
    c := 'TEMP' || lpad(nextval('public.candidates_temp_code_seq')::text, 3, '0');
    exit when not exists (select 1 from public.candidates where employee_code = c);
  end loop;
  return c;
end $$;
revoke all on function public._next_temp_code() from public, anon, authenticated;

-- ---------------------------------------------------------------- what is still missing
-- One list for the "To complete" chips and for the check before "Make regular" is sent.
-- _required = only what the joiner form itself insists on.
create or replace function public._employee_missing_details(_candidate_id uuid, _required boolean default false)
returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(x.label order by x.ord), '{}') from public.candidates c, lateral (values
    (1, 'Photo', coalesce(c.photo_url, '') = '', true),
    (2, 'Mobile number', coalesce(c.mobile, '') !~ '^\d{10}$', true),
    (3, 'Aadhaar number', regexp_replace(coalesce(c.aadhaar_number, ''), '\D', '', 'g') !~ '^\d{12}$', true),
    (4, 'Aadhaar copy', coalesce(c.other_info ->> 'digilocker_verified', '') <> 'true'
        and (coalesce(c.aadhaar_image_url, '') = '' or coalesce(c.aadhaar_back_image_url, '') = ''), true),
    (5, 'PAN number', coalesce(c.pan_number, '') = '', false),
    (6, 'PAN copy', coalesce(c.pan_image_url, '') = '', true),
    (7, 'Signature', coalesce(c.signature_url, '') = '', true),
    (8, 'Date of birth', c.date_of_birth is null, false),
    (9, 'Blood group', coalesce(c.physical_health ->> 'blood_group', '') = '', true),
    (10, 'Address', coalesce(c.permanent_district, '') = '', true),
    (11, 'Bank account', coalesce(c.bank_account_number, '') = '' or coalesce(c.bank_ifsc, '') = '', false),
    (12, 'Nominee', case when jsonb_typeof(c.compliance -> 'nominees') = 'array' then jsonb_array_length(c.compliance -> 'nominees') else 0 end = 0, true),
    (13, 'UAN answer', coalesce(c.compliance ->> 'has_uan', '') <> 'false' and coalesce(c.compliance ->> 'uan', '') !~ '^1\d{11}$', true),
    (14, 'ESIC branch', coalesce(c.compliance ->> 'esic_enabled', 'true') <> 'false' and coalesce(c.compliance ->> 'esic_branch_id', '') = '', true),
    (15, 'Client site', c.unit_id is null, true),
    (16, 'Role', c.designation_id is null, true)
  ) as x(ord, label, missing, needed)
  where c.id = _candidate_id and x.missing and (x.needed or not _required);
$$;
revoke all on function public._employee_missing_details(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- add a temporary (or "to complete") person
create or replace function public.create_temporary_employee(
  _full_name text, _mobile text, _photo_url text, _unit_id uuid, _designation_id uuid,
  _shift_hours int default null, _is_reliever boolean default false, _aadhaar text default null,
  _start_date date default null, _kind text default 'temporary', _from_attendance boolean default false,
  _sheet_code text default null, _request_key uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  nm text := regexp_replace(btrim(coalesce(_full_name, '')), '\s+', ' ', 'g');
  m text := regexp_replace(coalesce(_mobile, ''), '\D', '', 'g');
  a text := regexp_replace(coalesce(_aadhaar, ''), '\D', '', 'g');
  today date := (now() at time zone 'Asia/Kolkata')::date;
  d date := coalesce(_start_date, today);
  other record; nid uuid; code text;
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
  end if;
  if d > today or d < today - 100 then raise exception 'Check the start date'; end if;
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
    if found then return jsonb_build_object('id', other.id, 'employee_code', other.employee_code, 'full_name', other.full_name); end if;
  end if;
  if m <> '' then perform pg_advisory_xact_lock(hashtextextended('new-person:' || m, 0)); end if;
  if a <> '' then perform pg_advisory_xact_lock(hashtextextended('new-person:' || a, 0)); end if;

  select c.full_name, c.employee_code, c.candidate_code, c.status, c.no_hire into other from public.candidates c
   where (a <> '' and c.aadhaar_number in (a, substr(a, 1, 4) || ' ' || substr(a, 5, 4) || ' ' || substr(a, 9, 4)))
      or (m <> '' and c.mobile = m and c.status <> 'inactive')
   order by c.no_hire desc, (c.status in ('active', 'approved')) desc, c.created_at desc limit 1;
  if found then
    if other.no_hire then raise exception '% is blacklisted (Do not rehire) and cannot be added again.', other.full_name using errcode = 'check_violation'; end if;
    raise exception 'Already in the system: % (%). %', other.full_name, coalesce(nullif(other.employee_code, ''), other.candidate_code, '-'),
      case when other.status = 'inactive' then 'Bring them back through Rehire.' else 'Use that person instead of adding a new one.' end
      using errcode = 'unique_violation';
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
end $$;
revoke all on function public.create_temporary_employee(text, text, text, uuid, uuid, int, boolean, text, date, text, boolean, text, uuid) from public, anon;
grant execute on function public.create_temporary_employee(text, text, text, uuid, uuid, int, boolean, text, date, text, boolean, text, uuid) to authenticated;

-- ---------------------------------------------------------------- a TEMP number is replaced only by the approval
create or replace function public.candidates_temp_code_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or coalesce(current_setting('app.temp_regularise', true), '') = 'on'
     or coalesce(public.current_user_action_allowed('employees', 'employee_id', 'edit'), false) then
    -- An emptied box is never a new ID: only the approval may ask for the next number.
    if coalesce(new.employee_code, '') = '' and coalesce(current_setting('app.temp_regularise', true), '') <> 'on' then
      new.employee_code := old.employee_code;
    end if;
    return new;
  end if;
  new.employee_code := old.employee_code;
  return new;
end $$;
revoke all on function public.candidates_temp_code_guard() from public, anon, authenticated;
drop trigger if exists a0_candidates_temp_code_guard on public.candidates;
create trigger a0_candidates_temp_code_guard before update of employee_code on public.candidates
  for each row when (old.employee_code ~ '^TEMP[0-9]+$' and new.employee_code is distinct from old.employee_code)
  execute function public.candidates_temp_code_guard();

-- ---------------------------------------------------------------- temporary to regular: the approval
insert into public.workflow_definitions (key, name, description, entity_type, route_path, is_active)
select 'temporary_regularise', 'Temporary to regular employee',
       'A temporary person becomes a regular employee: same record and attendance, new employee ID after the last approval.',
       'candidate', '/admin/approvals', true
 where not exists (select 1 from public.workflow_definitions where key = 'temporary_regularise');
insert into public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, action_label, is_active,
    approver_candidate_id, approver_candidate_ids, approver_department_id, approver_role_keys, approver_designation_ids)
select t.id, s.step_order, s.key, s.name, s.description, s.approver_role_key, 'Approve', s.is_active,
       s.approver_candidate_id, s.approver_candidate_ids, s.approver_department_id, s.approver_role_keys, s.approver_designation_ids
  from public.workflow_definitions t, public.workflow_definitions j join public.workflow_steps s on s.workflow_id = j.id
 where t.key = 'temporary_regularise' and j.key = 'employee_onboarding'
   and not exists (select 1 from public.workflow_steps x where x.workflow_id = t.id);

create or replace function public.temporary_make_regular(_candidate_id uuid, _note text default '')
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare c record; miss text[]; other record; a text;
begin
  if auth.uid() is null or not public.current_user_can_submit_onboarding() then
    raise exception 'You do not have permission to add employees' using errcode = '42501';
  end if;
  select * into c from public.candidates where id = _candidate_id for update;
  if not found or c.employee_code !~ '^TEMP[0-9]+$' then raise exception 'This person is not a temporary employee'; end if;
  if c.status not in ('active', 'approved') or not coalesce(c.is_enabled, true) then raise exception 'This person is switched off'; end if;
  if not (coalesce(public.current_user_can_onboard_unit(c.unit_id), false) or c.created_by = auth.uid()) then
    raise exception 'You can do this only for people at your own sites' using errcode = '42501';
  end if;
  if exists (select 1 from public.approval_requests r where r.entity_id = c.id and r.workflow_key = 'temporary_regularise' and r.status = 'pending') then
    raise exception 'Already sent for approval';
  end if;
  miss := public._employee_missing_details(c.id, true);
  if cardinality(miss) > 0 then raise exception 'Still missing: %', array_to_string(miss, ', '); end if;
  a := regexp_replace(c.aadhaar_number, '\D', '', 'g');
  select x.full_name, x.employee_code, x.no_hire into other from public.candidates x
   where x.id <> c.id and (x.aadhaar_number in (a, substr(a, 1, 4) || ' ' || substr(a, 5, 4) || ' ' || substr(a, 9, 4))
      or (x.no_hire and x.mobile = c.mobile))
   order by x.no_hire desc, x.created_at desc limit 1;
  if found then
    if other.no_hire then raise exception '% is blacklisted (Do not rehire) and cannot become a regular employee.', other.full_name using errcode = 'check_violation'; end if;
    raise exception 'This Aadhaar already belongs to % (%). Use that employee, and move the attendance with Change employee on the sheet.',
      other.full_name, coalesce(nullif(other.employee_code, ''), '-') using errcode = 'unique_violation';
  end if;
  return public.approval_create('temporary_regularise', 'candidate', c.id, 'Make regular · ' || c.full_name || ' (' || c.employee_code || ')',
    jsonb_build_object('employee_name', c.full_name, 'employee_code', c.employee_code), coalesce(_note, ''));
end $$;
revoke all on function public.temporary_make_regular(uuid, text) from public, anon;
grant execute on function public.temporary_make_regular(uuid, text) to authenticated;

-- Last approval: the record stays, only the ID changes (set_employee_code gives the next number of the one series).
create or replace function public.temporary_regularise_apply(_req public.approval_requests)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c record;
begin
  select id, employee_code, status, is_enabled into c from public.candidates where id = _req.entity_id for update;
  if not found or c.employee_code !~ '^TEMP[0-9]+$' then raise exception 'This person already has a regular employee ID'; end if;
  if c.status not in ('active', 'approved') or not coalesce(c.is_enabled, true) then raise exception 'This person has left. Send the request back.'; end if;
  if cardinality(public._employee_missing_details(c.id, true)) > 0 then
    raise exception 'Still missing: %', array_to_string(public._employee_missing_details(c.id, true), ', ');
  end if;
  perform set_config('app.temp_regularise', 'on', true);
  update public.candidates set employee_code = '', approved_at = coalesce(approved_at, now()),
      onboarding_details = (onboarding_details - 'hire_kind') || jsonb_build_object('temporary',
        coalesce(onboarding_details -> 'temporary', '{}'::jsonb) || jsonb_build_object('code', c.employee_code, 'regular_at', now(), 'approved_by', _req.decided_by))
   where id = c.id;
  perform set_config('app.temp_regularise', 'off', true);
end $$;
revoke all on function public.temporary_regularise_apply(public.approval_requests) from public, anon, authenticated;

-- One branch added to the live approval_apply (patched, not rewritten, so other pending changes to it survive).
do $$
declare src text := pg_get_functiondef('public.approval_apply(public.approval_requests)'::regprocedure);
        mark text := 'ELSIF _req.workflow_key = ''recruitment_onboarding'' THEN';
begin
  if position('temporary_regularise' in src) > 0 then return; end if;
  if position(mark in src) = 0 then raise exception 'approval_apply has changed: add the temporary_regularise branch by hand'; end if;
  execute replace(src, mark, 'ELSIF _req.workflow_key = ''temporary_regularise'' THEN
    PERFORM public.temporary_regularise_apply(_req);
  ' || mark);
end $$;

-- ---------------------------------------------------------------- the list behind Temporary / To complete
create or replace function public.temporary_people()
returns table(candidate_id uuid, kind text, missing text[], request_id uuid, step_name text, waiting_on text[], can_act boolean, sent_back_note text)
language sql stable security definer set search_path to 'public' as $$
  select c.id, case when c.onboarding_details ->> 'hire_kind' = 'regular' then 'to_complete' else 'temporary' end,
    public._employee_missing_details(c.id), r.id, s.name,
    case when r.id is null then '{}'::text[] else array(select x.full_name from public.candidates x
       where x.id in (select public.workflow_step_approver_ids('temporary_regularise', r.current_step)) order by 1 limit 5) end,
    coalesce(r.id is not null and (public.is_admin_user() or public.workflow_step_matches(s.id, public.current_user_candidate_id()))
       and (r.requested_by is distinct from public.current_user_candidate_id() or public.current_user_is_super_admin()), false),
    case when r.id is null then (select q.decision_note from public.approval_requests q where q.entity_id = c.id
       and q.workflow_key = 'temporary_regularise' and q.status = 'rejected'
       and not exists (select 1 from public.approval_requests n where n.entity_id = c.id and n.workflow_key = q.workflow_key and n.created_at > q.created_at)
       limit 1) end
  from public.candidates c
  left join public.approval_requests r on r.entity_id = c.id and r.workflow_key = 'temporary_regularise' and r.status = 'pending'
  left join public.workflow_steps s on s.step_order = r.current_step and s.is_active
    and s.workflow_id = (select id from public.workflow_definitions where key = 'temporary_regularise')
  where c.employee_code ~ '^TEMP[0-9]+$' and c.status in ('active', 'approved') and coalesce(c.is_enabled, true)
    and (select public.current_user_is_backoffice());
$$;
revoke all on function public.temporary_people() from public, anon;
grant execute on function public.temporary_people() to authenticated;

-- ---------------------------------------------------------------- no sign-in before approval
-- Everyone else's sign-in rule is unchanged (patched in place).
do $$
declare src text := pg_get_functiondef('public.can_phone_login(text)'::regprocedure); mark text := 'AND COALESCE(c.is_enabled, true) = true';
begin
  if position('TEMP' in src) > 0 then return; end if;
  if position(mark in src) = 0 then raise exception 'can_phone_login has changed: add the temporary rule by hand'; end if;
  execute replace(src, mark, mark || '
        AND c.employee_code !~ ''^TEMP[0-9]+$''  -- temporary people sign in only after they are made regular');
end $$;
