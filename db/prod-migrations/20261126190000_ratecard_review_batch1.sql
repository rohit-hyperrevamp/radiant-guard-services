-- Rate-card review batch 1 (Sep-2026 contracts). Rate card is the source of
-- truth; each change below is the card's figure replacing ours.
begin;

create table if not exists backup_ratecard_review_batch1_20261126 as
select cr.* from contract_resources cr join client_contracts cc on cc.id = cr.contract_id
where cc.contract_code in ('CON14290', 'CON14128');

-- CLI319 CON14290 Security Guard (card 01/01/2026-30/06/2026):
-- Basic 12,795.12 (ours 12,795) and Bonus 8.33% on 7,000 = 583.10 (ours 583).
update contract_resources cr
set components = (
  select jsonb_agg(case
    when e->>'name' = 'Basic' then jsonb_set(e, '{amount}', '12795.12'::jsonb)
    when e->>'name' = 'Bonus' then jsonb_set(e, '{amount}', '583.10'::jsonb)
    else e end order by o)
  from jsonb_array_elements(cr.components) with ordinality t(e, o)),
  gross = 17849.60
from client_contracts cc
where cc.id = cr.contract_id and cc.contract_code = 'CON14290';

-- CLI1249 CON14128 Security Guard (card 01/01/2026-30/06/2026): salary is
-- "For 26 Days" (billing stays 30 days). Payroll divisor Fixed 30 -> Fixed 26.
update contract_resources cr
set payroll_day_base_id = (select id from payroll_day_bases where code = 'FIXED_26')
from client_contracts cc
where cc.id = cr.contract_id and cc.contract_code = 'CON14128';

commit;
