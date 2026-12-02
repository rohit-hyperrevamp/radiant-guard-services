-- Applied 02-Dec-2026 (owner instruction): every ICICI Bank contract line divides by "Actual Days in Month" only --
-- Payroll Days and Billing Days both set to Actual Days in Month (was Days Minus Four / Fixed 26). Includes the CLI402
-- rate revision effective from 01-Sep-2026. Backup: backup_icici_day_bases_20261202.
-- Note: trigger zz_contract_resources_rebalance_attendance re-shapes recent unprocessed attendance to the new payroll-day cap.
begin;
create table backup_icici_day_bases_20261202 as
  select 'contract_resources' tbl, r.id, r.payroll_day_base_id, r.billing_day_base_id, now() backed_up_at
  from public.contract_resources r join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' and cc.record_type='client'
  join public.units u on u.id=cc.unit_id join public.customers cu on cu.id=u.customer_id where cu.name ilike '%icici%'
  union all
  select 'contract_rate_revisions', v.id, v.payroll_day_base_id, v.billing_day_base_id, now()
  from public.contract_rate_revisions v join public.contract_resources r on r.id=v.resource_id join public.client_contracts cc on cc.id=r.contract_id and cc.status='active'
  join public.units u on u.id=cc.unit_id join public.customers cu on cu.id=u.customer_id
  where cu.name ilike '%icici%' and v.status <> 'expired';
alter table backup_icici_day_bases_20261202 enable row level security;
revoke all on backup_icici_day_bases_20261202 from anon, authenticated;
update public.contract_resources r set payroll_day_base_id='e23708c1-250e-4440-b76d-1c2c63a99218', billing_day_base_id='c82178db-3864-471f-b078-1510ea49a2f9', updated_at=now()
  from backup_icici_day_bases_20261202 b where b.tbl='contract_resources' and r.id=b.id;
update public.contract_rate_revisions v set payroll_day_base_id='e23708c1-250e-4440-b76d-1c2c63a99218', billing_day_base_id='c82178db-3864-471f-b078-1510ea49a2f9', updated_at=now()
  from backup_icici_day_bases_20261202 b where b.tbl='contract_rate_revisions' and v.id=b.id;
commit;
