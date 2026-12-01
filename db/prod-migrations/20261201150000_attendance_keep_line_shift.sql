-- Attendance: a new entry joins the person's existing line instead of starting a twin.
--
-- Root cause (01-Dec-2026): the same person/site/designation/reliever line was saved
-- partly with shift_hours = 0 ("default duty") and partly with the contract's explicit
-- duty (e.g. 8). Both mean the same duty, but shift_hours is part of the line identity
-- (unique key + sheet row key), so the sheet showed the person twice and some days were
-- stored twice. This trigger keeps one line: when the site's active contract has exactly
-- one duty length S for the designation, an inserted 0 or S adopts whichever of the two
-- the same line already uses within a month either side. Values (code, Extra Duty) are
-- never changed; lines with a different duty length (e.g. a real 12h line) are untouched.

create or replace function public.attendance_entries_keep_line_shift()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  s numeric;
  mine numeric := coalesce(new.shift_hours, 0);
  other numeric;
begin
  if coalesce(current_setting('app.attendance_rules_running', true), '') = 'on' then
    return new;
  end if;

  select min(r.shift_hours) into s
  from public.contract_resources r
  join public.client_contracts cc on cc.id = r.contract_id
  where cc.unit_id = new.unit_id
    and cc.status = 'active'
    and r.designation_id is not distinct from new.designation_id
  having count(distinct r.shift_hours) = 1;

  if s is null or s not in (8, 10, 12) or mine not in (0, s) then
    return new;
  end if;

  other := case when mine = 0 then s else 0 end;

  if exists (
       select 1 from public.attendance_entries e
       where e.unit_id = new.unit_id
         and e.candidate_id = new.candidate_id
         and e.designation_id is not distinct from new.designation_id
         and e.is_reliever is not distinct from new.is_reliever
         and coalesce(e.shift_hours, 0) = other
         and e.entry_date between new.entry_date - 31 and new.entry_date + 31)
     and not exists (
       select 1 from public.attendance_entries e
       where e.unit_id = new.unit_id
         and e.candidate_id = new.candidate_id
         and e.designation_id is not distinct from new.designation_id
         and e.is_reliever is not distinct from new.is_reliever
         and coalesce(e.shift_hours, 0) = mine
         and e.entry_date between new.entry_date - 31 and new.entry_date + 31)
  then
    new.shift_hours := other;
  end if;

  return new;
end;
$$;

drop trigger if exists a_attendance_entries_keep_line_shift on public.attendance_entries;
create trigger a_attendance_entries_keep_line_shift
  before insert on public.attendance_entries
  for each row execute function public.attendance_entries_keep_line_shift();
