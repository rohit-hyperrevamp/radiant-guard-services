-- 1) CLI4788 (CON16348): first duties were 21-Sep (start of its 21→20 payroll period); contract ends 20-Mar-2027 (period end).
create table if not exists _bak_cli4788_contract_dates_20261215 as
  select id, start_date, end_date, expiry_date, original_start_date, now() backed_at from client_contracts where id='cc07d32b-9bd8-4538-a68a-9b6e80b98752';
create table if not exists _bak_cli4788_unit_dates_20261215 as
  select id, contract_start_date, contract_end_date, now() backed_at from units where code='CLI4788';
update client_contracts set start_date='2026-09-21', end_date='2027-03-20', expiry_date='2027-03-20' where id='cc07d32b-9bd8-4538-a68a-9b6e80b98752';
update units set contract_start_date='2026-09-21', contract_end_date='2027-03-20' where code='CLI4788';

-- 2) Salary = exact copy of billing for every role/rate without a salary structure:
--    contracts covering September 2026 (any 21→20 or 1→31 window) and every active contract.
create temp table _sal_targets as
  select ct.id from client_contracts ct
  where coalesce(ct.record_type,'client')='client' and (
    ct.status='active' or (ct.status in ('active','expired') and coalesce(ct.start_date,'1900-01-01')<='2026-09-30' and coalesce(ct.end_date,'2999-01-01')>='2026-08-21'));
create table if not exists _bak_salary_default_resources_20261215 as
  select cr.id, cr.salary_structure, now() backed_at from contract_resources cr
  where cr.contract_id in (select id from _sal_targets) and (cr.salary_structure is null or cr.salary_structure='{}'::jsonb);
create table if not exists _bak_salary_default_revisions_20261215 as
  select r.id, r.salary_structure, now() backed_at from contract_rate_revisions r join contract_resources cr on cr.id=r.resource_id
  where cr.contract_id in (select id from _sal_targets) and (r.salary_structure is null or r.salary_structure='{}'::jsonb);
update contract_resources cr set salary_structure = jsonb_build_object(
    'components', coalesce(cr.components,'[]'::jsonb), 'benefits', coalesce(cr.benefits,'[]'::jsonb),
    'deductions', coalesce(cr.deductions,'[]'::jsonb), 'employer_contributions', coalesce(cr.employer_contributions,'[]'::jsonb))
  where cr.id in (select id from _bak_salary_default_resources_20261215);
update contract_rate_revisions r set salary_structure = jsonb_build_object(
    'components', coalesce(r.components,'[]'::jsonb), 'benefits', coalesce(r.benefits,'[]'::jsonb),
    'deductions', coalesce(r.deductions,'[]'::jsonb), 'employer_contributions', coalesce(r.employer_contributions,'[]'::jsonb))
  where r.id in (select id from _bak_salary_default_revisions_20261215);
revoke all on _bak_cli4788_contract_dates_20261215, _bak_cli4788_unit_dates_20261215, _bak_salary_default_resources_20261215, _bak_salary_default_revisions_20261215 from anon, authenticated;
alter table _bak_cli4788_contract_dates_20261215 enable row level security;
alter table _bak_cli4788_unit_dates_20261215 enable row level security;
alter table _bak_salary_default_resources_20261215 enable row level security;
alter table _bak_salary_default_revisions_20261215 enable row level security;

-- 3) Default for the future: a NEW role or rate saved without a salary structure gets an exact copy of its billing.
--    (Editing later — untick / add / own formula — is untouched; an existing structure is never replaced.)
create or replace function public.salary_structure_default_copy() returns trigger language plpgsql as $$
begin
  if new.salary_structure is null or new.salary_structure = '{}'::jsonb then
    if coalesce(jsonb_array_length(coalesce(new.components,'[]'::jsonb)),0) > 0 then
      new.salary_structure := jsonb_build_object(
        'components', coalesce(new.components,'[]'::jsonb), 'benefits', coalesce(new.benefits,'[]'::jsonb),
        'deductions', coalesce(new.deductions,'[]'::jsonb), 'employer_contributions', coalesce(new.employer_contributions,'[]'::jsonb));
    end if;
  end if;
  return new;
end $$;
revoke all on function public.salary_structure_default_copy() from public, anon, authenticated;
drop trigger if exists a01_salary_structure_default_copy on public.contract_resources;
create trigger a01_salary_structure_default_copy before insert on public.contract_resources
  for each row execute function public.salary_structure_default_copy();
drop trigger if exists a01_salary_structure_default_copy on public.contract_rate_revisions;
create trigger a01_salary_structure_default_copy before insert on public.contract_rate_revisions
  for each row execute function public.salary_structure_default_copy();

-- Revisions: run AFTER a0_rate_revision_carry_salary so a new rate first inherits the role's own (possibly edited)
-- salary structure; only when the role has none does it fall back to a copy of the rate's billing.
drop trigger if exists a01_salary_structure_default_copy on public.contract_rate_revisions;
drop trigger if exists a0z_salary_structure_default_copy on public.contract_rate_revisions;
create trigger a0z_salary_structure_default_copy before insert on public.contract_rate_revisions
  for each row execute function public.salary_structure_default_copy();
