-- Owner 23-Dec: a scanned row saved to the employee who owns the sheet's ID can be moved to the
-- right employee from the name-mismatch "!" — every day of that person's line(s) at this site and
-- period goes to the new employee, nothing re-typed. Runs as the caller (RLS, sheet / invoice locks
-- and the posting trigger all apply), refuses when the new employee already has those days.
create or replace function public.attendance_move_person(
  _unit_id uuid, _period_start date, _period_end date, _from uuid, _to uuid
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
  clash integer;
  to_name text;
begin
  if _from is null or _to is null or _from = _to then
    raise exception 'Choose a different employee';
  end if;
  select full_name into to_name from candidates where id = _to;
  if to_name is null then raise exception 'Employee not found'; end if;
  select count(*) into clash
  from attendance_entries a
  join attendance_entries b
    on b.unit_id = a.unit_id and b.candidate_id = _to and b.entry_date = a.entry_date
   and b.designation_id is not distinct from a.designation_id
   and b.shift_hours is not distinct from a.shift_hours and b.is_reliever = a.is_reliever
  where a.unit_id = _unit_id and a.candidate_id = _from and a.entry_date between _period_start and _period_end;
  if clash > 0 then
    raise exception 'MOVE_CLASH: % already has attendance on % of these days on the same line — clear those days first', to_name, clash;
  end if;
  update attendance_entries set candidate_id = _to
  where unit_id = _unit_id and candidate_id = _from and entry_date between _period_start and _period_end;
  get diagnostics n = row_count;
  delete from attendance_name_mismatches
  where unit_id = _unit_id and period_start = _period_start and period_end = _period_end and candidate_id = _from;
  return n;
end;
$$;
revoke all on function public.attendance_move_person(uuid, date, date, uuid, uuid) from public, anon;
grant execute on function public.attendance_move_person(uuid, date, date, uuid, uuid) to authenticated;
