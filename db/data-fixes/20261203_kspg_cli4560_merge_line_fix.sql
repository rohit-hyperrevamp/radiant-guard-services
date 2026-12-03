-- Applied 03-Dec-2026. Follow-up to 20261203_kspg_cli3259_merged_into_cli4560.sql (owner spotted "Driver Cum Guard" on CLI4560,
-- a role its contract does not have). Rows moved from CLI3259 kept CLI3259's line keys:
--   49573 Pawar Kisan Baban - 16/17-Sep on CLI3259's "Driver Cum Guard" role -> moved onto his CLI4560 Driver line.
--   45884 Vaishali Waghmode - 16..30-Sep came across with shift_hours 8 while CLI4560 lines carry no shift -> same line as her 1..13-Sep.
-- Backup: backup_kspg_cli4560_line_fix_20261203.
begin;
create table backup_kspg_cli4560_line_fix_20261203 as
  select e.*, now() backed_up_at from attendance_entries e join candidates c on c.id=e.candidate_id
  where e.unit_id=(select id from units where code='CLI4560') and e.entry_date between '2026-09-01' and '2026-09-30'
    and ((c.employee_code='49573' and e.designation_id=(select id from designations where name='Driver Cum Guard' limit 1))
      or (c.employee_code='45884' and e.shift_hours=8));
alter table backup_kspg_cli4560_line_fix_20261203 enable row level security;
revoke all on backup_kspg_cli4560_line_fix_20261203 from anon, authenticated;
update attendance_entries e set
  designation_id = case when b.employee_code='49573'
                        then (select e2.designation_id from attendance_entries e2 join designations d on d.id=e2.designation_id
                              where e2.unit_id=e.unit_id and e2.candidate_id=e.candidate_id and d.name='Driver' limit 1)
                        else e.designation_id end,
  shift_hours = (select e3.shift_hours from attendance_entries e3
                 where e3.unit_id=e.unit_id and e3.candidate_id=e.candidate_id and e3.entry_date between '2026-09-01' and '2026-09-30'
                   and e3.id not in (select id from backup_kspg_cli4560_line_fix_20261203) limit 1),
  updated_at = now()
from (select x.id, c.employee_code from backup_kspg_cli4560_line_fix_20261203 x join candidates c on c.id=x.candidate_id) b
where e.id=b.id;
commit;
