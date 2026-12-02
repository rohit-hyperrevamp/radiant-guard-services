-- Applied 02-Dec-2026 (owner: check whether 44340 Prashant Baburao Chavan works at both sites; if not, fix it).
-- Finding: 44340 works only at CLI3535 Poonawalla Satara (Satara card 21 days, AlertCheckin Radhika Road Satara).
-- His 30 Sep entries at CLI4497 Lodha Dham (Mumbai) were Chandan Yadav's row (card page 2, Emp ID 44370) keyed as 44340 on the
-- 29-Nov import. Moved to 44370 Chandan Yadav (home CLI4497, Facility Attendant) as regular lines using the original card codes
-- (rule_orig_code where the rules engine had converted P -> reliever ED). Backup: backup_cli4497_44340_entries_20261202.
begin;
create table backup_cli4497_44340_entries_20261202 as
  select e.*, now() backed_up_at from public.attendance_entries e
  where e.candidate_id='4033a456-44cb-474d-96d6-b0460ecf47e2' and e.unit_id=(select id from public.units where code='CLI4497')
    and e.entry_date between '2026-09-01' and '2026-09-30';
alter table backup_cli4497_44340_entries_20261202 enable row level security;
revoke all on backup_cli4497_44340_entries_20261202 from anon, authenticated;
delete from public.attendance_entries where id in (select id from backup_cli4497_44340_entries_20261202);
insert into public.attendance_entries (unit_id, candidate_id, entry_date, code, ot_hours, designation_id, shift_hours, is_reliever)
  select b.unit_id, '84f3d60f-48fb-4a2e-a9c8-36edbcd7fb9b', b.entry_date,
         coalesce(nullif(b.rule_orig_code,''), nullif(b.code,''), 'P'), 0,
         '6476e1db-30dd-43ae-bb79-b2606d680259', 8, false
  from backup_cli4497_44340_entries_20261202 b;
commit;
