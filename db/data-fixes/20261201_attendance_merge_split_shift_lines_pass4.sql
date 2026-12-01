-- Fourth pass (after aligning to contract shift) (01-Dec-2026, same rules) for lines across two sheet windows: merge attendance lines split between shift_hours 0 ("default")
-- and the contract's only duty length (8/10/12) for the same person/site/designation/reliever in
-- one sheet window (Sep-Oct 2026 sheets, payroll not processed). Exact same-day duplicates drop the
-- 0h copy (it was counted twice); differing same-day duplicates keep the most recent edit. Codes and
-- Extra Duty are not changed. Sites whose contract has several or no duty lengths are skipped.
-- Backup of every touched line: backup_attendance_split_shift_20261201_d.
begin;
create temp table g on commit drop as
with s as (select s.unit_id, s.period_start, s.period_end from attendance_sheets s where s.period_end >= '2026-09-01'),
x as (select s.unit_id, s.period_start, s.period_end, e.candidate_id, e.designation_id, coalesce(e.is_reliever,false) rel,
        max(e.shift_hours) filter (where e.shift_hours in (8,10,12)) sh,
        count(distinct e.shift_hours) filter (where e.shift_hours in (8,10,12)) nsh
      from s join attendance_entries e on e.unit_id=s.unit_id and e.entry_date between s.period_start and s.period_end
      group by 1,2,3,4,5,6 having bool_or(coalesce(e.shift_hours,0)=0) and bool_or(e.shift_hours in (8,10,12)))
select x.* from x
where nsh = 1
  and (select array_agg(distinct r.shift_hours)::numeric[] from contract_resources r join client_contracts cc on cc.id=r.contract_id
       where cc.unit_id=x.unit_id and cc.status='active' and r.designation_id is not distinct from x.designation_id) = array[sh]::numeric[]
  and not exists (select 1 from payroll_runs pr where pr.unit_id=x.unit_id and pr.period_start<=x.period_end and pr.period_end>=x.period_start
                  and pr.status ~ '(processed|finali[sz]ed|posted|paid)');

create temp table ge on commit drop as
select e.*, g.sh from attendance_entries e join g on e.unit_id=g.unit_id and e.candidate_id=g.candidate_id
  and e.designation_id is not distinct from g.designation_id and coalesce(e.is_reliever,false)=g.rel
  and e.entry_date between g.period_start and g.period_end
  and (coalesce(e.shift_hours,0)=0 or e.shift_hours=g.sh);

create table backup_attendance_split_shift_20261201_d as select * from attendance_entries where id in (select id from ge);
alter table backup_attendance_split_shift_20261201_d enable row level security;
revoke all on backup_attendance_split_shift_20261201_d from anon, authenticated;

-- same-day pairs (0h row a, explicit row b)
create temp table pairs on commit drop as
select a.id a_id, b.id b_id,
       (coalesce(a.code,'') = coalesce(b.code,'') and coalesce(a.ot_hours,0)::numeric = coalesce(b.ot_hours,0)::numeric) same,
       a.updated_at > b.updated_at a_newer
from ge a join ge b on b.unit_id=a.unit_id and b.candidate_id=a.candidate_id and b.entry_date=a.entry_date
  and b.designation_id is not distinct from a.designation_id and coalesce(b.is_reliever,false)=coalesce(a.is_reliever,false)
where coalesce(a.shift_hours,0)=0 and b.shift_hours=b.sh;

delete from attendance_entries where id in (select a_id from pairs where same or not a_newer);
delete from attendance_entries where id in (select b_id from pairs where not same and a_newer);

update attendance_entries e set shift_hours = ge.sh
from ge where e.id = ge.id and coalesce(e.shift_hours,0) = 0;
commit;
