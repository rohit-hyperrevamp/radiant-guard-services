-- An attendance sheet can't be submitted or approved while it has attendance on a role the site's contract doesn't price
-- (that attendance would bill 0). Same matching/exemptions as enforce_attendance_contract_designation. Applies to signed-in
-- users on every path (sheet buttons, register bulk actions); service jobs (no user) are not blocked.
create or replace function public.attendance_sheet_off_contract_lines(p_unit uuid, p_start date, p_end date)
returns table(employee_code text, full_name text, designation text, days int)
language sql stable security definer set search_path = public as $$
  with k as (
    select k.id from client_contracts k
     where k.unit_id = p_unit and k.record_type = 'client' and k.status in ('active','expired') and coalesce(k.is_internal,false) = false
       and k.start_date <= p_end and coalesce(k.end_date, date '2999-12-31') >= p_start
     order by k.start_date desc, (k.status = 'active') desc limit 1
  ), roles as (
    select r.designation_id, attendance_designation_norm(d.name) n from contract_resources r join designations d on d.id = r.designation_id
     where r.contract_id = (select id from k)
  )
  select c.employee_code, c.full_name, d.name, count(*)::int
    from attendance_entries e join designations d on d.id = e.designation_id join candidates c on c.id = e.candidate_id
   where e.unit_id = p_unit and e.entry_date between p_start and p_end and exists (select 1 from roles)
     and (coalesce(d.billable, true) or exists (select 1 from contract_resources r where r.designation_id = d.id))
     and not exists (select 1 from roles where roles.designation_id = e.designation_id)
     and (select count(distinct designation_id) from roles where roles.n = attendance_designation_norm(d.name)) <> 1
   group by 1,2,3
$$;
revoke all on function public.attendance_sheet_off_contract_lines(uuid, date, date) from public, anon;
grant execute on function public.attendance_sheet_off_contract_lines(uuid, date, date) to authenticated, service_role;

create or replace function public.enforce_sheet_submit_contract_roles() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_list text; v_code text;
begin
  if auth.uid() is null or new.status not in ('submitted','approved') or new.status is not distinct from old.status then return new; end if;
  select string_agg(format('%s %s: %s, %s day(s)', coalesce(employee_code,''), coalesce(full_name,''), designation, days), '; ')
    into v_list from attendance_sheet_off_contract_lines(new.unit_id, new.period_start, new.period_end);
  if v_list is null then return new; end if;
  select code into v_code from units where id = new.unit_id;
  raise exception 'OFF_CONTRACT_ROLE: % can''t be % - attendance is on a role the contract doesn''t have (%). First add the role (with its rate) to the contract, or switch these people to a contract role.',
    coalesce(v_code,'This sheet'), new.status, v_list using errcode = 'P0001';
end $$;
drop trigger if exists a1_attendance_sheet_contract_roles on public.attendance_sheets;
create trigger a1_attendance_sheet_contract_roles before update of status on public.attendance_sheets
  for each row execute function public.enforce_sheet_submit_contract_roles();
