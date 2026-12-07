-- Invoice client rules move from code into contract settings (08-Dec-2026).
-- Previously hard-coded in src/lib/invoice-duty-rates.ts by unit code / customer name; now each is a visible,
-- editable contract value. Invoice amounts are unchanged: the formulas reproduce the old rules exactly.
--   contract_resources.invoice_ed_rate_formula  per-duty Extra Duty billing rate formula (blank = usual ED rate)
--   contract_resources.invoice_ed_per_hour      show that role's Extra Duty per hour on the invoice
--   contract_resources.invoice_ed_label         printed text of that role's ED line ({monthly} = monthly rate)
--   client_contracts.invoice_whole_ed_day_rate  whole Extra Duty days bill at the contract day rate
--   client_contracts.invoice_hourly_ed_as_days  a custom per-hour ED rate is shown as days
--   client_contracts.invoice_per_duty_label     duty lines print "@ Rs. <day rate> Per Duty"

alter table public.contract_resources
  add column if not exists invoice_ed_rate_formula text,
  add column if not exists invoice_ed_per_hour boolean not null default false,
  add column if not exists invoice_ed_label text;

alter table public.client_contracts
  add column if not exists invoice_whole_ed_day_rate boolean not null default false,
  add column if not exists invoice_hourly_ed_as_days boolean not null default false,
  add column if not exists invoice_per_duty_label boolean not null default false;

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
    'invoice_ed_label', cr.invoice_ed_label
  ) order by cr.contract_id, cr.ctid), '[]'::jsonb)
  from contract_resources cr
  where cr.contract_id = any(coalesce(p_contract_ids, '{}'::uuid[]));
$function$;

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
         ca.designation_id, ca.gender, ca.is_disabled, ca.preferred_joining_date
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
      'invoice_per_duty_label', c.invoice_per_duty_label, 'is_internal', c.is_internal)), '[]'::jsonb)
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
             designation_id, gender, is_disabled, preferred_joining_date)), '[]'::jsonb) from people),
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

-- Data: the six former code rules, written as contract settings on every contract of those sites/clients.
-- CLI4096: ED = (Basic + DA) / 26 x 2 on every role; duty lines print per duty.
update public.contract_resources cr set invoice_ed_rate_formula = 'round((basic + da) / 26 * 2, 2)'
  from public.client_contracts c join public.units u on u.id = c.unit_id
  where cr.contract_id = c.id and u.code = 'CLI4096';
update public.client_contracts c set invoice_per_duty_label = true
  from public.units u where u.id = c.unit_id and u.code = 'CLI4096';
-- CLI2989 Care Taker: ED = monthly billing / billing days x 2, shown per hour, with its own line text.
update public.contract_resources cr set invoice_ed_rate_formula = 'monthly_billing / billing_days * 2',
    invoice_ed_per_hour = true, invoice_ed_label = 'Care Takers @ Rs. {monthly} For 26/27 Days (Extra Duty HRS*2)'
  from public.client_contracts c join public.units u on u.id = c.unit_id, public.designations d
  where cr.contract_id = c.id and u.code = 'CLI2989' and d.id = cr.designation_id and d.name ~* 'care\s*takers?';
-- CLI290 Supervisor: ED = monthly billing / 26 x 2.
update public.contract_resources cr set invoice_ed_rate_formula = 'round(monthly_billing / 26 * 2, 2)'
  from public.client_contracts c join public.units u on u.id = c.unit_id, public.designations d
  where cr.contract_id = c.id and u.code = 'CLI290' and d.id = cr.designation_id and d.name ~* '\msupervisor\M';
-- CLI1473 Fulham rate card: OT = (OT wage + ESIC 3.25%) / 26.
update public.contract_resources cr set invoice_ed_rate_formula = 'round((ot_wage + round(ot_wage * 0.0325, 2)) / 26, 2)'
  from public.client_contracts c join public.units u on u.id = c.unit_id
  where cr.contract_id = c.id and u.code = 'CLI1473';
-- Poonawalla Fincorp: whole Extra Duty days bill at the day rate.
update public.client_contracts c set invoice_whole_ed_day_rate = true
  from public.units u join public.customers cu on cu.id = u.customer_id
  where u.id = c.unit_id and cu.name ~* 'poonawalla\s+fincorp';
-- Bajaj Financial Securities: custom per-hour ED shown as days.
update public.client_contracts c set invoice_hourly_ed_as_days = true
  from public.units u join public.customers cu on cu.id = u.customer_id
  where u.id = c.unit_id and cu.name ~* 'bajaj\s+financial\s+securities';
