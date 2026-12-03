-- Applied 03-Dec-2026 (owner: remove it). CLI4565 Bajaj Electricals Telangana, Sep-2026 sheet: the attached "attendance card"
-- CLI4565.pdf was tax invoice TS-AUG26-27-0065 (Aug bill), bulk-uploaded 29-Nov-2026 06:06 IST from a search folder copy marked
-- "verify". Card record removed (stored file kept in attendance-cards bucket at the same path). Backup: backup_cli4565_card_20261203.
begin;
create table backup_cli4565_card_20261203 as
  select c.*, now() backed_up_at from public.attendance_card_copies c where c.id = '04950d78-6ad6-4ea3-b185-4b954daff695';
alter table backup_cli4565_card_20261203 enable row level security;
revoke all on backup_cli4565_card_20261203 from anon, authenticated;
delete from public.attendance_card_copies where id = '04950d78-6ad6-4ea3-b185-4b954daff695';
commit;
