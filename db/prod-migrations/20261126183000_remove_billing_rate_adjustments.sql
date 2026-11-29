-- Contracts must mirror the signed rate card. "Billing Rate Adjustment" lines
-- (added to force contract billing to match issued invoices) are not rate-card
-- items: they sat in employer contributions, so they also distorted payroll
-- employer cost and the dashboard P&L. Remove every one from ACTIVE contracts
-- and their rate revisions, and refuse new ones from any source (UI, import,
-- bulk revision). Expired contracts are kept as historical records; their
-- existing lines may stay but cannot be added to or changed.
--
-- CLI1732 / CON16132 House Keeping also carried "Uniform Charges ₹1,812.50",
-- which existed only to be cancelled by its adjustment and is not on the rate
-- card (verified 26 Nov 2026), so it is removed with it.
begin;

create table if not exists backup_billing_rate_adjustments_20261126 as
select cr.* from contract_resources cr
join client_contracts cc on cc.id = cr.contract_id
where cc.status = 'active'
  and exists (select 1 from jsonb_array_elements(cr.employer_contributions) e
              where e->>'name' ilike 'billing rate adjustment%');

create table if not exists backup_billing_rate_adjustment_revisions_20261126 as
select r.* from contract_rate_revisions r
join contract_resources cr on cr.id = r.resource_id
join client_contracts cc on cc.id = cr.contract_id
where cc.status = 'active'
  and exists (select 1 from jsonb_array_elements(coalesce(r.employer_contributions, '[]'::jsonb)) e
              where e->>'name' ilike 'billing rate adjustment%');

create or replace function public._strip_billing_rate_adjustments(lines jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
  from jsonb_array_elements(coalesce(lines, '[]'::jsonb)) with ordinality t(e, o)
  where coalesce(e->>'name', '') not ilike 'billing rate adjustment%'
$$;

update contract_resources cr
set employer_contributions = public._strip_billing_rate_adjustments(cr.employer_contributions)
from client_contracts cc
where cc.id = cr.contract_id and cc.status = 'active'
  and exists (select 1 from jsonb_array_elements(cr.employer_contributions) e
              where e->>'name' ilike 'billing rate adjustment%');

update contract_rate_revisions r
set employer_contributions = public._strip_billing_rate_adjustments(r.employer_contributions)
from contract_resources cr join client_contracts cc on cc.id = cr.contract_id
where cr.id = r.resource_id and cc.status = 'active'
  and exists (select 1 from jsonb_array_elements(coalesce(r.employer_contributions, '[]'::jsonb)) e
              where e->>'name' ilike 'billing rate adjustment%');

-- CON16132 House Keeping: drop the now-orphaned Uniform Charges line.
update contract_resources
set employer_contributions = (
  select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
  from jsonb_array_elements(employer_contributions) with ordinality t(e, o)
  where not (e->>'name' = 'Uniform Charges' and (e->>'amount')::numeric = 1812.5))
where id = 'cf161320-0001-4001-8001-000000000002';

-- Guard: no source may add or change a billing-rate-adjustment line.
create or replace function public.reject_billing_rate_adjustments()
returns trigger language plpgsql as $$
declare
  new_adj jsonb := (select coalesce(jsonb_agg(e), '[]'::jsonb)
                    from jsonb_array_elements(coalesce(NEW.employer_contributions, '[]'::jsonb) || coalesce(NEW.benefits, '[]'::jsonb)) e
                    where e->>'name' ilike 'billing rate adjustment%');
  old_adj jsonb;
begin
  if jsonb_array_length(new_adj) = 0 then return NEW; end if;
  if TG_OP = 'UPDATE' then
    old_adj := (select coalesce(jsonb_agg(e), '[]'::jsonb)
                from jsonb_array_elements(coalesce(OLD.employer_contributions, '[]'::jsonb) || coalesce(OLD.benefits, '[]'::jsonb)) e
                where e->>'name' ilike 'billing rate adjustment%');
    -- Untouched historical lines on expired contracts may be re-saved as-is.
    if new_adj = old_adj then return NEW; end if;
  end if;
  raise exception 'Billing Rate Adjustment lines are not allowed: contracts must follow the rate card. Remove the adjustment and correct the rate-card components instead.'
    using errcode = 'P0001';
end $$;

drop trigger if exists aa_reject_billing_rate_adjustments on public.contract_resources;
create trigger aa_reject_billing_rate_adjustments
  before insert or update on public.contract_resources
  for each row execute function public.reject_billing_rate_adjustments();

drop trigger if exists aa_reject_billing_rate_adjustments on public.contract_rate_revisions;
create trigger aa_reject_billing_rate_adjustments
  before insert or update on public.contract_rate_revisions
  for each row execute function public.reject_billing_rate_adjustments();

commit;
