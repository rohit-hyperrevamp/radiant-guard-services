-- Applied 03-Dec-2026 (owner: "CLI287 PRESENT RATE AS FOR ALL AUTO MECH (INDIA) PVT. LTD. MAHARASHTRA").
-- Auto Mech rate sheet (locations Chakan, Khed, Waki, Plant 5), column "Present Rate Wef. 01-01-2025 To 31-12-2025":
--   Guard: Basic 14010 + Spl 2170, HRA 5% 809, EPF 2103.40, ESIC 552.14, LWF 6, Service 8% -> 21222.59
--   Supervisor: Basic 15025 + Spl 2170, HRA 5% 859.75, EPF 2235.35, ESIC 586.78, LWF 6, Service 8% -> 22553.51
--   (no clothing / bonus / leave / paid-holiday lines and no reliever charge in this column)
-- CLI1956 Khed was set on 02-Dec; its lines are copied to CLI287 Chakan, CLI288 Waki and CLI3917 Waki Plant V (same designation).
-- Each line keeps its own rupee round-off switch. Backup: backup_automech_present_20261203.
begin;
create table backup_automech_present_20261203 as
  select r.*, now() backed_up_at from public.contract_resources r
  join public.client_contracts cc on cc.id=r.contract_id and cc.status='active' join public.units u on u.id=cc.unit_id
  where u.code in ('CLI287','CLI288','CLI3917');
alter table backup_automech_present_20261203 enable row level security;
revoke all on backup_automech_present_20261203 from anon, authenticated;
update public.contract_resources t set components=s.components, employer_contributions=s.employer_contributions, benefits=s.benefits,
    deductions=s.deductions, gross=s.gross, updated_at=now()
  from public.contract_resources s
  join public.client_contracts sc on sc.id=s.contract_id and sc.status='active' join public.units su on su.id=sc.unit_id and su.code='CLI1956'
  where t.id in (select id from backup_automech_present_20261203) and t.designation_id = s.designation_id;
update public.contract_reviews cr set notes=coalesce(nullif(cr.notes,''),'')||E'\n'||'Set to Auto Mech Present Rate wef 01-01-2025 (Guard 21222.59 / Supervisor 22553.51) on owner instruction 03-Dec-2026', updated_at=now()
  from backup_automech_present_20261203 b where cr.contract_id=b.contract_id and cr.review_period='2026-09';
commit;
