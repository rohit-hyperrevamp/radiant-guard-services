-- Applied to production 02-Dec-2026 (owner: "wherever WO toggle is on, turn it off"): "Count Week Off (WO) as Present days"
-- switched off on every client contract. Root cause found on CLI3375 (CON13198): with the switch on, paid weekly offs were
-- also counted, paid and billed as Present duties on 26-day contracts whose monthly rate already covers them.
-- Backup of the affected contracts: backup_wo_as_present_20261202.
begin;
create table backup_wo_as_present_20261202 as
  select id, contract_code, unit_id, status, wo_as_present, now() as backed_up_at from public.client_contracts where wo_as_present;
alter table backup_wo_as_present_20261202 enable row level security;
revoke all on backup_wo_as_present_20261202 from anon, authenticated;
update public.client_contracts set wo_as_present = false where wo_as_present;
commit;
