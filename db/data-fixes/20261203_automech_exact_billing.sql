-- Applied 03-Dec-2026 (owner: Auto Mech Maharashtra sites bill the exact figure). Rupee "round off final" switched off on every
-- active Auto Mech contract line (CLI287, CLI288, CLI1956; CLI3917 already exact) -> Guard 21222.58 / Supervisor 22553.51.
-- Backup: backup_automech_exact_20261203.
begin;
create table backup_automech_exact_20261203 as
  select r.id, r.round_off_final, now() backed_up_at from public.contract_resources r
  join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' join public.units u on u.id=cc.unit_id
  where u.code in ('CLI287','CLI288','CLI3917','CLI1956');
alter table backup_automech_exact_20261203 enable row level security;
revoke all on backup_automech_exact_20261203 from anon, authenticated;
update public.contract_resources r set round_off_final=false, updated_at=now()
  from backup_automech_exact_20261203 b where r.id=b.id and r.round_off_final;
commit;
