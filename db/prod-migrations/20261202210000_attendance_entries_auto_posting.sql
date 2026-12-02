-- Owner rule (02-Dec-2026): a guard who works at two or more sites appears on EVERY site's attendance sheet where he has
-- attendance; the site with the most duty that month is his regular site and the others are reliever (Extra Duty).
--
-- Replaces 20261202200000 (which refused attendance for an employee not deployed at the site). Instead of refusing,
-- saving attendance for someone not yet deployed at a site now creates his posting there (candidate_units, reliever,
-- not primary). The muster roll, payroll and invoice list everyone with a posting, so the days are always visible,
-- paid and billed. Regular vs reliever is then decided by apply_guard_attendance_rules (statement trigger
-- zz_attendance_rules_*: most working days = regular, it also marks that posting primary / the rest reliever and moves
-- the home site for recent months; a Super Admin "Make regular" / regular-site pin still overrides).
-- The sheet import keeps rejecting rows whose employee ID and name disagree (importRowIdentityConflict), so a mistyped
-- ID is caught before it can create a wrong posting.

drop trigger if exists a0_attendance_entries_require_assignment on public.attendance_entries;
drop function if exists public.attendance_entries_require_assignment();

create or replace function public.attendance_entries_ensure_posting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.candidate_id is null or new.unit_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.candidate_id is not distinct from old.candidate_id and new.unit_id is not distinct from old.unit_id then
    return new;
  end if;
  if exists (select 1 from public.candidates c where c.id = new.candidate_id and c.unit_id = new.unit_id)
     or exists (select 1 from public.candidate_units cu where cu.candidate_id = new.candidate_id and cu.unit_id = new.unit_id)
     or exists (select 1 from public.employee_scope_assignments s
                where s.candidate_id = new.candidate_id and s.scope_type = 'unit' and s.scope_id::text = new.unit_id::text) then
    return new;
  end if;
  insert into public.candidate_units (candidate_id, unit_id, designation_id, is_reliever, is_primary)
  values (new.candidate_id, new.unit_id,
          coalesce(new.designation_id, (select c.designation_id from public.candidates c where c.id = new.candidate_id)),
          true, false)
  on conflict on constraint candidate_units_line_key do nothing;
  return new;
end;
$$;

drop trigger if exists a0_attendance_entries_ensure_posting on public.attendance_entries;
create trigger a0_attendance_entries_ensure_posting
  before insert or update of candidate_id, unit_id on public.attendance_entries
  for each row execute function public.attendance_entries_ensure_posting();
