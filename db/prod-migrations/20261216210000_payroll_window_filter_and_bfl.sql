-- Payroll window filter on the Sales clients list + retire "BFL - Pending MIS (21 to 20)" (owner 16-Dec).
-- The BFL window has the same days as "21 to 20", so moving its contracts/sites changes no period.
create table if not exists _bak_bfl_window_contracts_20261216 as select id, payroll_window_id from client_contracts where payroll_window_id = 'b7f1e000-0000-4000-8000-00000000bf11';
create table if not exists _bak_bfl_window_units_20261216 as select id, mapping_payroll_window_id from units where mapping_payroll_window_id = 'b7f1e000-0000-4000-8000-00000000bf11';
alter table _bak_bfl_window_contracts_20261216 enable row level security;
alter table _bak_bfl_window_units_20261216 enable row level security;
revoke all on _bak_bfl_window_contracts_20261216, _bak_bfl_window_units_20261216 from anon, authenticated;

do $$ begin
  set local session_replication_role = replica; -- window id only: no contract/attendance triggers re-run
  update client_contracts set payroll_window_id = '5e900b36-3cca-4137-a923-57bfe7910641' where payroll_window_id = 'b7f1e000-0000-4000-8000-00000000bf11';
  update units set mapping_payroll_window_id = '5e900b36-3cca-4137-a923-57bfe7910641' where mapping_payroll_window_id = 'b7f1e000-0000-4000-8000-00000000bf11';
end $$;
update payroll_windows set enabled = false, updated_at = now() where id = 'b7f1e000-0000-4000-8000-00000000bf11';

drop function if exists public.crm_client_units();
create function public.crm_client_units()
 returns table(unit_id uuid, unit_code text, unit_name text, customer_name text, state text, contract_count integer, contract_id uuid, contract_code text, contract_status text, start_date date, end_date date, headcount integer, roles integer, payroll_window_id uuid, payroll_window_label text)
 language sql stable security definer set search_path to 'public'
as $function$
  with allowed as (select (public.current_user_sales_sees_clients() or public.current_user_sees_all_contracts()) ok),
  cc as (
    select c.*, row_number() over (partition by c.unit_id order by (c.status = 'active') desc, c.start_date desc nulls last, c.created_at desc) rn,
           count(*) over (partition by c.unit_id) n
    from public.client_contracts c
    where coalesce(c.record_type, 'client') = 'client' and c.unit_id is not null and (select ok from allowed)
  )
  select u.id, u.code, u.name, cu.name, coalesce(nullif(u.billing_state, ''), u.client_state), cc.n::int,
         cc.id, cc.contract_code, cc.status, cc.start_date, cc.end_date,
         coalesce((select sum(r.quantity) from public.contract_resources r where r.contract_id = cc.id), 0)::int,
         (select count(*) from public.contract_resources r where r.contract_id = cc.id)::int,
         cc.payroll_window_id, pw.label
  from cc join public.units u on u.id = cc.unit_id left join public.customers cu on cu.id = u.customer_id
  left join public.payroll_windows pw on pw.id = cc.payroll_window_id
  where cc.rn = 1
  order by u.name;
$function$;
revoke all on function public.crm_client_units() from public, anon;
grant execute on function public.crm_client_units() to authenticated, service_role;
