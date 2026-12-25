-- Branch-scoped people (branch managers, sales) waited 10+ s for attendance sheets: the branch check ran
-- once per row. The same check is now worked out once per query. Who sees what is unchanged.
create or replace function public.current_user_branch_unit_ids()
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(u.id), '{}'::uuid[]) from public.units u
   where u.branch_id::text in (select public.current_user_branch_scope_ids())
$$;
revoke all on function public.current_user_branch_unit_ids() from public, anon;
grant execute on function public.current_user_branch_unit_ids() to authenticated, service_role;

do $$
declare p record; q text;
begin
  for p in select tablename, policyname, qual from pg_policies
            where schemaname = 'public' and cmd = 'SELECT' and qual like '%is_unit_in_current_user_branch(%'
              and tablename in ('attendance_sheets','attendance_entries','attendance_sheet_versions','payroll_runs','payroll_run_snapshots')
  loop
    q := regexp_replace(p.qual, 'is_unit_in_current_user_branch\(([a-z_.]+)\)',
           '(\1 = any ((select public.current_user_branch_unit_ids())::uuid[]))', 'g');
    if q = p.qual then raise exception 'Policy % on % was not changed', p.policyname, p.tablename; end if;
    execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, q);
  end loop;
end $$;

-- The dashboard's vehicle / fuel / item totals are for office staff, not for a guard's login.
create or replace function public.dashboard_extra_counts(p_start date, p_end date)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.current_user_is_backoffice() then jsonb_build_object(
    'vehicles', (select count(*) from vehicles),
    'fuelTotal', coalesce((select sum(coalesce(amount, 0)) from vehicle_fuel_entries
                            where entry_date >= p_start and entry_date <= p_end), 0),
    'items', (select count(*) from inv_items)) end
$$;

-- Field officers' daily attendance: the same once-per-query treatment (rule copied from
-- current_user_can_manage_attendance_unit, which stays for writes).
create or replace function public.current_user_manage_attendance_unit_ids()
returns uuid[] language sql stable security definer set search_path = public as $$
  with me as (select public.current_user_candidate_id() candidate_id)
  select case when public.is_admin_user() or coalesce(public.current_user_action_allowed('attendance','all_units','view'), false)
    then (select coalesce(array_agg(u.id), '{}'::uuid[]) from public.units u)
    else (select coalesce(array_agg(x.id), '{}'::uuid[]) from (
        select u.id from me join public.employee_scope_assignments esa on esa.candidate_id = me.candidate_id
          join public.units u on (esa.scope_type = 'unit' and esa.scope_id = u.id::text)
                              or (esa.scope_type = 'customer' and u.customer_id::text = esa.scope_id)
        union select cu.unit_id from me join public.candidate_units cu on cu.candidate_id = me.candidate_id) x) end
$$;
revoke all on function public.current_user_manage_attendance_unit_ids() from public, anon;
grant execute on function public.current_user_manage_attendance_unit_ids() to authenticated, service_role;

do $$
declare p record; q text;
begin
  for p in select tablename, policyname, qual from pg_policies
            where schemaname = 'public' and cmd = 'SELECT' and tablename in ('attendance_entries','attendance_sheets')
              and qual like '%current_user_can_manage_attendance_unit(unit_id)%'
  loop
    q := replace(p.qual, 'current_user_can_manage_attendance_unit(unit_id)',
           '(unit_id = any ((select public.current_user_manage_attendance_unit_ids())::uuid[]))');
    execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, q);
  end loop;
end $$;
