-- A final invoice may not be issued while the site's attendance for that period is being amended and
-- the amended sheet is not approved yet. The other way round is already refused
-- (guard_attendance_sheet_invoice_lock): an issued invoice locks the attendance.
create or replace function public.guard_final_invoice_open_amendment()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare code text;
begin
  if auth.uid() is null then return new; end if;
  select coalesce(u.code, u.name) into code
    from public.attendance_sheets s join public.units u on u.id = s.unit_id
   where s.unit_id = new.unit_id and s.period_start = new.period_start and s.period_end = new.period_end
     and s.amendment_status in ('open', 'submitted');
  if code is not null then
    raise exception 'Attendance of % is being amended and is not approved yet. Get the amended attendance approved first, then generate the invoice.', code
      using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
revoke all on function public.guard_final_invoice_open_amendment() from public, anon, authenticated;
drop trigger if exists a1_final_invoice_open_amendment on public.final_invoice_units;
create trigger a1_final_invoice_open_amendment before insert on public.final_invoice_units
  for each row execute function public.guard_final_invoice_open_amendment();
