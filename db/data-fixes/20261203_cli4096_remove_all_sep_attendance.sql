-- Applied 03-Dec-2026 (owner, confirmed twice: remove every attendance from CLI4096 "Poonawalla Fincorp Limited" for September 2026).
-- All remaining September-2026 attendance rows on CLI4096 removed (72 people; 49507 was removed earlier today). The site's
-- September sheet / payroll run stay as empty drafts; October (approved) is not touched. Regular / reliever on each person's
-- other sites is re-decided by the attendance rule. Backup of every removed row: backup_cli4096_sep_all_20261203.
create table backup_cli4096_sep_all_20261203 as
  select e.*, now() backed_up_at from public.attendance_entries e
  where e.unit_id=(select id from public.units where code='CLI4096') and e.entry_date between '2026-09-01' and '2026-09-30';
alter table backup_cli4096_sep_all_20261203 enable row level security;
revoke all on backup_cli4096_sep_all_20261203 from anon, authenticated;
delete from public.attendance_entries e where e.id in (select id from backup_cli4096_sep_all_20261203);
