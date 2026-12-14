-- Payroll follows ONLY the salary structure; invoices follow ONLY the billing lines (owner, 15-Dec).
-- 1) Bulk payroll reads each role's salary structure (was missing from this read).
-- 2) Every role (and its dated rates) at a site with a generated final invoice gets its
--    salary structure = an exact copy of its billing lines, so payroll amounts stay identical.
--    Roles elsewhere keep no salary structure and payroll blocks them until one is built.
begin;

create table if not exists public._bak_salary_backfill_resources_20261215 as
  select id, salary_structure from public.contract_resources where false;
create table if not exists public._bak_salary_backfill_revisions_20261215 as
  select id, salary_structure from public.contract_rate_revisions where false;
alter table public._bak_salary_backfill_resources_20261215 enable row level security;
alter table public._bak_salary_backfill_revisions_20261215 enable row level security;
revoke all on public._bak_salary_backfill_resources_20261215, public._bak_salary_backfill_revisions_20261215 from anon, authenticated;

CREATE OR REPLACE FUNCTION public.invoice_contract_resources(p_contract_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', cr.id, 'contract_id', cr.contract_id, 'designation_id', cr.designation_id, 'quantity', cr.quantity,
    'components', cr.components, 'benefits', cr.benefits, 'deductions', cr.deductions,
    'employer_contributions', cr.employer_contributions, 'payroll_day_base_id', cr.payroll_day_base_id,
    'billing_day_base_id', cr.billing_day_base_id, 'invoice_present_cap', cr.invoice_present_cap,
    'shift_hours', cr.shift_hours, 'ot_multiplier', cr.ot_multiplier, 'ot_basis', cr.ot_basis,
    'ot_formula', cr.ot_formula, 'ot_esi', cr.ot_esi, 'ot_hourly_rate', cr.ot_hourly_rate,
    'ot_hourly_esic', cr.ot_hourly_esic, 'round_off_final', cr.round_off_final, 'round_off_totals', cr.round_off_totals,
    'invoice_ed_rate_formula', cr.invoice_ed_rate_formula, 'invoice_ed_per_hour', cr.invoice_ed_per_hour,
    'invoice_ed_label', cr.invoice_ed_label, 'invoice_day_rate_formula', cr.invoice_day_rate_formula,
    'salary_structure', cr.salary_structure
  ) order by cr.contract_id, cr.ctid), '[]'::jsonb)
  from contract_resources cr
  where cr.contract_id = any(coalesce(p_contract_ids, '{}'::uuid[]));
$function$;

create temp table _invoiced_contracts on commit drop as
  select distinct ct.id
  from public.client_contracts ct
  join (select distinct unit_id, period_start, period_end from public.final_invoice_units) inv
    on inv.unit_id = ct.unit_id
   and coalesce(ct.start_date, '1900-01-01') <= inv.period_end
   and coalesce(ct.end_date, '2999-01-01') >= inv.period_start;

insert into public._bak_salary_backfill_resources_20261215 (id, salary_structure)
  select cr.id, cr.salary_structure from public.contract_resources cr
  where cr.contract_id in (select id from _invoiced_contracts)
    and (cr.salary_structure is null or cr.salary_structure = '{}'::jsonb);

insert into public._bak_salary_backfill_revisions_20261215 (id, salary_structure)
  select r.id, r.salary_structure from public.contract_rate_revisions r
  join public.contract_resources cr on cr.id = r.resource_id
  where cr.contract_id in (select id from _invoiced_contracts)
    and (r.salary_structure is null or r.salary_structure = '{}'::jsonb);

update public.contract_resources cr set salary_structure = jsonb_build_object(
    'components', coalesce(cr.components, '[]'::jsonb),
    'benefits', coalesce(cr.benefits, '[]'::jsonb),
    'deductions', coalesce(cr.deductions, '[]'::jsonb),
    'employer_contributions', coalesce(cr.employer_contributions, '[]'::jsonb))
  where cr.id in (select id from public._bak_salary_backfill_resources_20261215);

update public.contract_rate_revisions r set salary_structure = jsonb_build_object(
    'components', coalesce(r.components, '[]'::jsonb),
    'benefits', coalesce(r.benefits, '[]'::jsonb),
    'deductions', coalesce(r.deductions, '[]'::jsonb),
    'employer_contributions', coalesce(r.employer_contributions, '[]'::jsonb))
  where r.id in (select id from public._bak_salary_backfill_revisions_20261215);

commit;
