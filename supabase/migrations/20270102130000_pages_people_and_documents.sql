-- Everything Pages Payroll holds about a person, copied by the server before Pages is closed.
-- The full copy holds hidden details (Aadhaar, bank): no API role may read it.
create table if not exists public.pages_people_copy (
  pages_id bigint primary key,
  employee_code text,
  in_radiant boolean not null default false,
  details jsonb,
  files integer not null default 0,
  problem text,
  tries smallint not null default 0,
  copied_at timestamptz
);
alter table public.pages_people_copy enable row level security;
revoke all on public.pages_people_copy from anon, authenticated;
grant select, insert, update on public.pages_people_copy to service_role;
create index if not exists pages_people_copy_todo on public.pages_people_copy (in_radiant, pages_id desc) where copied_at is null;

-- Where the copied file of an old "Employee documents" record lies: "<bucket>/<path>".
alter table public.pages_record_archive add column if not exists file_path text;
grant select, update on public.pages_record_archive to service_role;

insert into storage.buckets (id, name, public) values ('pages-documents', 'pages-documents', false) on conflict (id) do nothing;
drop policy if exists "old documents read" on storage.objects;
create policy "old documents read" on storage.objects for select to authenticated
  using (bucket_id = 'pages-documents'
    and (select public.current_user_is_backoffice())
    and (select public.current_user_role_key()) is distinct from 'field_officer'
    and ((select public.is_admin_user()) or (select public.current_user_module_access('employees', 'view'))));

insert into public.pages_people_copy (pages_id, employee_code)
select id, max(code) from (
  select (details->'employee'->>'id')::bigint id, details->'employee'->>'employee_id' code from public.pages_record_archive
   where kind in ('document', 'exit') and jsonb_typeof(details->'employee') = 'object' and details->'employee'->>'id' ~ '^\d+$'
  union all
  select (details->>'id')::bigint, employee_code from public.pages_record_archive where kind = 'employee' and details->>'id' ~ '^\d+$'
) x where id is not null group by id on conflict do nothing;
update public.pages_people_copy p set in_radiant = true where exists (select 1 from public.candidates c where c.pages_employee_id = p.pages_id);
notify pgrst, 'reload schema';
