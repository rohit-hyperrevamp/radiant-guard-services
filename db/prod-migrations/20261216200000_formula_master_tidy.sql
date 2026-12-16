-- Formula master tidy (owner 16-Dec): one item per calculation, consistent names, right side.
-- Same-amount copies of the SAME head are merged into the most-used item (ids re-pointed in
-- contract_resources, contract_rate_revisions incl. salary_structure, employee_wages; the copy is
-- switched off, never deleted). Different heads with equal maths (Bonus vs Leave, EDLI vs EPF
-- admin, Gratuity vs Uniform…) stay separate on purpose — compliance heads differ.
create table if not exists _bak_formula_tidy_cc_20261216 as select * from cost_components;
create table if not exists _bak_formula_tidy_cr_20261216 as select id, components, benefits, deductions, employer_contributions, salary_structure from contract_resources;
create table if not exists _bak_formula_tidy_crr_20261216 as select id, components, benefits, deductions, employer_contributions, salary_structure from contract_rate_revisions;
create table if not exists _bak_formula_tidy_ew_20261216 as select id, components, benefits, deductions, employer_contributions from employee_wages;
do $$ declare t text; begin
  foreach t in array array['_bak_formula_tidy_cc_20261216','_bak_formula_tidy_cr_20261216','_bak_formula_tidy_crr_20261216','_bak_formula_tidy_ew_20261216'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop; end $$;

create temp table _merge(old_id uuid, new_id uuid) on commit drop;
insert into _merge values
  ('c0df47e9-5537-4363-8ec8-61cfc662ca6d','cc152250-0001-4001-8001-000000000005'), -- MSGB Levy → Guard Board Levy 3% (Basic + DA)
  ('c9fbb657-95e7-48d2-ae0f-7105af12676a','cc152370-0001-4001-8001-000000000001'), -- EE 12% of Basic + DA → EE EPF 12% (Basic + DA)
  ('4c67a437-7b8f-4dcb-a087-59b23a5b305e','cc161330-0001-4001-8001-000000000001'), -- EE ESIC 0.75% (Basic + DA, max) → EE ESIC 0.75% (Basic + DA)
  ('d6f05906-bd8c-4491-bdee-b83847fad0b7','cc161330-0001-4001-8001-000000000002'), -- ER ESIC 3.25% (Basic + DA, max) → ER ESIC 3.25% (Basic + DA)
  ('3ceb8dbb-2948-437e-b6e7-55ed920aafb0','63470a08-e33d-4d9d-8f55-9ed9baeca17d'), -- ER ESIC 3.25% (Basic + DA + HRA, max) → ER ESIC 3.25% (Basic + DA + HRA)
  ('03d34c22-9d21-4204-acf5-464caa60a29b','cc119500-0001-4001-8001-000000000003'); -- Management Fee 7% (Total CTC) → Management Fee 6% (CTC + 1/6th Reliever) — same amount

do $$ declare m record; begin
  set local session_replication_role = replica; -- re-point only: no rate/attendance re-runs
  for m in select * from _merge loop
    update contract_resources set
      components = replace(components::text, m.old_id::text, m.new_id::text)::jsonb,
      benefits = replace(benefits::text, m.old_id::text, m.new_id::text)::jsonb,
      deductions = replace(deductions::text, m.old_id::text, m.new_id::text)::jsonb,
      employer_contributions = replace(employer_contributions::text, m.old_id::text, m.new_id::text)::jsonb,
      salary_structure = replace(salary_structure::text, m.old_id::text, m.new_id::text)::jsonb
    where (coalesce(components::text,'')||coalesce(benefits::text,'')||coalesce(deductions::text,'')||coalesce(employer_contributions::text,'')||coalesce(salary_structure::text,'')) like '%'||m.old_id||'%';
    update contract_rate_revisions set
      components = replace(components::text, m.old_id::text, m.new_id::text)::jsonb,
      benefits = replace(benefits::text, m.old_id::text, m.new_id::text)::jsonb,
      deductions = replace(deductions::text, m.old_id::text, m.new_id::text)::jsonb,
      employer_contributions = replace(employer_contributions::text, m.old_id::text, m.new_id::text)::jsonb,
      salary_structure = replace(salary_structure::text, m.old_id::text, m.new_id::text)::jsonb
    where (coalesce(components::text,'')||coalesce(benefits::text,'')||coalesce(deductions::text,'')||coalesce(employer_contributions::text,'')||coalesce(salary_structure::text,'')) like '%'||m.old_id||'%';
    update employee_wages set
      components = replace(components::text, m.old_id::text, m.new_id::text)::jsonb,
      benefits = replace(benefits::text, m.old_id::text, m.new_id::text)::jsonb,
      deductions = replace(deductions::text, m.old_id::text, m.new_id::text)::jsonb,
      employer_contributions = replace(employer_contributions::text, m.old_id::text, m.new_id::text)::jsonb
    where (coalesce(components::text,'')||coalesce(benefits::text,'')||coalesce(deductions::text,'')||coalesce(employer_contributions::text,'')) like '%'||m.old_id||'%';
  end loop;
end $$;

-- Merged copies, unused client-named statutory copies and a wrong-side copy: off (kept for history).
update cost_components set enabled = false, updated_at = now()
where id in (select old_id from _merge)
   or id in ('baf10000-0001-4001-8001-000000000005','baf10000-0001-4001-8001-000000000006', -- Bajaj EE EPF / EE ESIC (unused)
             'baf10000-0001-4001-8001-000000000001','baf10000-0001-4001-8001-000000000002', -- Bajaj ER EPF / ER ESIC (unused)
             'c642f339-478c-4a67-a270-3345f405db66');                                      -- "EE ESIC 3.25%" (3.25% is the employer rate; ER copy exists)

-- One naming style: "EE|ER Head N% (Base, cap ₹X)", no client names.
update cost_components set name = v.new_name, updated_at = now()
from (values
  ('EE PF 12% Cap 25000', 'EE EPF 12% (Basic + DA, cap ₹25,000)'),
  ('ER EPF 13% CAP 25000', 'ER EPF 13% (Basic + DA, cap ₹25,000)'),
  ('ER EPF 13% (Flat 15000)', 'ER EPF 13% (fixed on ₹15,000)'),
  ('ER ESIC — Ineligible (Zero)', 'ER ESIC 0% (not eligible)'),
  ('Bajaj Leave with Wages 7% (Basic + DA)', 'Leave with Wages 7% (Basic + DA, sheet amount)'),
  ('Bajaj Reliever Charges 16.67% (Total CTC)', 'Reliever Charges 16.67% (Total CTC, sheet amount)'),
  ('Bajaj Bonus / Exgratia 8.33 pct (Basic + DA) — Source Sheet Amount', 'Bonus / Exgratia 8.33% (Basic + DA, sheet amount)')
) v(old_name, new_name)
where cost_components.name = v.old_name and enabled;

-- Right side: EE items list under deductions only, ER items under employer contributions only.
update cost_components set party = 'employee', updated_at = now() where party = 'both' and name ~ '^EE (EPF|ESIC|PF) ';
update cost_components set party = 'employer', updated_at = now() where party = 'both' and name ~ '^ER (EPF|ESIC|LWF) ';
