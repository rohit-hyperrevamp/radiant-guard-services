-- Applied 03-Dec-2026 (owner: remove the CLI4096 September attendance so 49507 is not counted twice with CLI4471 Diu).
-- Step 1 (this file): 49507 Chauhan Kishorkumar Bhayabhai only - his 27 September rows on CLI4096 "Poonawalla Fincorp Limited"
-- (1..26 P + 27th ED, typed in on 10-Oct) removed; his real card days are on CLI4471 Diu (4..30-Sep, 27).
-- The other 72 people's September rows on CLI4096 are NOT touched here (many have no other site) - awaiting owner decision.
-- Backup: backup_cli4096_sep_49507_20261203.
create table backup_cli4096_sep_49507_20261203 as
  select e.*, now() backed_up_at from public.attendance_entries e
  where e.unit_id=(select id from public.units where code='CLI4096') and e.candidate_id=(select id from public.candidates where employee_code='49507')
    and e.entry_date between '2026-09-01' and '2026-09-30';
alter table backup_cli4096_sep_49507_20261203 enable row level security;
revoke all on backup_cli4096_sep_49507_20261203 from anon, authenticated;
delete from public.attendance_entries e where e.id in (select id from backup_cli4096_sep_49507_20261203);
