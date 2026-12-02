-- Applied 02-Dec-2026 (owner rule: a guard with attendance at several sites appears on every one of those sheets;
-- the site with the most duty is regular, the rest reliever). Creates the missing posting (candidate_units, reliever,
-- not primary) for every employee/site that has saved attendance but no assignment, then re-runs
-- apply_guard_attendance_rules for those employees from Aug-2026 so regular/reliever follows "most working days".
-- Created postings are listed in backfill_attendance_postings_20261202 (delete those ids to undo).
begin;
create table backfill_attendance_postings_20261202 as
  select distinct on (e.candidate_id, e.unit_id) e.candidate_id, e.unit_id,
         coalesce(e.designation_id, c.designation_id) designation_id, min(e.entry_date) over (partition by e.candidate_id, e.unit_id) first_date,
         null::uuid posting_id, now() created_at
  from public.attendance_entries e join public.candidates c on c.id = e.candidate_id
  where c.unit_id is distinct from e.unit_id
    and not exists (select 1 from public.candidate_units cu where cu.candidate_id = e.candidate_id and cu.unit_id = e.unit_id)
    and not exists (select 1 from public.employee_scope_assignments s where s.candidate_id = e.candidate_id and s.scope_type = 'unit' and s.scope_id::text = e.unit_id::text)
  order by e.candidate_id, e.unit_id, e.entry_date desc;
alter table backfill_attendance_postings_20261202 enable row level security;
revoke all on backfill_attendance_postings_20261202 from anon, authenticated;
with ins as (
  insert into public.candidate_units (candidate_id, unit_id, designation_id, is_reliever, is_primary)
  select candidate_id, unit_id, designation_id, true, false from backfill_attendance_postings_20261202
  on conflict on constraint candidate_units_line_key do nothing
  returning id, candidate_id, unit_id)
update backfill_attendance_postings_20261202 b set posting_id = ins.id from ins where ins.candidate_id = b.candidate_id and ins.unit_id = b.unit_id;
select public.apply_guard_attendance_rules(candidate_id, '2026-08-01', '2026-11-30')
  from (select distinct candidate_id from backfill_attendance_postings_20261202) x;
commit;
