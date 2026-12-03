-- Applied 03-Dec-2026 (owner: CLI4476 Gurukrupa Motors must match CLI4477 Gurukrupa Cars, including the payroll window).
-- Contract CON16263 (and the site's mapping) moved from L&T's "21 to 20" window to "1 to 30/31", the window CLI4477 uses.
-- Its saved September sheet was already 01..30-Sep, so no sheet changes. Backup: backup_cli4476_window_20261203.
begin;
create table backup_cli4476_window_20261203 as
  select 'client_contracts' tbl, cc.id, cc.payroll_window_id old_window, now() backed_up_at from public.client_contracts cc
    where cc.unit_id=(select id from public.units where code='CLI4476') and cc.status='active'
  union all select 'units', u.id, u.mapping_payroll_window_id, now() from public.units u where u.code='CLI4476';
alter table backup_cli4476_window_20261203 enable row level security;
revoke all on backup_cli4476_window_20261203 from anon, authenticated;
update public.client_contracts set payroll_window_id='9676d05d-fbb3-4d9a-bdca-b4b9ac65db0c', updated_at=now()
  where id in (select id from backup_cli4476_window_20261203 where tbl='client_contracts');
update public.units set mapping_payroll_window_id='9676d05d-fbb3-4d9a-bdca-b4b9ac65db0c', updated_at=now() where code='CLI4476';
select nextval('public.charter_units_gen_seq');
commit;
