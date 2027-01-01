-- Old records copied from Pages Payroll (Oct 2020 to Nov 2026), exactly as they were there. View only.
create table if not exists public.pages_attendance_archive (
  id bigint generated always as identity primary key,
  period_year smallint not null, period_month smallint not null,
  client_code text, client_name text, employee_code text, employee_name text, designation_name text, shift_name text,
  days jsonb not null default '{}', duty numeric not null default 0, ot numeric not null default 0,
  ot_hours numeric not null default 0, reliever numeric not null default 0, total numeric not null default 0);
create index if not exists pages_attendance_archive_month on public.pages_attendance_archive (period_year, period_month, client_code, employee_code);
create index if not exists pages_attendance_archive_person on public.pages_attendance_archive (employee_code);

create table if not exists public.pages_record_archive (
  id bigint generated always as identity primary key,
  kind text not null, module text not null check (module in ('employees','payroll','contracts','inventory','inventory_cost','invoice')),
  source_id bigint not null, employee_code text, client_code text, name text, record_date date, title text,
  amount numeric, status text, details jsonb not null default '{}', unique (kind, source_id));
create index if not exists pages_record_archive_kind on public.pages_record_archive (kind, record_date desc nulls last, id);
create index if not exists pages_record_archive_person on public.pages_record_archive (employee_code) where employee_code is not null;
create index if not exists pages_record_archive_client on public.pages_record_archive (client_code) where client_code is not null;

alter table public.pages_attendance_archive enable row level security;
alter table public.pages_record_archive enable row level security;
revoke all on public.pages_attendance_archive, public.pages_record_archive from public, anon, authenticated;
grant select on public.pages_attendance_archive, public.pages_record_archive to authenticated;

drop policy if exists "old attendance readers" on public.pages_attendance_archive;
create policy "old attendance readers" on public.pages_attendance_archive for select to authenticated
  using ((select public.is_admin_user()) or (select public.current_user_module_access('payroll', 'view')));
drop policy if exists "old record readers" on public.pages_record_archive;
create policy "old record readers" on public.pages_record_archive for select to authenticated
  using ((select public.is_admin_user())
    or (module = 'employees' and (select public.current_user_module_access('employees', 'view')))
    or (module = 'payroll' and (select public.current_user_module_access('payroll', 'view')))
    or (module = 'contracts' and (select public.current_user_module_access('contracts', 'view')))
    or (module = 'inventory' and (select public.inv_can('stock_report', 'view')) and not (select public.current_user_has_branch_scope()))
    or (module = 'inventory_cost' and (select public.current_user_explicit_permission('inventory', 'view_costs', 'view')))
    or (module = 'invoice' and (select public.current_user_module_access('invoice', 'view'))));
do $$ declare t text; begin
  foreach t in array array['pages_attendance_archive','pages_record_archive'] loop
    execute format('drop policy if exists staff_data_gate on public.%I', t);
    execute format('create policy staff_data_gate on public.%I as restrictive for select to authenticated using ((select public.current_user_is_backoffice()))', t);
  end loop;
end $$;

-- Salary rates and employer cost of each old payslip; the bill amounts stand in their own table, for Invoice viewers only.
alter table public.pages_payslip_archive drop column if exists bill;
alter table public.pages_payslip_archive add column if not exists rates jsonb;
revoke insert, update, delete, truncate, references, trigger on public.pages_payslip_archive from anon, authenticated;
revoke select on public.pages_payslip_archive from anon;
create table if not exists public.pages_payslip_bills (
  payslip_id uuid primary key references public.pages_payslip_archive(id) on delete cascade,
  ctc numeric, service_charge numeric, gst text, grand_total numeric not null);
alter table public.pages_payslip_bills enable row level security;
revoke all on public.pages_payslip_bills from public, anon, authenticated;
grant select on public.pages_payslip_bills to authenticated;
drop policy if exists "old bill readers" on public.pages_payslip_bills;
create policy "old bill readers" on public.pages_payslip_bills for select to authenticated
  using ((select public.current_user_module_access('invoice', 'view')));
drop policy if exists staff_data_gate on public.pages_payslip_bills;
create policy staff_data_gate on public.pages_payslip_bills as restrictive for select to authenticated using ((select public.current_user_is_backoffice()));

-- Which months exist in the copied payslips and attendance (for the month pickers).
create or replace function public.pages_archive_months(_what text)
returns table(y integer, m integer) language sql stable security invoker set search_path to 'public' as $$
  with k as (select generate_series(date '2020-10-01', date '2026-12-01', interval '1 month')::date d)
  select extract(year from d)::int, extract(month from d)::int from k
   where case when _what = 'attendance'
     then exists (select 1 from public.pages_attendance_archive a where a.period_year = extract(year from d) and a.period_month = extract(month from d))
     else exists (select 1 from public.pages_payslip_archive a where a.period_year = extract(year from d) and a.period_month = extract(month from d)) end
   order by 1 desc, 2 desc;
$$;
revoke all on function public.pages_archive_months(text) from public, anon;
grant execute on function public.pages_archive_months(text) to authenticated;
notify pgrst, 'reload schema';
