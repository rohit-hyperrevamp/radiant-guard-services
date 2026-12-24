-- Owner 24-Dec: "Change employee" is also in the pencil box of a muster line. The attendance stays
-- exactly as it is, only the person changes: a deliberate Reliever (OT) choice goes with the days
-- (otherwise the monthly rule would turn them into regular days), and the old person's extra
-- (non-primary) posting at the site goes, so no empty row stays behind. A home posting is kept.
-- Regular / OT follows the NEW person: the monthly rule runs for them (main duty at another site =
-- these days become OT) and again for the old person, whose other site may now be the main one.
create or replace function public._attendance_carry_reliever_choice(_unit_id uuid, _period_end date, _from uuid, _to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not coalesce(public.current_user_can_manage_attendance_unit(_unit_id), false) then
    raise exception 'Not authorized to edit this attendance';
  end if;
  insert into attendance_role_choices (candidate_id, month, unit_id, is_reliever, chosen_by)
  select _to, c.month, c.unit_id, true, auth.uid()
  from attendance_role_choices c
  where c.candidate_id = _from and c.unit_id = _unit_id and c.is_reliever
    and c.month = date_trunc('month', _period_end)::date
  on conflict (candidate_id, month, unit_id) do nothing;
end;
$$;
revoke all on function public._attendance_carry_reliever_choice(uuid, date, uuid, uuid) from public, anon;
grant execute on function public._attendance_carry_reliever_choice(uuid, date, uuid, uuid) to authenticated;

create or replace function public._attendance_reapply_rules_after_move(_unit_id uuid, _period_start date, _period_end date, _from uuid, _to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not coalesce(public.current_user_can_manage_attendance_unit(_unit_id), false) then
    raise exception 'Not authorized to edit this attendance';
  end if;
  perform apply_guard_attendance_rules(_to, _period_start, _period_end);
  perform apply_guard_attendance_rules(_from, _period_start, _period_end);
end;
$$;
revoke all on function public._attendance_reapply_rules_after_move(uuid, date, date, uuid, uuid) from public, anon;
grant execute on function public._attendance_reapply_rules_after_move(uuid, date, date, uuid, uuid) to authenticated;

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
  perform public._attendance_carry_reliever_choice(_unit_id, _period_end, _from, _to);
  update attendance_entries set candidate_id = _to
  where unit_id = _unit_id and candidate_id = _from and entry_date between _period_start and _period_end;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'There is no attendance to move on this sheet, or it is locked';
  end if;
  delete from candidate_units cu
  where cu.unit_id = _unit_id and cu.candidate_id = _from and not coalesce(cu.is_primary, false)
    and not exists (select 1 from candidates c where c.id = _from and c.unit_id = _unit_id)
    and not exists (select 1 from attendance_entries a where a.unit_id = _unit_id and a.candidate_id = _from and a.entry_date > _period_end);
  delete from attendance_name_mismatches
  where unit_id = _unit_id and period_start = _period_start and period_end = _period_end and candidate_id = _from;
  perform public._attendance_reapply_rules_after_move(_unit_id, _period_start, _period_end, _from, _to);
  return n;
end;
$$;
revoke all on function public.attendance_move_person(uuid, date, date, uuid, uuid) from public, anon;
grant execute on function public.attendance_move_person(uuid, date, date, uuid, uuid) to authenticated;
