-- Applied 03-Dec-2026 (owner: match the Lodha client rate structure to "Macrotech_Developers_Ltd_Lodha_Rate_MIS (2).xlsx").
-- Sites CLI2738, CLI2739, CLI2740, CLI2741, CLI2742, CLI4452 (Facility Attendant 12 hrs + Lady Facility Attendant 8 hrs):
--   Lady Facility Attendant 8 hrs: already matched the list on all six (Basic 10021 + DA 3900 ... 21230.00) - unchanged.
--   Facility Attendant 12 hrs: list line items Basic 11562.69, DA 4500, HRA 5621.94, Additional 4 hrs 513.60, Leave 4% 642.51,
--     PH 1% 160.63, Uniform 576.92, Washing 346.15, Bonus 8.33% 1338.02 (gross 25262.47), EPF 1950, ESIC 522.04, LWF 12.50,
--     Management fee 1964.46 -> 29711.47 (the list's "Total Cost" column prints 29842.32, which its own line items do not add up to).
--   CLI2738-2742 already carried these line items; rupee round-off switched off on CLI2738/2739/2742 so all bill the same paise.
--   CLI4452 had a different structure (Basic 10021 + 16.67% reliever, 29842.32) -> replaced with the list line items
--   (copied from CLI2740's identical line). Backup: backup_lodha_rate_mis_20261203.
begin;
create table backup_lodha_rate_mis_20261203 as
  select r.*, now() backed_up_at from public.contract_resources r
  join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' join public.units u on u.id=cc.unit_id
  join public.designations d on d.id=r.designation_id
  where u.code in ('CLI2738','CLI2739','CLI2740','CLI2741','CLI2742','CLI4452') and d.name='Facility Attendant' and r.shift_hours=12;
alter table backup_lodha_rate_mis_20261203 enable row level security;
revoke all on backup_lodha_rate_mis_20261203 from anon, authenticated;
update public.contract_resources t set components=s.components, employer_contributions=s.employer_contributions, benefits=s.benefits,
    deductions=s.deductions, gross=s.gross, round_off_totals=s.round_off_totals, round_off_final=false, updated_at=now()
  from public.contract_resources s
  where s.id=(select b.id from backup_lodha_rate_mis_20261203 b join public.client_contracts cc on cc.id=b.contract_id join public.units u on u.id=cc.unit_id where u.code='CLI2740')
    and t.id=(select b.id from backup_lodha_rate_mis_20261203 b join public.client_contracts cc on cc.id=b.contract_id join public.units u on u.id=cc.unit_id where u.code='CLI4452');
update public.contract_resources r set round_off_final=false, updated_at=now()
  where r.id in (select id from backup_lodha_rate_mis_20261203) and r.round_off_final;
commit;
