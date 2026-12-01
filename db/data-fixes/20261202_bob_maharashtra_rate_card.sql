-- Applied to production 02-Dec-2026 (owner instruction: check Bank of Baroda Maharashtra rates + area mapping from
-- "Rates BOB Salary and Billing Details 2026" (PUNE- SG (Branches) column, from 01-Apr-2026) and
-- "BOB Bank Pan India Salary_ Master_MIS April-2026" (Maharashtra sheet, Wage Str A/B/C) and update only those).
-- Card (un-armed SG, 26 days): A 26208 -> 30341.74 | B 23868 -> 27779.97 | C 20306 (+ESIC 3.25%, Bonus 8.33%) -> 26056.13;
-- PF 12% / EDLI 0.5% / Admin 0.5% capped at 25000, Management Fee 3%.
-- 80 of 90 MIS sites already matched. Fixed here, copying the full structure from a matching sibling of the same area
-- (A = CLI986, B = CLI1994, C = CLI3877):
--   A, old PF 13% @15000 structure: CLI2437, CLI2439, CLI2709
--   B, old PF 13% @15000 structure: CLI3460, CLI3560, CLI3685, CLI3686
--   MIS area C (ESIC) but carrying area B rate: CLI2820, CLI3887, CLI3923
-- Billing day base set to Fixed 26 Days (card "Billing Rate 26 Days") where it was Days Minus Four:
--   CLI3460, CLI3560, CLI3685, CLI3686, CLI1010. Payroll day bases left unchanged.
-- Backup: backup_bob_mh_rates_20261202.
begin;
create temp table m(code text, tpl text, copy boolean) on commit drop;
insert into m values
 ('CLI2437','CLI986',true),('CLI2439','CLI986',true),('CLI2709','CLI986',true),
 ('CLI3460','CLI1994',true),('CLI3560','CLI1994',true),('CLI3685','CLI1994',true),('CLI3686','CLI1994',true),
 ('CLI2820','CLI3877',true),('CLI3887','CLI3877',true),('CLI3923','CLI3877',true),
 ('CLI1010',null,false);
create temp table tgt on commit drop as
 select m.*, r.id rid, (select r2.id from contract_resources r2 join client_contracts c2 on c2.id=r2.contract_id and c2.status='active' join units u2 on u2.id=c2.unit_id where u2.code=m.tpl) tid
 from m join units u on u.code=m.code join client_contracts cc on cc.unit_id=u.id and cc.status='active' join contract_resources r on r.contract_id=cc.id;
do $$ begin if (select count(*) from tgt)<>11 or exists(select 1 from tgt where copy and tid is null) then raise exception 'unexpected target set'; end if; end $$;
create table backup_bob_mh_rates_20261202 as select r.*, now() backed_up_at from contract_resources r where id in (select rid from tgt);
alter table backup_bob_mh_rates_20261202 enable row level security;
revoke all on backup_bob_mh_rates_20261202 from anon, authenticated;
update contract_resources t set components=s.components, benefits=s.benefits, deductions=s.deductions, employer_contributions=s.employer_contributions,
  gross=s.gross, round_off_totals=s.round_off_totals, round_off_final=s.round_off_final, updated_at=now()
 from tgt join contract_resources s on s.id=tgt.tid where t.id=tgt.rid and tgt.copy;
update contract_resources set billing_day_base_id='abea52aa-6151-4d0a-9209-f102d3ecf226', updated_at=now()
 where id in (select rid from tgt) and billing_day_base_id is distinct from 'abea52aa-6151-4d0a-9209-f102d3ecf226';
update contract_reviews r set notes=coalesce(nullif(r.notes,''),'')||E'\n'||'BOB Maharashtra rate card 01-Apr-2026 + MIS area mapping applied 02-Dec-2026 (owner instruction)', updated_at=now()
 from tgt join contract_resources cr on cr.id=tgt.rid where r.contract_id=cr.contract_id and r.review_period='2026-09';
commit;
