-- Change an employee's ID (candidates.employee_code) safely (01-Dec-2026).
-- Access Control sub-module employees::employee_id (explicit row wins, else Employees Edit).
-- Unique (case-insensitive), simple format, serialised with the automatic ID assignment
-- (same advisory lock as set_employee_code), and logged to system_logs. Past payroll
-- snapshots / payslip archives keep the ID they were issued with.
create or replace function public.change_employee_code(_candidate_id uuid, _new_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new text := upper(trim(coalesce(_new_code, '')));
  v_old text;
  v_name text;
begin
  if auth.uid() is null or not coalesce(public.current_user_action_allowed('employees', 'employee_id', 'edit'), false) then
    raise exception 'Not permitted to change employee IDs';
  end if;
  if v_new !~ '^[A-Z0-9][A-Z0-9-]{0,19}$' then
    raise exception 'Employee ID must be 1-20 letters, digits or hyphens';
  end if;

  perform pg_advisory_xact_lock(hashtext('candidates_employee_code'));

  select employee_code, full_name into v_old, v_name from public.candidates where id = _candidate_id for update;
  if not found then
    raise exception 'Employee not found';
  end if;
  if upper(coalesce(v_old, '')) = v_new then
    return v_new;
  end if;
  if exists (select 1 from public.candidates where upper(employee_code) = v_new and id <> _candidate_id) then
    raise exception 'Employee ID % is already used by another employee', v_new;
  end if;

  update public.candidates set employee_code = v_new, updated_at = now() where id = _candidate_id;

  insert into public.system_logs (action, module, entity_type, entity_id, entity_label, status, details)
  values ('update', 'Employees', 'employee_code', _candidate_id::text, coalesce(v_name, '') || ' — Employee ID ' || coalesce(nullif(v_old, ''), '(none)') || ' → ' || v_new,
          'success', jsonb_build_object('before', v_old, 'after', v_new));
  return v_new;
end;
$$;

revoke all on function public.change_employee_code(uuid, text) from public, anon;
grant execute on function public.change_employee_code(uuid, text) to authenticated;

-- Access Control: Super Admin gets the new switch (others are granted in Access Control as needed).
insert into public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select 'super_admin', 'employees', 'employee_id', true, true, false, false
where not exists (select 1 from public.role_permissions where role_key = 'super_admin' and module_key = 'employees' and sub_module_key = 'employee_id');
