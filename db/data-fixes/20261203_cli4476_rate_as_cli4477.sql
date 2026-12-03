-- Applied 03-Dec-2026 (owner: CLI4476 Gurukrupa Motors must follow the rate structure of CLI4477 Gurukrupa Cars).
-- CLI4476 CON16263 Security Guard line now carries the same structure as CLI4477 CON16262 (the "Gurukrupa Motors Pvt Ltd" quotation,
-- 01-Jul..31-Dec-2026): pay items were already equal (gross 16017.47); added LWF 12.50, Gratuity 4.81% 634.27, Reliever 16.67%
-- 3175.19 and Management fee 8% 1777.80 -> 24000.29 per month (was 18400.53). Day bases / rounding copied too. The same rate
-- card image is attached to CON16263. Backup: backup_cli4476_rate_20261203.
begin;
create table backup_cli4476_rate_20261203 as
  select r.*, now() backed_up_at from public.contract_resources r join public.client_contracts cc on cc.id=r.contract_id and cc.status='active'
  where cc.unit_id=(select id from public.units where code='CLI4476');
alter table backup_cli4476_rate_20261203 enable row level security;
revoke all on backup_cli4476_rate_20261203 from anon, authenticated;
update public.contract_resources t set
  components=s.components, employer_contributions=s.employer_contributions, benefits=s.benefits, deductions=s.deductions,
  gross=s.gross, round_off_totals=s.round_off_totals, round_off_final=s.round_off_final,
  payroll_day_base_id=s.payroll_day_base_id, billing_day_base_id=s.billing_day_base_id, updated_at=now()
from (select r.* from public.contract_resources r join public.client_contracts cc on cc.id=r.contract_id and cc.status='active'
      where cc.unit_id=(select id from public.units where code='CLI4477')) s
where t.id in (select id from backup_cli4476_rate_20261203) and t.designation_id=s.designation_id;
insert into public.contract_copies (contract_id, storage_path, file_name, sources, review_period)
  select (select contract_id from backup_cli4476_rate_20261203 limit 1), cp.storage_path, 'Rate card - Gurukrupa Motors Pvt Ltd (Jul-Dec 2026).jpeg',
         '[{"file":"Gurukripa .jpeg","label":"Quotation as per Maharashtra Minimum Wages - Gurukrupa Motors Pvt Ltd (same card as CLI4477)"}]'::jsonb, '2026-09'
  from public.contract_copies cp join public.client_contracts cc on cc.id=cp.contract_id
  where cc.unit_id=(select id from public.units where code='CLI4477')
    and not exists (select 1 from public.contract_copies x where x.contract_id=(select contract_id from backup_cli4476_rate_20261203 limit 1) and x.storage_path=cp.storage_path)
  limit 1;
update public.contract_reviews cr set notes=coalesce(nullif(cr.notes,''),'')||E'\n'||'Site is Gurukrupa Motors (not L&T): rate structure copied from CLI4477 Gurukrupa Cars on owner instruction 03-Dec-2026 -> 24000.29', updated_at=now()
  where cr.contract_id=(select contract_id from backup_cli4476_rate_20261203 limit 1);
commit;
