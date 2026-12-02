-- Attendance can only be saved for an employee who is assigned to that site.
--
-- Why: on 29-Nov a bulk card import keyed Chandan Yadav (44370, CLI4497 Lodha Dham) as 44340 (Prashant Chavan,
-- CLI3535 Satara). The 28 days were saved at CLI4497 against a person who is not deployed there. The muster roll,
-- payroll and invoice only list people assigned to the site (home unit, candidate_units posting or unit scope), so
-- the days were invisible: the real guard went unpaid, the site under-billed, and the wrong guard showed phantom
-- duty at a site 250 km away. A scan found 58 such employee/site/month groups (540 worked days) since August.
--
-- Rule (same definition of "assigned" as the attendance roster):
--   candidates.unit_id = site  OR  a candidate_units posting at the site  OR  a unit scope (employee_scope_assignments).
-- Enforced on INSERT, and on UPDATE when the employee or site of a row changes. Rows written by another trigger
-- (rules engine re-shaping, present-cap rebalance, self-punch sync) are not re-checked: they only touch rows that a
-- checked write already created, and blocking them could lose a punch. Existing rows are untouched.
-- To deploy someone, add them on the sheet ("Add deployment") or create the posting first, then save attendance.

create or replace function public.attendance_entries_require_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _ok boolean;
  _code text;
  _name text;
  _site text;
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.candidate_id is not distinct from old.candidate_id and new.unit_id is not distinct from old.unit_id then
    return new;
  end if;

  select exists (select 1 from public.candidates c where c.id = new.candidate_id and c.unit_id = new.unit_id)
      or exists (select 1 from public.candidate_units cu where cu.candidate_id = new.candidate_id and cu.unit_id = new.unit_id)
      or exists (select 1 from public.employee_scope_assignments s
                 where s.candidate_id = new.candidate_id and s.scope_type = 'unit' and s.scope_id::text = new.unit_id::text)
    into _ok;

  if not _ok then
    select c.employee_code, c.full_name into _code, _name from public.candidates c where c.id = new.candidate_id;
    select u.code into _site from public.units u where u.id = new.unit_id;
    raise exception using
      errcode = 'P0001',
      message = format('%s %s is not deployed at %s, so attendance cannot be saved there. Check the employee ID, or add the deployment on the sheet first.',
                       coalesce(_code, '?'), coalesce(_name, 'This employee'), coalesce(_site, 'this site')),
      hint = 'Attendance is only saved for employees assigned to the site (home site, posting or unit scope).';
  end if;
  return new;
end;
$$;

drop trigger if exists a0_attendance_entries_require_assignment on public.attendance_entries;
create trigger a0_attendance_entries_require_assignment
  before insert or update of candidate_id, unit_id on public.attendance_entries
  for each row execute function public.attendance_entries_require_assignment();
