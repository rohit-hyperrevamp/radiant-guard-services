-- Applied 03-Dec-2026 (owner: CLI4476 is not L&T - its organisation is Gurukrupa Motors Private Limited).
-- New organisation ORG395 GURUKRUPA MOTORS PRIVATE LIMITED created (same shape as ORG388 Gurukrupa Cars); CLI4476 moved to it
-- from ORG259 L&T Finance Holdings Limited. Address / state / GSTIN on the site not changed (owner to supply).
-- Previous customer_id is in backup_cli4476_rename_20261203.
begin;
insert into public.customers (code, name, short_name, status)
  select 'ORG395', 'GURUKRUPA MOTORS PRIVATE LIMITED', 'GURUKRUPA MOTORS PRI', 'active'
  where not exists (select 1 from public.customers where code='ORG395' or name='GURUKRUPA MOTORS PRIVATE LIMITED');
update public.units set customer_id=(select id from public.customers where name='GURUKRUPA MOTORS PRIVATE LIMITED'), updated_at=now()
  where code='CLI4476';
select nextval('public.charter_units_gen_seq');
commit;
