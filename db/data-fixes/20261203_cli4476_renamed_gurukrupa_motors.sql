-- Applied 03-Dec-2026 (owner: rename CLI4476 to GURUKRUPA MOTORS PRIVATE LIMITED (GURUKRUPA MOTORS PRIVATE LIMITED)).
-- Was "L&T FINANCE LTD- GHATKESAR" (name, billing name, shipping name). Organisation, address and contract CON16263 not changed.
-- Backup: backup_cli4476_rename_20261203.
begin;
create table backup_cli4476_rename_20261203 as select id, code, name, billing_name, shipping_name, customer_id, now() backed_up_at from public.units where code='CLI4476';
alter table backup_cli4476_rename_20261203 enable row level security;
revoke all on backup_cli4476_rename_20261203 from anon, authenticated;
update public.units set
  name='GURUKRUPA MOTORS PRIVATE LIMITED (GURUKRUPA MOTORS PRIVATE LIMITED)',
  billing_name=case when billing_name='L&T FINANCE LTD- GHATKESAR' then 'GURUKRUPA MOTORS PRIVATE LIMITED' else billing_name end,
  shipping_name=case when shipping_name='L&T FINANCE LTD- GHATKESAR' then 'GURUKRUPA MOTORS PRIVATE LIMITED' else shipping_name end,
  updated_at=now()
where code='CLI4476';
select nextval('public.charter_units_gen_seq');
commit;
