-- Applied 02-Dec-2026 (owner instruction): revert -- "Invoice Present limit — Billing Days x strength"
-- (contract_resources.invoice_present_cap) switched OFF on every active L&T Finance Holdings Limited contract line
-- (including the one line that had it on before 20261202_lt_invoice_present_cap_on.sql).
-- Values just before this change: backup_lt_present_cap_off_20261202.
begin;
create table backup_lt_present_cap_off_20261202 as
  select r.id, r.contract_id, r.invoice_present_cap, now() backed_up_at
  from public.contract_resources r join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' and cc.record_type='client'
  join public.units u on u.id=cc.unit_id join public.customers cu on cu.id=u.customer_id
  where cu.name = 'L&T Finance Holdings Limited';
alter table backup_lt_present_cap_off_20261202 enable row level security;
revoke all on backup_lt_present_cap_off_20261202 from anon, authenticated;
update public.contract_resources r set invoice_present_cap=false, updated_at=now()
  from backup_lt_present_cap_off_20261202 b where r.id=b.id and r.invoice_present_cap is distinct from false;
commit;
