-- People who left keep the days they worked: paid and billed up to the leaving date (owner 24-Dec).
CREATE OR REPLACE FUNCTION public.dashboard_pnl_inputs(p_start date, p_end date, p_att_end date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with cur0 as (
  -- Same contract the payroll/invoice pages use for a period: an active or
  -- expired client contract overlapping it (latest start), else latest active.
  select distinct on (c.unit_id) c.id, c.unit_id, c.is_internal, 0 as pri, c.start_date
  from client_contracts c
  where c.status in ('active', 'expired') and c.record_type = 'client'
    and c.unit_id is not null and c.start_date <= p_end
    and (c.end_date is null or c.end_date >= p_start)
  order by c.unit_id, c.start_date desc, c.status asc, c.created_at desc
),
cur as (
  select id, unit_id, is_internal from cur0
  union all
  (select distinct on (c.unit_id) c.id, c.unit_id, c.is_internal
   from client_contracts c
   where c.status = 'active' and c.record_type = 'client' and c.unit_id is not null
     and c.unit_id not in (select unit_id from cur0)
   order by c.unit_id, c.start_date desc, c.created_at desc)
),
u as (
  select cur.id as contract_id,
         coalesce(cur.is_internal, false) as is_internal,
         un.id as unit_id,
         un.code as unit_code,
         un.name as unit_name,
         coalesce(un.epf_cap_enabled, true) as epf_cap_enabled,
         coalesce(cust.name, '-') as customer_name
  from cur
  join units un on un.id = cur.unit_id
  left join customers cust on cust.id = un.customer_id
),
roster as (
  select u.unit_id, ca.id as candidate_id, ca.designation_id
  from u
  join candidates ca on ca.unit_id = u.unit_id
  where ca.is_enabled and ca.status in ('active', 'approved')
  union
  select u.unit_id, ca.id as candidate_id, ca.designation_id
  from u
  join candidate_units cu on cu.unit_id = u.unit_id
  join candidates ca on ca.id = cu.candidate_id
  where ca.is_enabled and ca.status in ('active', 'approved')
),
att as (
  select distinct on (ae.unit_id, ae.candidate_id, ae.designation_id, ae.shift_hours, ae.entry_date)
    ae.unit_id, ae.candidate_id, ae.designation_id, ae.code, ae.ot_hours, ae.entry_date,
    case when ae.shift_hours in (8, 10, 12) then ae.shift_hours::int end as att_shift
  from attendance_entries ae
  where ae.entry_date >= p_start
    and ae.entry_date <= coalesce(p_att_end, p_end)
    and ae.unit_id in (select unit_id from u)
    -- Someone who left counts up to the leaving date.
    and not exists (select 1 from public.candidates lv where lv.id = ae.candidate_id
      and not (coalesce(lv.is_enabled, false) and lv.status in ('active', 'approved'))
      and ae.entry_date > (lv.offboarded_at at time zone 'Asia/Kolkata')::date)
  order by ae.unit_id, ae.candidate_id, ae.designation_id, ae.shift_hours, ae.entry_date,
           ae.updated_at desc nulls last, ae.id desc
),
hol as (
  select d::date as hdate
  from generate_series(p_start::timestamp, p_end::timestamp, interval '1 day') d
  join public_holidays h on h.enabled
   and h.holiday_month = extract(month from d) and h.holiday_day = extract(day from d)
),
agg as (
  select a.unit_id, a.candidate_id, a.designation_id,
         a.att_shift,
         round(coalesce(sum(case when ac.code is not null and a.code <> 'PH' and ac.counts_as_present
                then coalesce(ac.day_value, 1) else 0 end), 0), 4) as p_days,
         round(coalesce(sum(case when ac.code is not null and a.code = 'PH'
                then coalesce(un.ph_day_value, ac.day_value, 1) else 0 end), 0), 4) as ph_days,
         round(coalesce(sum(case when ac.code is not null and a.code <> 'PH'
                and not ac.counts_as_present and ac.is_paid
                then coalesce(ac.day_value, 1) else 0 end), 0), 4) as other_paid_days,
         round(coalesce(sum(coalesce(a.ot_hours, 0)), 0), 4) as ot_days,
         round(coalesce(sum(case when ac.code is not null and a.code <> 'PH' and coalesce(un.ph_enabled, false)
                and (a.entry_date in (select hdate from hol)
                     or exists (select 1 from client_holidays ch where ch.enabled
                                and ch.holiday_date = a.entry_date and a.unit_id = any(ch.unit_ids)))
                and (ca.preferred_joining_date is null or a.entry_date >= ca.preferred_joining_date)
                then coalesce(nullif(un.ph_multiplier, 0), 1) else 0 end), 0), 4) as unit_ph_days
  from att a
  join units un on un.id = a.unit_id
  left join candidates ca on ca.id = a.candidate_id
  left join attendance_codes ac on ac.code = a.code and ac.enabled
  group by a.unit_id, a.candidate_id, a.designation_id, a.att_shift
),
keys as (
  -- Everyone with attendance at the unit counts (relievers, transfers,
  -- unmapped staff) — same roster rule as the payroll page.
  -- One key per attended shift line; roster-only people get one line.
  select g.unit_id, g.candidate_id, g.designation_id, g.att_shift from agg g
  union
  select r.unit_id, r.candidate_id, r.designation_id, null::int from roster r
  where not exists (select 1 from agg g where g.unit_id = r.unit_id
    and g.candidate_id = r.candidate_id and g.designation_id is not distinct from r.designation_id)
),
pairs0 as (
  select k.unit_id, k.candidate_id, k.designation_id,
         coalesce(k.att_shift, cu.shift_hours::int) as shift,
         coalesce(g.p_days, 0) as p_days,
         coalesce(g.ph_days, 0) as ph_days,
         coalesce(g.unit_ph_days, 0) as unit_ph_days,
         coalesce(g.other_paid_days, 0) as other_paid_days,
         coalesce(g.ot_days, 0) as ot_days,
         (ca.designation_id is not distinct from k.designation_id) as is_home
  from keys k
  left join agg g on g.unit_id = k.unit_id and g.candidate_id = k.candidate_id
   and g.designation_id is not distinct from k.designation_id
   and g.att_shift is not distinct from k.att_shift
  left join candidates ca on ca.id = k.candidate_id
  left join lateral (select c2.shift_hours from candidate_units c2
    where c2.unit_id = k.unit_id and c2.candidate_id = k.candidate_id and c2.shift_hours is not null
    limit 1) cu on true
),
pairs as (
  -- Unit PH credit lands on one line per employee (attended home role first).
  select p.*,
    case when row_number() over (partition by p.unit_id, p.candidate_id
           order by (p.p_days + p.ph_days + p.ot_days > 0) desc, p.is_home desc, p.designation_id, p.shift nulls last) = 1
         then p.unit_ph_days else 0 end as carrier_ph
  from pairs0 p
),
strength as (
  select unit_id, count(distinct candidate_id) as actual_strength
  from roster group by unit_id
),
res as (
  select cr.id, cr.contract_id, cr.designation_id, cr.quantity, cr.components,
         cr.benefits, cr.deductions, cr.employer_contributions,
         cr.payroll_day_base_id, cr.shift_hours, cr.billing_day_base_id,
         cr.invoice_present_cap, cr.ot_multiplier, cr.ot_basis, cr.ot_formula, cr.ot_esi,
         cr.ot_hourly_rate, cr.ot_hourly_esic, cr.round_off_final, cr.round_off_totals
  from contract_resources cr
  where cr.contract_id in (select contract_id from u)
)
select json_build_object(
  'units', coalesce((
    select json_agg(json_build_object(
      'unit_id', u.unit_id,
      'unit_code', u.unit_code,
      'unit_name', u.unit_name,
      'customer_name', u.customer_name,
      'epf_cap_enabled', u.epf_cap_enabled,
      'contract_id', u.contract_id,
      'is_internal', u.is_internal,
      'actual_strength', coalesce(s.actual_strength, 0)
    ))
    from u left join strength s on s.unit_id = u.unit_id
  ), '[]'::json),
  'resources', coalesce((
    select json_agg(json_build_object(
      'id', res.id,
      'contract_id', res.contract_id,
      'designation_id', res.designation_id,
      'quantity', res.quantity,
      'components', res.components,
      'benefits', res.benefits,
      'deductions', res.deductions,
      'employer_contributions', res.employer_contributions,
      'payroll_day_base_id', res.payroll_day_base_id,
      'shift_hours', res.shift_hours,
      'billing_day_base_id', res.billing_day_base_id,
      'invoice_present_cap', res.invoice_present_cap,
      'ot_multiplier', res.ot_multiplier,
      'ot_basis', res.ot_basis,
      'ot_formula', res.ot_formula,
      'ot_esi', res.ot_esi,
      'ot_hourly_rate', res.ot_hourly_rate,
      'ot_hourly_esic', res.ot_hourly_esic,
      'round_off_final', res.round_off_final,
      'round_off_totals', res.round_off_totals
    )) from res
  ), '[]'::json),
  'pairs', coalesce((
    select json_agg(json_build_object(
      'unit_id', p.unit_id,
      'candidate_id', p.candidate_id,
      'designation_id', p.designation_id,
      'p_days', p.p_days,
      'ph_days', p.ph_days + p.carrier_ph,
      'shift', p.shift,
      'other_paid_days', p.other_paid_days,
      'ot_days', p.ot_days
    )) from pairs p where p.designation_id is not null
  ), '[]'::json),
  'day_bases', coalesce((
    select json_agg(json_build_object(
      'id', b.id,
      'method', b.method,
      'fixed_days', b.fixed_days,
      'weekly_off_day', b.weekly_off_day,
      'included_weekdays', b.included_weekdays
    ))
    from payroll_day_bases b
    where b.id in (select payroll_day_base_id from res where payroll_day_base_id is not null)
  ), '[]'::json)
)::jsonb;
$function$
;
CREATE OR REPLACE FUNCTION public.finance_charter_entry_totals(_unit_ids uuid[], _start date, _end date)
 RETURNS TABLE(unit_id uuid, candidate_id uuid, designation_id uuid, shift_hours numeric, code text, days bigint, ot_hours numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select e.unit_id, e.candidate_id, e.designation_id, e.shift_hours::numeric, e.code,
         count(*)::bigint, coalesce(sum(e.ot_hours), 0)::numeric
  from public.attendance_entries e
  where e.unit_id = any(_unit_ids)
    and e.entry_date between _start and _end
    and not exists (select 1 from public.candidates lv where lv.id = e.candidate_id
      and not (coalesce(lv.is_enabled, false) and lv.status in ('active', 'approved'))
      and e.entry_date > (lv.offboarded_at at time zone 'Asia/Kolkata')::date)
  group by 1, 2, 3, 4, 5;
$function$
;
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
      'invoice_main_fills_posts', c.invoice_main_fills_posts)), '[]'::jsonb)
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
$function$
;
