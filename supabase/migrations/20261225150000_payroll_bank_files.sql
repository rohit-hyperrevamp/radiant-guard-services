-- Bank file (owner 25-Dec): one bank upload file for any number of clients whose payroll is processed.
-- Every file made is kept (who, when, whom, how much) so the same salary is never sent to the bank twice by mistake.
-- Full account numbers are never stored here: only the last four digits.

create table if not exists public.payroll_bank_files (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  period_month date not null,
  pay_date date not null,
  debit_last4 text not null default '',
  clients integer not null,
  people integer not null,
  total numeric not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text
);
create table if not exists public.payroll_bank_file_lines (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.payroll_bank_files(id),
  payroll_run_id uuid references public.payroll_runs(id) on delete set null,
  unit_id uuid not null,
  candidate_id uuid not null,
  employee_code text not null default '',
  beneficiary_name text not null,
  net_pay numeric not null,
  amount numeric not null check (amount > 0),
  pay_mode text not null check (pay_mode in ('I','N','R')),
  account_last4 text not null,
  ifsc text not null,
  remarks text not null default '',
  note text
);
create index if not exists payroll_bank_file_lines_run_idx on public.payroll_bank_file_lines(payroll_run_id, candidate_id);
create index if not exists payroll_bank_file_lines_file_idx on public.payroll_bank_file_lines(file_id);
create index if not exists payroll_bank_files_month_idx on public.payroll_bank_files(period_month, created_at desc);

alter table public.payroll_bank_files enable row level security;
alter table public.payroll_bank_file_lines enable row level security;
-- Read and written only through the functions below.
revoke all on public.payroll_bank_files, public.payroll_bank_file_lines from public, anon, authenticated;

drop trigger if exists zz_audit on public.payroll_bank_files;
create trigger zz_audit after insert or update or delete on public.payroll_bank_files
  for each row execute function public.audit_row_change('Payroll');

create or replace function public._bank_file_gate() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not coalesce(public.current_user_can_process_payroll(), false) then
    raise exception 'You need the "Process payroll & bank file" permission for this.' using errcode = '42501';
  end if;
end $$;

-- Sites whose payroll this person may pay (null = every site).
create or replace function public._bank_file_scope() returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when public.is_admin_user() or coalesce(public.current_user_office_all_sites(), false) then null
              else coalesce(public.current_user_unit_ids(), '{}'::uuid[]) end;
$$;

-- What each person is owed on these processed payrolls: the first posted payslip, exactly as saved
-- (a later amendment is settled in the next payroll). Held people are marked, never dropped silently.
create or replace function public._bank_file_payable(_runs uuid[])
returns table(payroll_run_id uuid, unit_id uuid, candidate_id uuid, employee_code text, full_name text, net_pay numeric, held boolean, file_at timestamptz)
language sql stable security definer set search_path = public as $$
  select f.payroll_run_id, r.unit_id, f.candidate_id, coalesce(f.employee_code, ''), coalesce(f.full_name, ''), coalesce(f.net_pay, 0),
         coalesce(f.on_hold, false) or exists (select 1 from payroll_processing_holds h
            where h.payroll_run_id = f.payroll_run_id and h.candidate_id = f.candidate_id),
         (select max(b.created_at) from payroll_bank_file_lines l join payroll_bank_files b on b.id = l.file_id
           where l.payroll_run_id = f.payroll_run_id and l.candidate_id = f.candidate_id and b.cancelled_at is null)
    from (select distinct on (s.payroll_run_id, s.candidate_id) s.*
            from payroll_run_snapshots s where s.payroll_run_id = any(_runs)
           order by s.payroll_run_id, s.candidate_id, s.version) f
    join payroll_runs r on r.id = f.payroll_run_id and r.payroll_status = 'processed';
$$;

-- Every client of a month with how far its payroll is.
create or replace function public.payroll_bank_file_clients(_month date)
returns table(run_id uuid, unit_id uuid, code text, name text, alias_name text, customer_id uuid, customer_name text, state text,
  period_start date, period_end date, stage text, processed_at timestamptz, people integer, payable numeric, in_file integer, due numeric, last_file_at timestamptz)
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
         rr.payroll_processed_at, coalesce(pay.n, 0), coalesce(pay.amt, 0), coalesce(pay.filed, 0), coalesce(pay.left_amt, 0), pay.last_at
    from units u left join customers c on c.id = u.customer_id
    left join rr on rr.unit_id = u.id left join pay on pay.rid = rr.id
   where (scope is null or u.id = any(scope))
     and (rr.payroll_status = 'processed' or (u.status = 'active' and exists (select 1 from live where live.uid = u.id)))
   order by u.name, rr.period_end;
end $$;

-- The people of the chosen payrolls with the bank details on their record today.
create or replace function public.payroll_bank_file_rows(_runs uuid[])
returns table(run_id uuid, unit_id uuid, unit_code text, unit_name text, period_end date, candidate_id uuid, employee_code text, full_name text,
  account_holder text, account_number text, ifsc text, net_pay numeric, held boolean, file_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare scope uuid[];
begin
  perform public._bank_file_gate();
  scope := public._bank_file_scope();
  return query
  select p.payroll_run_id, u.id, u.code::text, u.name::text, r.period_end, c.id, coalesce(nullif(p.employee_code, ''), c.employee_code, '')::text,
         coalesce(nullif(p.full_name, ''), c.full_name, '')::text, coalesce(c.bank_account_holder, '')::text,
         regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g'), upper(regexp_replace(coalesce(c.bank_ifsc, ''), '\s', '', 'g')),
         p.net_pay, p.held, p.file_at
    from public._bank_file_payable(_runs) p
    join payroll_runs r on r.id = p.payroll_run_id join units u on u.id = p.unit_id join candidates c on c.id = p.candidate_id
   where scope is null or u.id = any(scope)
   order by u.name, r.period_end, 7;
end $$;

-- Keeps the record of a file just before it is downloaded; every line is checked again here.
-- _lines: [{run, candidate, name, amount, mode, last4, ifsc, remarks, note, again}]
create or replace function public.payroll_bank_file_record(_month date, _pay_date date, _file_name text, _lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid; scope uuid[]; runs uuid[]; bad text; n int;
begin
  perform public._bank_file_gate();
  scope := public._bank_file_scope();
  if jsonb_typeof(_lines) is distinct from 'array' or jsonb_array_length(_lines) = 0 then raise exception 'Nobody is selected for the bank file.'; end if;
  if _pay_date is null or _pay_date < (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date cannot be in the past.'; end if;
  perform pg_advisory_xact_lock(hashtext('payroll_bank_file'));
  drop table if exists pg_temp._bf, pg_temp._bp;
  create temp table _bf on commit drop as
    select (e->>'run')::uuid as run, (e->>'candidate')::uuid as cand, upper(btrim(coalesce(e->>'name', ''))) as name, (e->>'amount')::numeric as amount,
           e->>'mode' as mode, e->>'last4' as last4, upper(e->>'ifsc') as ifsc, coalesce(e->>'remarks', '') as remarks,
           nullif(btrim(coalesce(e->>'note', '')), '') as note, coalesce((e->>'again')::boolean, false) as again
      from jsonb_array_elements(_lines) e;
  if exists (select 1 from _bf group by run, cand having count(*) > 1) then raise exception 'The same person is in the file twice for one payroll.'; end if;
  select array_agg(distinct run) into runs from _bf;
  create temp table _bp on commit drop as select * from public._bank_file_payable(runs);
  select count(*) into n from _bf f where not exists (select 1 from _bp p where p.payroll_run_id = f.run and p.candidate_id = f.cand
     and (scope is null or p.unit_id = any(scope)));
  if n > 0 then raise exception '% people are no longer on a processed payroll. Close the preview and open it again.', n; end if;
  select string_agg(p.employee_code, ', ') into bad from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand where p.held;
  if bad is not null then raise exception 'On hold, cannot be paid: %', left(bad, 200); end if;
  select string_agg(p.employee_code, ', ') into bad from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand
   where p.file_at is not null and not f.again;
  if bad is not null then raise exception 'Already in an earlier bank file: %. Close the preview and open it again.', left(bad, 200); end if;
  select string_agg(p.employee_code, ', ') into bad from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand
   where f.amount is null or f.amount <= 0 or f.amount > 100000000 or f.name = '' or f.mode is null or f.mode not in ('I','N','R');
  if bad is not null then raise exception 'Check the name, amount and payment type of: %', left(bad, 200); end if;
  select string_agg(p.employee_code, ', ') into bad from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand
   where f.amount <> p.net_pay and f.note is null;
  if bad is not null then raise exception 'Write why the amount was changed for: %', left(bad, 200); end if;
  select string_agg(p.employee_code, ', ') into bad from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand
    join candidates c on c.id = f.cand
   where right(regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g'), 4) is distinct from f.last4
      or upper(regexp_replace(coalesce(c.bank_ifsc, ''), '\s', '', 'g')) is distinct from f.ifsc or coalesce(f.last4, '') = '' or coalesce(f.ifsc, '') = '';
  if bad is not null then raise exception 'Bank details changed or missing for: %. Close the preview and open it again.', left(bad, 200); end if;
  insert into payroll_bank_files(file_name, period_month, pay_date, debit_last4, clients, people, total)
    select left(_file_name, 240), date_trunc('month', _month)::date, _pay_date, coalesce((select right(bank_account_no, 4) from org_settings limit 1), ''),
           (select count(distinct p.unit_id) from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand),
           count(*), sum(amount) from _bf
    returning id into fid;
  insert into payroll_bank_file_lines(file_id, payroll_run_id, unit_id, candidate_id, employee_code, beneficiary_name, net_pay, amount, pay_mode, account_last4, ifsc, remarks, note)
    select fid, f.run, p.unit_id, f.cand, p.employee_code, f.name, p.net_pay, f.amount, f.mode, f.last4, f.ifsc, f.remarks, f.note
      from _bf f join _bp p on p.payroll_run_id = f.run and p.candidate_id = f.cand;
  return fid;
end $$;

create or replace function public.payroll_bank_file_list(_month date)
returns table(id uuid, file_name text, pay_date date, clients integer, people integer, total numeric, created_at timestamptz, created_by_name text,
  cancelled_at timestamptz, cancel_reason text, changed integer, client_names text)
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
         (select string_agg(distinct u.code || ' ' || u.name, ', ') from payroll_bank_file_lines l join units u on u.id = l.unit_id where l.file_id = f.id)
    from payroll_bank_files f
   where f.period_month = date_trunc('month', _month)::date
     and (scope is null or f.created_by = auth.uid()
          or not exists (select 1 from payroll_bank_file_lines l where l.file_id = f.id and not (l.unit_id = any(scope))))
   order by f.created_at desc;
end $$;

-- File not used at the bank: its people become ready again. The record stays.
create or replace function public.payroll_bank_file_cancel(_id uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare scope uuid[];
begin
  perform public._bank_file_gate();
  scope := public._bank_file_scope();
  if btrim(coalesce(_reason, '')) = '' then raise exception 'Write why this file is cancelled.'; end if;
  update payroll_bank_files f set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(btrim(_reason), 500)
   where f.id = _id and f.cancelled_at is null
     and (scope is null or not exists (select 1 from payroll_bank_file_lines l where l.file_id = f.id and not (l.unit_id = any(scope))));
  if not found then raise exception 'This file is already cancelled or not yours to cancel.'; end if;
end $$;

revoke all on function public._bank_file_gate(), public._bank_file_scope(), public._bank_file_payable(uuid[]) from public, anon, authenticated;
revoke all on function public.payroll_bank_file_clients(date), public.payroll_bank_file_rows(uuid[]), public.payroll_bank_file_record(date, date, text, jsonb),
  public.payroll_bank_file_list(date), public.payroll_bank_file_cancel(uuid, text) from public, anon;
grant execute on function public.payroll_bank_file_clients(date), public.payroll_bank_file_rows(uuid[]), public.payroll_bank_file_record(date, date, text, jsonb),
  public.payroll_bank_file_list(date), public.payroll_bank_file_cancel(uuid, text) to authenticated;
