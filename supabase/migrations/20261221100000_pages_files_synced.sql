-- Pages Payroll profile + files copied for this employee (nightly batches; src/lib/pages-employee-profile.ts).
alter table public.candidates add column if not exists pages_files_synced_at timestamptz;
create index if not exists candidates_pages_files_pending_idx on public.candidates (pages_employee_id) where pages_employee_id is not null and pages_files_synced_at is null;
