-- Applied 03-Dec-2026 (owner: where attendance is recorded before the joining date, move the joining date back).
-- CLI4560 KSPG Takwe: 3 employees had worked days (P/PH/WO or extra duty) before candidates.preferred_joining_date (the DOJ the
-- sheet shows); DOJ set to their first worked day on any site: 49572 Parag Gogoi 29-Sep -> 04-Sep-2026,
-- 49573 Pawar Kisan Baban 29-Sep -> 16-Sep-2026, 49779 Sagar Dnyaneshwar Kumbhar 13-Oct -> 01-Oct-2026.
-- Backup: backup_cli4560_doj_20261203.
begin;
create table backup_cli4560_doj_20261203 as
  select c.id, c.employee_code, c.preferred_joining_date old_doj,
    (select min(e.entry_date) from attendance_entries e where e.candidate_id=c.id and (e.code in ('P','PH','WO','W') or coalesce(e.ot_hours,0)>0)) new_doj, now() backed_up_at
  from candidates c where c.employee_code in ('49572','49573','49779');
alter table backup_cli4560_doj_20261203 enable row level security;
revoke all on backup_cli4560_doj_20261203 from anon, authenticated;
update candidates c set preferred_joining_date=b.new_doj, updated_at=now() from backup_cli4560_doj_20261203 b where c.id=b.id and b.new_doj < c.preferred_joining_date;
commit;
