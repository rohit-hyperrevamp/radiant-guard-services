-- Office staff see every client (owner 23-Dec): anyone in an office role (not guard / field officer /
-- driver) with Attendance view sees every client, organisation, site, employee, attendance sheet and
-- payroll status — view only; adding/editing rights are unchanged. Data-driven through the
-- attendance::all_units switch (an explicit "off" row still withdraws it).

-- Backups
create table if not exists public._bak_office_all_sites_20261223_role_permissions as
  select * from public.role_permissions where module_key in ('attendance','employees');
create table if not exists public._bak_office_all_sites_20261223_access_overrides as
  select * from public.access_overrides where module_key in ('attendance','employees');

-- 1. Switch on for every office role that already has Attendance (view only; a role row alone would
--    also grant Attendance itself, so roles without Attendance get none) ...
insert into public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select r, 'attendance', 'all_units', true, false, false, false
from unnest(array['operations_manager','vp_operations','payroll','control_center_head','control_center']) r
where not exists (select 1 from public.role_permissions p where p.role_key = r and p.module_key = 'attendance' and p.sub_module_key = 'all_units');

-- ... and on every Access Control entry that gives an office scope Attendance but not the switch.
insert into public.access_overrides(scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select distinct o.scope_type, o.scope_id, o.department_id, 'attendance', 'all_units', true, false, false, false
from public.access_overrides o
where o.module_key = 'attendance' and coalesce(o.sub_module_key, '') = '' and o.can_view
  and not exists (select 1 from public.access_overrides x where x.scope_type = o.scope_type and x.scope_id = o.scope_id
                  and x.department_id is not distinct from o.department_id and x.module_key = 'attendance' and x.sub_module_key = 'all_units')
  and not exists (select 1 from public.candidates c where c.status = 'active' and c.is_enabled
                  and coalesce(c.role_key, '') in ('', 'guard', 'field_officer', 'driver')
                  and ((o.scope_type = 'employee' and c.id = o.scope_id)
                    or (o.scope_type = 'designation' and c.designation_id = o.scope_id and (o.department_id is null or c.department_id = o.department_id))
                    or (o.scope_type = 'department' and c.department_id = o.scope_id)));

-- 2. Finance / Accounts roles can open the employees on the sheets they see (view only).
insert into public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select r, 'employees', '', true, false, false, false from unnest(array['finance','accounts']) r
where not exists (select 1 from public.role_permissions p where p.role_key = r and p.module_key = 'employees' and coalesce(p.sub_module_key,'') = '');

-- 3. One database answer: office role + Attendance view + the all-sites switch.
create or replace function public.current_user_office_all_sites()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.current_user_role_key(), '') not in ('', 'guard', 'field_officer', 'driver')
     and coalesce(public.current_user_module_access('attendance', 'view'), false)
     and coalesce(public.current_user_explicit_permission('attendance', 'all_units', 'view'), false);
$$;
revoke all on function public.current_user_office_all_sites() from public, anon;
grant execute on function public.current_user_office_all_sites() to authenticated;

-- 4. Read rules follow it (the older rules limited HR executives / branch users to assigned sites
--    even with the switch on). Restrictive gates (staff data, money, contract scope) still apply.
do $$
declare t text;
begin
  foreach t in array array['units','customers','attendance_entries','attendance_sheets','attendance_sheet_versions',
                           'payroll_runs','payroll_run_snapshots','candidates','candidate_units'] loop
    execute format('drop policy if exists "Office staff read all sites" on public.%I', t);
    execute format('create policy "Office staff read all sites" on public.%I for select to authenticated using ((select public.current_user_office_all_sites()))', t);
  end loop;
end $$;
