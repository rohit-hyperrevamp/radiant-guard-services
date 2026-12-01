-- Applied to production 01-Dec-2026 (owner: "follow according to the contract"): CLI2629 September 2026 attendance
-- was saved on 8h lines for Facility Attendant, Security Guard and Security Supervisor, whose contract (CON14865,
-- matching the client's Lodha card ARC-4610033558) offers 12h only. Lines move to 12h. Rule-made Extra Duty
-- (reliever / monthly-limit conversions of whole P days) stays one duty; only typed Extra Duty hours are rescaled
-- (x 8/12) so the hours entered read back unchanged. Bouncer (8h+12h) and CCTV Operator (8h) untouched.
-- Backup: backup_cli2629_sep_shift_20261201.
begin;
create temp table t on commit drop as
select e.id from attendance_entries e join designations d on d.id=e.designation_id
where e.unit_id=(select id from units where code='CLI2629') and e.entry_date between '2026-09-01' and '2026-09-30'
  and coalesce(e.shift_hours,0)=8 and d.name in ('Facility Attendant','Security Guard','Security Supervisor');
create table backup_cli2629_sep_shift_20261201 as select * from attendance_entries where id in (select id from t);
alter table backup_cli2629_sep_shift_20261201 enable row level security;
revoke all on backup_cli2629_sep_shift_20261201 from anon, authenticated;
update attendance_entries e set shift_hours = 12,
  ot_hours = case when not coalesce(e.rule_applied,false) and not coalesce(e.ed_from_cap,false) and coalesce(e.ot_hours,0) > 0
                  then round(e.ot_hours * 8 / 12.0, 4) else e.ot_hours end
where e.id in (select id from t);
commit;
-- Follow-up: the monthly rule re-labelled 3 relievers as regular; restored with explicit reliever choices:
begin;
insert into attendance_role_choices (candidate_id, month, unit_id, is_reliever, chosen_by) values
  ('16bde4b6-7b2b-4886-add8-dafff80e275b', '2026-09-01', '7c1319a4-719c-4425-9a48-c690e8afc308', true, '00000000-0000-0000-0000-000000000000'),
  ('af4b41f4-abd2-4288-9a62-9746e93dbcce', '2026-09-01', '7c1319a4-719c-4425-9a48-c690e8afc308', true, '00000000-0000-0000-0000-000000000000'),
  ('3971a144-5031-438c-9ca2-e39b4857fe94', '2026-09-01', '7c1319a4-719c-4425-9a48-c690e8afc308', true, '00000000-0000-0000-0000-000000000000')
on conflict (candidate_id, month, unit_id) do update set is_reliever = true, created_at = now();
commit;
