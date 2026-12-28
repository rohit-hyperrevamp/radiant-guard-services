-- A final invoice is made only from approved attendance. The screens already ask for it; now the database does too,
-- so a page left open (or a direct call) can never bill a draft, submitted, rejected or missing sheet.
-- Replaces the body used for amended attendance (20261228140000). Safe to run twice.
create or replace function public.guard_final_invoice_open_amendment()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare code text; st text; am text;
begin
  if auth.uid() is null then return new; end if;
  select coalesce(u.code, u.name), s.status, s.amendment_status into code, st, am
    from public.units u
    left join public.attendance_sheets s
      on s.unit_id = u.id and s.period_start = new.period_start and s.period_end = new.period_end
   where u.id = new.unit_id;
  if am in ('open', 'submitted') then
    raise exception 'Attendance of % is being amended and is not approved yet. Get the amended attendance approved first, then generate the invoice.', code
      using errcode = 'P0001';
  end if;
  if coalesce(st, '') <> 'approved' then
    raise exception 'Attendance of % for this period is not approved yet. Approve the attendance first, then generate the invoice.', code
      using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
revoke all on function public.guard_final_invoice_open_amendment() from public, anon, authenticated;
