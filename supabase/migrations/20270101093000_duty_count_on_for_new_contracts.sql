-- Owner 1-Jan-2027: every new client contract counts the guard's duties over all his clients (26 / 27 / actual days,
-- from its own salary days) without anyone switching it on. Existing contracts are not touched here.
-- Each contract switched on by this rule is logged, so it can be taken back (undo: drop the trigger, then put old_from back).
create table if not exists public.duty_count_auto_log (
  contract_id uuid primary key, unit_id uuid, old_from date, new_from date not null, created_at timestamptz not null default now());
alter table public.duty_count_auto_log enable row level security;
revoke all on public.duty_count_auto_log from anon, authenticated;

create or replace function public.duty_count_on_for_new_contract() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_from date; v_closed date;
begin
  if new.record_type is distinct from 'client' or new.status is distinct from 'active' or coalesce(new.is_internal, false)
     or new.salary_guard_count_from is not null then return new; end if;
  -- New = just created, or a deal / draft that becomes a client now. Changing an existing client contract never lands here.
  if tg_op = 'UPDATE' and old.record_type = 'client' then return new; end if;
  if exists (select 1 from units u left join customers o on o.id = u.customer_id
      where u.id = new.unit_id and (coalesce(o.is_own_company, false) or not coalesce(u.is_billable, true))) then return new; end if;
  -- From the salary period its start date falls in; never a period before the rule began, nor one already approved.
  select b.ps into v_from from (select 1) z
    left join payroll_windows w on w.id = new.payroll_window_id
    cross join lateral attendance_period_bounds(w.window_start_day, w.window_end_day, greatest(coalesce(new.start_date, date '2026-12-01'), date '2026-12-01')) b;
  select max(period_end) into v_closed from payroll_runs where unit_id = new.unit_id and status = 'approved' and period_end >= v_from;
  new.salary_guard_count_from := greatest(v_from, v_closed + 1);
  insert into duty_count_auto_log(contract_id, unit_id, old_from, new_from) values (new.id, new.unit_id, null, new.salary_guard_count_from)
    on conflict (contract_id) do update set new_from = excluded.new_from, created_at = now();
  return new;
end $$;
revoke all on function public.duty_count_on_for_new_contract() from public, anon, authenticated;

drop trigger if exists b1_duty_count_new_contract on public.client_contracts;
create trigger b1_duty_count_new_contract before insert or update of record_type, status on public.client_contracts
  for each row execute function public.duty_count_on_for_new_contract();
