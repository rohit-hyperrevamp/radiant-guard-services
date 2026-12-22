-- Attendance sheet name check (owner 22-Dec): when a scanned / imported sheet row's
-- employee ID belongs to someone whose name differs from the name written on the
-- sheet, the attendance goes to the employee who owns the ID (system name shown)
-- and the row is flagged here so the muster shows a "!" with both names until a
-- person confirms it.
create table if not exists public.attendance_name_mismatches (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  sheet_name text not null,
  sheet_code text,
  system_name text,
  system_code text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (unit_id, period_start, period_end, candidate_id)
);

alter table public.attendance_name_mismatches enable row level security;

create policy "attendance name check read" on public.attendance_name_mismatches
  for select to authenticated
  using ((select current_user_module_access('attendance', 'view'))
         and exists (select 1 from public.units u where u.id = attendance_name_mismatches.unit_id));
create policy "attendance name check insert" on public.attendance_name_mismatches
  for insert to authenticated
  with check ((select current_user_module_access('attendance', 'edit'))
         and exists (select 1 from public.units u where u.id = attendance_name_mismatches.unit_id));
create policy "attendance name check update" on public.attendance_name_mismatches
  for update to authenticated
  using ((select current_user_module_access('attendance', 'edit'))
         and exists (select 1 from public.units u where u.id = attendance_name_mismatches.unit_id))
  with check ((select current_user_module_access('attendance', 'edit')));
create policy "attendance name check delete" on public.attendance_name_mismatches
  for delete to authenticated
  using ((select current_user_module_access('attendance', 'edit'))
         and exists (select 1 from public.units u where u.id = attendance_name_mismatches.unit_id));

grant select, insert, update, delete on public.attendance_name_mismatches to authenticated;
revoke all on public.attendance_name_mismatches from anon;

create index if not exists attendance_name_mismatches_unit_period
  on public.attendance_name_mismatches (unit_id, period_start, period_end);

create trigger zz_audit after insert or update or delete on public.attendance_name_mismatches
  for each row execute function public.audit_row_change('Attendance');
