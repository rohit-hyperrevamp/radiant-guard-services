-- Applied 02-Dec-2026 (owner: find the real attendance for CLI4687 BOB Wadi Baroda, replace the card, fix the attendance).
-- 1) CLI4687 card replaced: the uploaded "CLI4687.pdf" (29-Nov bulk upload) was a Radiant system summary for CLI4638 BOB N Wadia
--    College, not a client card. Now the client-signed Wadi Baroda September muster ("Wadi.jpeg", BOB Gujarat folder):
--    36134 Vipulsinh Dilipsinh Zala, Armed Guard, P all days except H 6/13/20/27, 26 P + 1 OT = 27. Old file kept in storage.
-- 2) 36134 had a regular-site pin for CLI2833 (Sep) and, 19 s later, a "reliever" choice for CLI2833 (Sep) -> every day was
--    saved as reliever ED. Removed the contradictory reliever choice (pin kept) and re-ran apply_guard_attendance_rules.
-- Backup: backup_cli4687_card_36134_choice_20261202 (card row + role choice row as JSON).
begin;
create table backup_cli4687_card_36134_choice_20261202 as
  select 'attendance_card_copies' tbl, to_jsonb(c) row_data, now() backed_up_at from public.attendance_card_copies c where c.id='390fa169-1f7c-4af3-b9a4-3b45b02c9ea3'
  union all
  select 'attendance_role_choices', to_jsonb(rc), now() from public.attendance_role_choices rc
   where rc.candidate_id='e16a791b-c0ac-4c05-ab12-9bda75e000b4' and rc.month='2026-09-01' and rc.unit_id='cc487fd8-16b4-43f8-9719-765b848de30d' and rc.is_reliever;
alter table backup_cli4687_card_36134_choice_20261202 enable row level security;
revoke all on backup_cli4687_card_36134_choice_20261202 from anon, authenticated;
update public.attendance_card_copies set storage_path='cards/2026-09/CLI4687-8306be402c78.jpeg', file_name='CLI4687 attendance card Sep 2026 - Wadi.jpeg',
  sources='[{"file":"06. Bank Of Baroda Sep 2026/BOB Attendance Sep 2026/2 Gujarat/Pradeep parihaar/Wadi.jpeg","label":"Wadi.jpeg (client-signed, BOB Wadi Baroda Sep 2026)"}]'::jsonb,
  check_status='matched', check_summary='{"checked_on":"2026-12-02","card":"36134 Vipulsinh Dilipsinh Zala Armed Guard 26 P + 1 OT = 27 (H 6/13/20/27)","note":"Replaced a Radiant system summary for CLI4638 that had been uploaded as CLI4687.pdf"}'::jsonb
  where id='390fa169-1f7c-4af3-b9a4-3b45b02c9ea3';
delete from public.attendance_role_choices rc
  where rc.candidate_id='e16a791b-c0ac-4c05-ab12-9bda75e000b4' and rc.month='2026-09-01' and rc.unit_id='cc487fd8-16b4-43f8-9719-765b848de30d' and rc.is_reliever;
select public.apply_guard_attendance_rules('e16a791b-c0ac-4c05-ab12-9bda75e000b4', '2026-09-01', '2026-09-30');
commit;
