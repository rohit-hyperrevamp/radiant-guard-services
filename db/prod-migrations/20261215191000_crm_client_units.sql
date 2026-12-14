-- Sales "Clients" tab list: one row per client site that has a client contract (latest contract first).
create or replace function public.crm_client_units()
returns table(unit_id uuid, unit_code text, unit_name text, customer_name text, state text, contract_count int,
  contract_id uuid, contract_code text, contract_status text, start_date date, end_date date, headcount int, roles int)
language sql stable security definer set search_path to 'public' as $$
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
         (select count(*) from public.contract_resources r where r.contract_id = cc.id)::int
  from cc join public.units u on u.id = cc.unit_id left join public.customers cu on cu.id = u.customer_id
  where cc.rn = 1
  order by u.name;
$$;
revoke all on function public.crm_client_units() from public, anon;
grant execute on function public.crm_client_units() to authenticated;
