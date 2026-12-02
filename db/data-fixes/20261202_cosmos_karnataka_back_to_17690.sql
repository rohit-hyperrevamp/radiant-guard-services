-- Applied 02-Dec-2026 (owner: Cosmos Karnataka -- "use 17690.25 this rate").
-- CLI920 Maruti Galli / CLI921 Tilakwadi restored to the Karnataka Zone II "Security Guard" column (not "Revised"):
-- Total A 11795.68 (Basic 10010 + Spl 1785.68), PH 1% 117.96, EPF 13% 1533.44, ESIC 3.25% of B 387.19, Gratuity 4.81% 567.37,
-- Uniform 125, Bonus 982.58, Leave 4% 471.83, Washing 100, LWF 1, Service charge 1608.20 -> 17690.25.
-- Lines restored from backup_cosmos_rates_20261202 (their state before today's change). Current (revised) lines kept in backup_cosmos_kar_revised_20261202.
begin;
create table backup_cosmos_kar_revised_20261202 as select r.*, now() backed_up_at from public.contract_resources r
  where id in (select b.id from backup_cosmos_rates_20261202 b join public.client_contracts cc on cc.id=b.contract_id join public.units u on u.id=cc.unit_id where u.code in ('CLI920','CLI921'));
alter table backup_cosmos_kar_revised_20261202 enable row level security;
revoke all on backup_cosmos_kar_revised_20261202 from anon, authenticated;
update public.contract_resources r set components=b.components, employer_contributions=b.employer_contributions, deductions=b.deductions, benefits=b.benefits,
  gross=b.gross, round_off_totals=b.round_off_totals, round_off_final=b.round_off_final, updated_at=now()
  from backup_cosmos_rates_20261202 b where r.id=b.id and r.id in (select id from backup_cosmos_kar_revised_20261202);
commit;
