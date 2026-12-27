-- Client's final OT per invoice period, and an invoice OT rate that starts with a rate revision (owner 28-Dec, L&T).
alter table public.contract_rate_revisions add column if not exists invoice_ed_rate_formula text;
comment on column public.contract_rate_revisions.invoice_ed_rate_formula is
  'Invoice Extra Duty rate per duty from this revision''s date; decides the bill before the per-hour OT rate. Guard pay is not affected.';

alter table public.client_contracts add column if not exists invoice_client_ot jsonb;
alter table public.client_contracts drop constraint if exists client_contracts_invoice_client_ot_object;
alter table public.client_contracts add constraint client_contracts_invoice_client_ot_object
  check (invoice_client_ot is null or jsonb_typeof(invoice_client_ot) = 'object') not valid;
comment on column public.client_contracts.invoice_client_ot is
  'Client''s final OT duties per invoice period: {"<period start>": {"duties": n, "source": "..."}}. Invoice only.';

-- A later rate revision keeps the invoice OT rate already agreed for the role.
create or replace function public.rate_revision_carry_invoice_ot() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.invoice_ed_rate_formula is null then
    select v.invoice_ed_rate_formula into new.invoice_ed_rate_formula
      from contract_rate_revisions v
     where v.resource_id = new.resource_id and v.status = 'approved' and v.effective_from <= new.effective_from
     order by v.effective_from desc limit 1;
  end if;
  return new;
end $$;
revoke all on function public.rate_revision_carry_invoice_ot() from public, anon, authenticated;
drop trigger if exists a0_rate_revision_carry_invoice_ot on public.contract_rate_revisions;
create trigger a0_rate_revision_carry_invoice_ot before insert on public.contract_rate_revisions
  for each row execute function public.rate_revision_carry_invoice_ot();

-- Bulk loader (dashboard, registers, bundles) reads the same column as the invoice page.
CREATE OR REPLACE FUNCTION public.invoice_period_entries(p_units jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with p as (
  select distinct (x->>'u')::uuid as unit_id, (x->>'s')::date as s, (x->>'e')::date as e
  from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) x
),
ae as (
  select a.id, a.unit_id, a.candidate_id, a.designation_id, a.entry_date, a.code,
         a.ot_hours, a.shift_hours, a.is_reliever, p.s, p.e
  from p
  join attendance_entries a
    on a.unit_id = p.unit_id and a.entry_date >= p.s and a.entry_date <= p.e
),
cands as (
  select candidate_id, (row_number() over (order by candidate_id)) - 1 as ix
  from (select distinct candidate_id from ae) z
),
des as (
  select designation_id, (row_number() over (order by designation_id)) - 1 as ix
  from (select distinct designation_id from ae where designation_id is not null) z
),
people as (
  -- Profiles of everyone attended or posted at these sites (any home unit or
  -- status): the engine applies the invoice page's roster rules to them.
  select distinct ca.id, ca.unit_id, ca.is_enabled, ca.status, ca.employee_code, ca.full_name,
         ca.designation_id, ca.gender, ca.is_disabled, ca.preferred_joining_date, ca.offboarded_at
  from candidates ca
  where ca.id in (select candidate_id from cands)
     or ca.id in (select cu.candidate_id from candidate_units cu where cu.unit_id in (select unit_id from p))
)
select jsonb_build_object(
  'site', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', un.id, 'code', un.code, 'name', un.name, 'customer_id', un.customer_id,
      'epf_cap_enabled', un.epf_cap_enabled, 'billing_state', un.billing_state,
      'billing_pincode', un.billing_pincode, 'pt_state', un.pt_state,
      'ph_enabled', un.ph_enabled, 'ph_multiplier', un.ph_multiplier, 'ph_day_value', un.ph_day_value,
      'ph_excluded_candidate_ids', un.ph_excluded_candidate_ids, 'ph_excluded_days', un.ph_excluded_days,
      'customer_name', cu.name, 'customer_invoice_split', cu.invoice_split)), '[]'::jsonb)
    from units un left join customers cu on cu.id = un.customer_id
    where un.id in (select unit_id from p)),
  'contracts', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'unit_id', c.unit_id, 'status', c.status, 'start_date', c.start_date,
      'end_date', c.end_date, 'created_at', c.created_at, 'billing_type_id', c.billing_type_id,
      'gst_option', c.gst_option, 'payroll_window_id', c.payroll_window_id,
      'wo_as_present', c.wo_as_present, 'exact_day_rate', c.exact_day_rate,
      'invoice_split', c.invoice_split, 'invoice_ed_mode', c.invoice_ed_mode, 'invoice_ed_unit', c.invoice_ed_unit,
      'invoice_whole_ed_day_rate', c.invoice_whole_ed_day_rate, 'invoice_hourly_ed_as_days', c.invoice_hourly_ed_as_days,
      'invoice_per_duty_label', c.invoice_per_duty_label, 'is_internal', c.is_internal,
      'invoice_double_shift_2x', c.invoice_double_shift_2x, 'invoice_double_shift_from', c.invoice_double_shift_from,
      'invoice_double_shift_until', c.invoice_double_shift_until,
      'invoice_ot_invoice_from', c.invoice_ot_invoice_from,
      'invoice_ot_hour_divisor', c.invoice_ot_hour_divisor,
      'invoice_main_fills_posts', c.invoice_main_fills_posts,
      'invoice_main_fills_from', c.invoice_main_fills_from, 'invoice_duty_limit', c.invoice_duty_limit, 'invoice_client_ot', c.invoice_client_ot,
      'salary_guard_count_from', c.salary_guard_count_from)), '[]'::jsonb)
    from client_contracts c
    join p on p.unit_id = c.unit_id
    where c.record_type = 'client' and c.status in ('active', 'expired')
      -- Only contracts that can govern the period: overlapping it, or active (fallback).
      and (c.status = 'active' or (c.start_date <= p.e and (c.end_date is null or c.end_date >= p.s)))),
  -- Home-unit roster in stored order (the invoice page reads it unordered).
  'primary', (select coalesce(jsonb_agg(jsonb_build_array(ca.id, ca.unit_id, ca.employee_code, ca.full_name,
      ca.designation_id, ca.gender, ca.is_disabled, ca.preferred_joining_date) order by ca.unit_id, ca.ctid), '[]'::jsonb)
    from candidates ca
    where ca.unit_id in (select unit_id from p) and ca.is_enabled and ca.status = 'active'),
  'scopes', (select coalesce(jsonb_agg(jsonb_build_array(sa.scope_id, sa.candidate_id)), '[]'::jsonb)
    from employee_scope_assignments sa
    where sa.scope_type = 'unit' and sa.scope_id in (select unit_id::text from p)),
  'extras', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
    from invoice_extra_charges x where x.unit_id in (select unit_id from p)),
  'c', (select coalesce(jsonb_agg(candidate_id order by ix), '[]'::jsonb) from cands),
  'd', (select coalesce(jsonb_agg(designation_id order by ix), '[]'::jsonb) from des),
  -- Postings in stored order: with two postings (8h and 12h) for one person
  -- the later one sets the posting shift, exactly as on the invoice page.
  'links', (select coalesce(jsonb_agg(jsonb_build_array(cu.unit_id, cu.candidate_id, cu.shift_hours) order by cu.unit_id, cu.ctid), '[]'::jsonb)
            from candidate_units cu where cu.unit_id in (select unit_id from p)),
  'people', (select coalesce(jsonb_agg(jsonb_build_array(id, unit_id, is_enabled, status, employee_code, full_name,
             designation_id, gender, is_disabled, preferred_joining_date, offboarded_at)), '[]'::jsonb) from people),
  'units', (
    select coalesce(jsonb_agg(jsonb_build_object('u', q.unit_id, 's', q.s, 'e', q.e, 'r', q.rows)), '[]'::jsonb)
    from (
      select ae.unit_id, ae.s, ae.e,
             jsonb_agg(jsonb_build_array(
               c.ix, coalesce(d.ix, -1), ae.entry_date - ae.s, ae.code, ae.ot_hours,
               ae.shift_hours, case when ae.is_reliever then 1 else 0 end
             ) order by ae.entry_date, ae.id) as rows
      from ae
      join cands c on c.candidate_id = ae.candidate_id
      left join des d on d.designation_id = ae.designation_id
      group by ae.unit_id, ae.s, ae.e
    ) q
  )
);
$function$;
