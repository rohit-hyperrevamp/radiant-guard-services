-- Nightly Pages Payroll -> Radiant employee sync log (owner 20/21-Dec; src/lib/pages-employee-sync.ts).
create table if not exists public.pages_employee_sync_runs (
  id bigserial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  dry_run boolean not null default false,
  pages_employees int,
  created int default 0,
  exited int default 0,
  reactivated int default 0,
  skipped jsonb default '[]'::jsonb,
  changes jsonb default '{}'::jsonb,
  error text
);
alter table public.pages_employee_sync_runs enable row level security;
revoke all on public.pages_employee_sync_runs from anon;
drop policy if exists pages_employee_sync_runs_read on public.pages_employee_sync_runs;
create policy pages_employee_sync_runs_read on public.pages_employee_sync_runs for select to authenticated
  using (public.current_user_is_super_admin() or public.current_user_module_access('employees','view'));
grant select on public.pages_employee_sync_runs to authenticated;
