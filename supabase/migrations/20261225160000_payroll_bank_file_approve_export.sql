-- Bank file steps (owner 25-Dec): View -> Approve -> Export. Approving keeps the file; exporting downloads it, any number of times.
alter table public.payroll_bank_files add column if not exists exported_at timestamptz, add column if not exists exported_by uuid;

drop function if exists public.payroll_bank_file_clients(date);
create or replace function public.payroll_bank_file_clients(_month date)
returns table(run_id uuid, unit_id uuid, code text, name text, alias_name text, customer_id uuid, customer_name text, state text,
  period_start date, period_end date, stage text, processed_at timestamptz, people integer, payable numeric, in_file integer, due numeric, last_file_at timestamptz, file_id uuid, exported_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare a date := date_trunc('month', _month)::date; b date; scope uuid[]; runs uuid[];
begin
  perform public._bank_file_gate();
  b := (a + interval '1 month')::date;
  scope := public._bank_file_scope();
  select coalesce(array_agg(r.id), '{}') into runs from payroll_runs r
   where r.period_end >= a and r.period_end < b and r.payroll_status = 'processed';
  return query
  with pay as (
    select p.payroll_run_id as rid, count(*) filter (where not p.held and p.net_pay > 0)::int as n,
           coalesce(sum(p.net_pay) filter (where not p.held and p.net_pay > 0), 0) as amt,
           count(*) filter (where p.file_at is not null and not p.held and p.net_pay > 0)::int as filed,
           coalesce(sum(p.net_pay) filter (where p.file_at is null and not p.held and p.net_pay > 0), 0) as left_amt, max(p.file_at) as last_at
      from public._bank_file_payable(runs) p group by 1),
  live as (select distinct cc.unit_id as uid from client_contracts cc where cc.status = 'active'),
  rr as (select * from payroll_runs r where r.period_end >= a and r.period_end < b)
  select rr.id, u.id, u.code::text, u.name::text, u.alias_name::text, u.customer_id, coalesce(c.name, '')::text,
         coalesce(nullif(u.client_state, ''), u.billing_state, '')::text, rr.period_start, rr.period_end,
         case when rr.id is null then 'not_started' when rr.payroll_status = 'processed' then 'processed'
              when rr.status = 'approved' then 'approved' when rr.status = 'submitted' then 'submitted' else 'draft' end,
         rr.payroll_processed_at, coalesce(pay.n, 0), coalesce(pay.amt, 0), coalesce(pay.filed, 0), coalesce(pay.left_amt, 0), pay.last_at, lf.id, lf.exported_at
    from units u left join customers c on c.id = u.customer_id
    left join rr on rr.unit_id = u.id left join pay on pay.rid = rr.id
    left join lateral (select b.id, b.exported_at from payroll_bank_files b where b.cancelled_at is null and pay.filed > 0
        and exists (select 1 from payroll_bank_file_lines x where x.file_id = b.id and x.payroll_run_id = rr.id) order by b.created_at desc limit 1) lf on true
   where (scope is null or u.id = any(scope))
     and (rr.payroll_status = 'processed' or (u.status = 'active' and exists (select 1 from live where live.uid = u.id)))
   order by u.name, rr.period_end;
end $$;

drop function if exists public.payroll_bank_file_list(date);
create or replace function public.payroll_bank_file_list(_month date)
returns table(id uuid, file_name text, pay_date date, clients integer, people integer, total numeric, created_at timestamptz, created_by_name text,
  cancelled_at timestamptz, cancel_reason text, changed integer, client_names text, exported_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare scope uuid[];
begin
  perform public._bank_file_gate();
  scope := public._bank_file_scope();
  return query
  select f.id, f.file_name, f.pay_date, f.clients, f.people, f.total, f.created_at,
         coalesce((select c.full_name from candidates c join auth.users au on c.mobile = right(regexp_replace(coalesce(au.phone, split_part(au.email, '@', 1)), '\D', '', 'g'), 10)
                    where au.id = f.created_by order by (c.status = 'active') desc limit 1), '')::text,
         f.cancelled_at, f.cancel_reason,
         (select count(*)::int from payroll_bank_file_lines l where l.file_id = f.id and l.amount <> l.net_pay),
         (select string_agg(distinct u.code || ' ' || u.name, ', ') from payroll_bank_file_lines l join units u on u.id = l.unit_id where l.file_id = f.id), f.exported_at
    from payroll_bank_files f
   where f.period_month = date_trunc('month', _month)::date
     and (scope is null or f.created_by = auth.uid()
          or not exists (select 1 from payroll_bank_file_lines l where l.file_id = f.id and not (l.unit_id = any(scope))))
   order by f.created_at desc;
end $$;

-- One approved file with its people and the account numbers on their records now.
-- problem = why it must not go to the bank any more (bank details changed since approval, payroll reopened, put on hold).
create or replace function public.payroll_bank_file_open(_id uuid)
returns table(file_id uuid, file_name text, pay_date date, approved_at timestamptz, approved_by_name text, exported_at timestamptz, cancelled_at timestamptz,
  run_id uuid, unit_id uuid, unit_code text, unit_name text, period_end date, candidate_id uuid, employee_code text, full_name text,
  beneficiary_name text, account_number text, ifsc text, net_pay numeric, amount numeric, pay_mode text, remarks text, note text, problem text)
language plpgsql stable security definer set search_path = public as $$
declare scope uuid[]; runs uuid[];
begin
  perform public._bank_file_gate();
  scope := public._bank_file_scope();
  if scope is not null and exists (select 1 from payroll_bank_file_lines l where l.file_id = _id and not (l.unit_id = any(scope))) then
    raise exception 'This file has clients you cannot see.' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct l.payroll_run_id), '{}') into runs from payroll_bank_file_lines l where l.file_id = _id;
  return query
  with p as (select * from public._bank_file_payable(runs)),
  d as (select l.*, regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g') as acc,
               upper(regexp_replace(coalesce(c.bank_ifsc, ''), '\s', '', 'g')) as ifsc_now, coalesce(c.full_name, '') as fname
          from payroll_bank_file_lines l join candidates c on c.id = l.candidate_id where l.file_id = _id)
  select f.id, f.file_name, f.pay_date, f.created_at,
         coalesce((select c.full_name from candidates c join auth.users au on c.mobile = right(regexp_replace(coalesce(au.phone, split_part(au.email, '@', 1)), '\D', '', 'g'), 10)
                    where au.id = f.created_by order by (c.status = 'active') desc limit 1), '')::text,
         f.exported_at, f.cancelled_at,
         d.payroll_run_id, d.unit_id, u.code::text, u.name::text, r.period_end, d.candidate_id, d.employee_code, d.fname::text,
         d.beneficiary_name, d.acc, d.ifsc, d.net_pay, d.amount, d.pay_mode, d.remarks, d.note,
         case when p.candidate_id is null then 'Payroll was reopened after approval'
              when p.held then 'Put on hold after approval'
              when p.net_pay <> d.net_pay then 'Payroll amount changed after approval'
              when right(d.acc, 4) is distinct from d.account_last4 or d.ifsc_now is distinct from d.ifsc then 'Bank details changed after approval' end
    from payroll_bank_files f join d on d.file_id = f.id join units u on u.id = d.unit_id
    left join payroll_runs r on r.id = d.payroll_run_id
    left join p on p.payroll_run_id = d.payroll_run_id and p.candidate_id = d.candidate_id
   where f.id = _id
   order by u.name, d.employee_code;
end $$;

-- Marks a file as exported. Refused when it is cancelled or something changed since approval.
create or replace function public.payroll_bank_file_exported(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare bad text;
begin
  perform public._bank_file_gate();
  select string_agg(o.employee_code, ', ') into bad from public.payroll_bank_file_open(_id) o where o.problem is not null;
  if bad is not null then raise exception 'Something changed after approval for: %. Cancel this file and approve a new one.', left(bad, 200); end if;
  update payroll_bank_files f set exported_at = now(), exported_by = auth.uid() where f.id = _id and f.cancelled_at is null;
  if not found then raise exception 'This file is cancelled.'; end if;
end $$;

revoke all on function public.payroll_bank_file_clients(date), public.payroll_bank_file_list(date), public.payroll_bank_file_open(uuid),
  public.payroll_bank_file_exported(uuid) from public, anon;
grant execute on function public.payroll_bank_file_clients(date), public.payroll_bank_file_list(date), public.payroll_bank_file_open(uuid),
  public.payroll_bank_file_exported(uuid) to authenticated;
