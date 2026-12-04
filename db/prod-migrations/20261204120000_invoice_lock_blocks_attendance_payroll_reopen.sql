-- Owner rule (04-Dec-2026): once an invoice is finalised, the attendance and payroll behind it are frozen. Nobody can reopen
-- (or amend) the attendance sheet or reopen the payroll run for that site and period until the invoice itself is reopened
-- (reopen_final_invoice, Super Admin only). Order to change a billed month: reopen invoice -> reopen payroll / attendance.
-- Reason: attendance was being reopened and edited after the invoice had been reconciled, silently changing the invoice.
--
-- period_invoice_lock(unit, start, end) returns the finalised invoice number covering that site and period (any invoice part),
-- or NULL when nothing is finalised. Enforced by BEFORE UPDATE triggers, so every screen and API path is covered.
-- Service-role / maintenance sessions (auth.uid() IS NULL) are not blocked.

create or replace function public.period_invoice_lock(_unit_id uuid, _period_start date, _period_end date)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select f.invoice_no
    from public.final_invoice_units fu
    join public.final_invoices f on f.id = fu.final_invoice_id
   where fu.unit_id = _unit_id
     and fu.period_start <= _period_end
     and fu.period_end >= _period_start
   order by f.created_at desc
   limit 1;
$$;
revoke all on function public.period_invoice_lock(uuid, date, date) from public, anon;
grant execute on function public.period_invoice_lock(uuid, date, date) to authenticated;

create or replace function public.guard_attendance_sheet_invoice_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare inv text;
begin
  if auth.uid() is null then return new; end if;
  if (old.status = 'approved' and new.status is distinct from 'approved')
     or coalesce(new.current_version, 1) > coalesce(old.current_version, 1) then
    inv := public.period_invoice_lock(old.unit_id, old.period_start, old.period_end);
    if inv is not null then
      raise exception 'Invoice % is finalised for this period, so this attendance is locked. Reopen the invoice first (Invoice page > Reopen invoice), then reopen the attendance.', inv
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists a1_attendance_sheet_invoice_lock on public.attendance_sheets;
create trigger a1_attendance_sheet_invoice_lock
  before update of status, current_version on public.attendance_sheets
  for each row execute function public.guard_attendance_sheet_invoice_lock();

create or replace function public.guard_payroll_run_invoice_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare inv text;
begin
  if auth.uid() is null then return new; end if;
  if old.status is distinct from new.status and new.status = 'draft' and old.status <> 'draft' then
    inv := public.period_invoice_lock(old.unit_id, old.period_start, old.period_end);
    if inv is not null then
      raise exception 'Invoice % is finalised for this period, so this payroll is locked. Reopen the invoice first (Invoice page > Reopen invoice), then reopen the payroll.', inv
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists a1_payroll_run_invoice_lock on public.payroll_runs;
create trigger a1_payroll_run_invoice_lock
  before update of status on public.payroll_runs
  for each row execute function public.guard_payroll_run_invoice_lock();
