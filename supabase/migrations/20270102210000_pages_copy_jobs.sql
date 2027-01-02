-- The rest of the old Pages Payroll account: what is still to copy, and where each list stands. Server only.
create table if not exists public.pages_copy_jobs (
  id text primary key, sort int not null default 100, spec jsonb not null,
  next_page int not null default 1, last_page int, total int, saved int not null default 0, skipped int not null default 0,
  missing jsonb not null default '[]', tries int not null default 0, problem text, done_at timestamptz, updated_at timestamptz not null default now());
alter table public.pages_copy_jobs enable row level security;
revoke all on public.pages_copy_jobs from public, anon, authenticated;
grant select, insert, update on public.pages_copy_jobs to service_role;

-- Monthly wage, salary and compliance files of Pages hold bank, PF and ESIC numbers: private, for people
-- who may see Payroll and hidden details (Super Admin, or the employees view_sensitive switch).
insert into storage.buckets (id, name, public) values ('pages-registers', 'pages-registers', false) on conflict (id) do nothing;
drop policy if exists "old registers read" on storage.objects;
create policy "old registers read" on storage.objects for select to authenticated
  using (bucket_id = 'pages-registers' and (select public.current_user_is_backoffice())
    and ((select public.current_user_is_super_admin())
      or ((select public.current_user_module_access('payroll', 'view')) and (select public.current_user_explicit_permission('employees', 'view_sensitive', 'view')))));
notify pgrst, 'reload schema';
