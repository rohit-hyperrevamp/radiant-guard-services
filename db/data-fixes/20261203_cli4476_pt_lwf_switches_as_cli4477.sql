-- Applied 03-Dec-2026 (owner: match CLI4476 with CLI4477). Site switches enable_pt / enable_lwf turned off on CLI4476
-- Gurukrupa Motors, as on CLI4477 Gurukrupa Cars (both were on, left from the L&T setup). Contract deduction lines unchanged.
-- Backup: backup_cli4476_pt_lwf_20261203.
begin;
create table backup_cli4476_pt_lwf_20261203 as select id, code, enable_pt, enable_lwf, pt_state, now() backed_up_at from public.units where code='CLI4476';
alter table backup_cli4476_pt_lwf_20261203 enable row level security;
revoke all on backup_cli4476_pt_lwf_20261203 from anon, authenticated;
update public.units set enable_pt=false, enable_lwf=false, updated_at=now() where code='CLI4476';
commit;
