-- Applied to production 02-Dec-2026 (owner instruction): switch ON "Invoice Present limit — Billing Days x strength"
-- (contract_resources.invoice_present_cap) on every active L&T Finance Holdings Limited contract line.
-- Backup of the previous values: backup_lt_present_cap_20261202.
begin;
create table backup_lt_present_cap_20261202 as
  select r.id, r.contract_id, r.invoice_present_cap, now() backed_up_at
  from public.contract_resources r join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' and cc.record_type='client'
  join public.units u on u.id=cc.unit_id join public.customers cu on cu.id=u.customer_id
  where cu.name = 'L&T Finance Holdings Limited';
alter table backup_lt_present_cap_20261202 enable row level security;
revoke all on backup_lt_present_cap_20261202 from anon, authenticated;
update public.contract_resources r set invoice_present_cap=true, updated_at=now()
  from backup_lt_present_cap_20261202 b where r.id=b.id and r.invoice_present_cap is distinct from true;
commit;
