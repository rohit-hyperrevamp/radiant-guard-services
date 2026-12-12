-- Transport editors (vehicles::drivers Edit) can keep their own people's details up to date:
-- drivers (Driver designation or transport team) and Transport Managers. Only contact fields here;
-- a name change still goes through the employee_sensitive_change approval (guard_sensitive_employee_fields),
-- and the login mobile stays with Employees (guard_candidate_access_fields).

create or replace function public.transport_person_details(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if auth.uid() is null or not (public.is_admin_user() or public.current_user_has_permission('vehicles','drivers','edit')) then
    raise exception 'You cannot edit transport people' using errcode = '42501';
  end if;
  if not (public.transport_is_driver(p_id) or exists (select 1 from transport_team_members t where t.manager_id = p_id)) then
    raise exception 'This person is not in Transport' using errcode = '42501';
  end if;
  select jsonb_build_object('id', c.id, 'full_name', c.full_name, 'employee_code', c.employee_code, 'mobile', c.mobile,
    'alt_mobile', c.alt_mobile, 'personal_mobile', c.personal_mobile, 'email', c.email,
    'present_address1', c.present_address1, 'present_address2', c.present_address2,
    'emergency_contact_name', c.emergency_contact_name, 'emergency_contact_relation', c.emergency_contact_relation,
    'emergency_contact_mobile', c.emergency_contact_mobile,
    'name_change_pending', exists (select 1 from approval_requests a where a.entity_id = c.id and a.status = 'pending'
       and a.workflow_key = 'employee_sensitive_change' and a.payload -> 'changes' ? 'full_name'))
  into r from candidates c where c.id = p_id;
  return r;
end $$;

create or replace function public.transport_update_person(p_id uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['full_name','alt_mobile','personal_mobile','email','present_address1','present_address2',
                          'emergency_contact_name','emergency_contact_relation','emergency_contact_mobile'];
  k text; v text; n int; before_name text; after_name text; changed text[] := '{}';
begin
  if auth.uid() is null or not (public.is_admin_user() or public.current_user_has_permission('vehicles','drivers','edit')) then
    raise exception 'You cannot edit transport people' using errcode = '42501';
  end if;
  if not (public.transport_is_driver(p_id) or exists (select 1 from transport_team_members t where t.manager_id = p_id)) then
    raise exception 'This person is not in Transport' using errcode = '42501';
  end if;
  select full_name into before_name from candidates where id = p_id for update;
  for k in select jsonb_object_keys(coalesce(p_fields, '{}'::jsonb)) loop
    if not (k = any(allowed)) then
      raise exception 'Field % cannot be changed here', k using errcode = '22023';
    end if;
    v := nullif(btrim(coalesce(p_fields ->> k, '')), '');
    if k = 'full_name' and v is null then raise exception 'Name cannot be blank' using errcode = '22023'; end if;
    if k in ('alt_mobile','personal_mobile','emergency_contact_mobile') and v is not null and v !~ '^\+?[0-9 ]{10,15}$' then
      raise exception 'Enter a valid phone number' using errcode = '22023';
    end if;
    execute format('update candidates set %I = $1 where id = $2 and %I is distinct from $1', k, k) using v, p_id;
    get diagnostics n = row_count;
    if n > 0 then changed := changed || k; end if;
  end loop;
  select full_name into after_name from candidates where id = p_id;
  return jsonb_build_object('changed', to_jsonb(changed),
    'name_sent_for_approval', (p_fields ? 'full_name') and after_name is distinct from nullif(btrim(p_fields ->> 'full_name'), '')
                              and before_name is distinct from nullif(btrim(p_fields ->> 'full_name'), ''));
end $$;

revoke all on function public.transport_person_details(uuid) from public, anon;
revoke all on function public.transport_update_person(uuid, jsonb) from public, anon;
grant execute on function public.transport_person_details(uuid) to authenticated;
grant execute on function public.transport_update_person(uuid, jsonb) to authenticated;
