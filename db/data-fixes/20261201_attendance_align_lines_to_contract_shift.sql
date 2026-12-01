-- Applied to production 01-Dec-2026 (owner confirmed "do it"): people whose line was split between
-- shift_hours 0 and an explicit duty that differs from the site's only contract duty (8h saved vs 12h
-- contract) are moved onto the contract duty, one line per person. Same-day duplicates keep the most
-- recently edited row (exact duplicates were counted twice). Codes and Extra Duty days are not changed.
-- Sites with no contract duty are skipped. Backup: backup_attendance_align_shift_20261201.
begin;
create temp table g on commit drop as
with s as (select s.unit_id, s.period_start, s.period_end from attendance_sheets s where s.period_end >= '2026-09-01'),
x as (select s.unit_id, s.period_start, s.period_end, e.candidate_id, e.designation_id, coalesce(e.is_reliever,false) rel
      from s join attendance_entries e on e.unit_id=s.unit_id and e.entry_date between s.period_start and s.period_end
      group by 1,2,3,4,5,6 having bool_or(coalesce(e.shift_hours,0)=0) and bool_or(e.shift_hours in (8,10,12))),
c as (select x.*, (select array_agg(distinct r.shift_hours)::numeric[] from contract_resources r join client_contracts cc on cc.id=r.contract_id
                   where cc.unit_id=x.unit_id and cc.status='active' and r.designation_id is not distinct from x.designation_id) cs from x)
select unit_id, period_start, period_end, candidate_id, designation_id, rel, cs[1] target from c
where array_length(cs,1)=1 and cs[1] in (8,10,12)
  and not exists (select 1 from payroll_runs pr where pr.unit_id=c.unit_id and pr.period_start<=c.period_end and pr.period_end>=c.period_start
                  and pr.payroll_status='processed');

create temp table ge on commit drop as
select e.*, g.target from attendance_entries e join g on e.unit_id=g.unit_id and e.candidate_id=g.candidate_id
  and e.designation_id is not distinct from g.designation_id and coalesce(e.is_reliever,false)=g.rel
  and e.entry_date between g.period_start and g.period_end;

create table backup_attendance_align_shift_20261201 as select * from attendance_entries where id in (select id from ge);
alter table backup_attendance_align_shift_20261201 enable row level security;
revoke all on backup_attendance_align_shift_20261201 from anon, authenticated;

-- one row per person/line/day: keep the most recently edited
delete from attendance_entries where id in (
  select id from (select id, row_number() over (partition by unit_id, candidate_id, designation_id, coalesce(is_reliever,false), entry_date
                                                order by updated_at desc, created_at desc, id) rn from ge) z where rn > 1);

update attendance_entries e set shift_hours = ge.target
from ge where e.id = ge.id and coalesce(e.shift_hours,0) <> ge.target;
commit;
