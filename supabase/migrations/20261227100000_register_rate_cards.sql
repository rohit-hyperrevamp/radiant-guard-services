-- Invoice register rate cards in one small read (speed, 27-Dec-2026).
-- The register only needs each pay line's name and amount and the rate changes that touch the shown
-- period. It used to download every contract line with its salary structure (30 MB) and every past
-- rate change of every client (36 MB) to show one total. Read only; the caller's own row rules apply.

create or replace function public._rate_card_lines(p jsonb)
returns jsonb language sql immutable parallel safe set search_path = public as $$
  select case when jsonb_typeof(p) = 'array' then coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'name', e->'name', 'label', e->'label', 'amount', e->'amount', 'allowanceId', e->'allowanceId',
      'costComponentId', e->'costComponentId', 'includeInOt', e->'includeInOt',
      'billingAddOn', e->'billingAddOn', 'billing_add_on', e->'billing_add_on')) order by o)
    from jsonb_array_elements(p) with ordinality x(e, o)), '[]'::jsonb) else p end
$$;

create or replace function public.register_rate_cards(p_contract_ids uuid[], p_start date, p_end date)
returns jsonb language sql stable security invoker set search_path = public as $$
  with res as materialized (
    select cr.ctid as pos, cr.id, cr.contract_id, cr.designation_id, cr.quantity, cr.shift_hours,
      cr.components, cr.benefits, cr.deductions, cr.employer_contributions, cr.payroll_day_base_id,
      cr.billing_day_base_id, cr.invoice_present_cap, cr.round_off_final, cr.round_off_totals, cr.ot_basis,
      cr.ot_hourly_rate, cr.ot_hourly_esic, cr.invoice_ed_rate_formula, cr.invoice_day_rate_formula
    from contract_resources cr
    where cr.contract_id = any(coalesce(p_contract_ids, '{}'::uuid[]))
  )
  select jsonb_build_object(
    'resources', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'contract_id', contract_id, 'designation_id', designation_id, 'quantity', quantity, 'shift_hours', shift_hours,
      'components', _rate_card_lines(components), 'benefits', _rate_card_lines(benefits),
      'deductions', _rate_card_lines(deductions), 'employer_contributions', _rate_card_lines(employer_contributions),
      'payroll_day_base_id', payroll_day_base_id, 'billing_day_base_id', billing_day_base_id,
      'invoice_present_cap', invoice_present_cap, 'round_off_final', round_off_final, 'round_off_totals', round_off_totals,
      'ot_basis', ot_basis, 'ot_hourly_rate', ot_hourly_rate, 'ot_hourly_esic', ot_hourly_esic,
      'invoice_ed_rate_formula', invoice_ed_rate_formula, 'invoice_day_rate_formula', invoice_day_rate_formula
    ) order by contract_id, pos) from res), '[]'::jsonb),
    -- A rate change outside the window can never be picked for a day inside it (revFor in rate-revisions.ts).
    'revisions', coalesce((select jsonb_agg(jsonb_build_object(
      'resource_id', r.resource_id, 'status', r.status, 'effective_from', r.effective_from, 'effective_to', r.effective_to,
      'components', _rate_card_lines(r.components), 'benefits', _rate_card_lines(r.benefits),
      'deductions', _rate_card_lines(r.deductions), 'employer_contributions', _rate_card_lines(r.employer_contributions),
      'payroll_day_base_id', r.payroll_day_base_id, 'billing_day_base_id', r.billing_day_base_id, 'shift_hours', r.shift_hours,
      'round_off_final', r.round_off_final, 'ot_basis', r.ot_basis, 'ot_hourly_rate', r.ot_hourly_rate, 'ot_hourly_esic', r.ot_hourly_esic
    ) order by r.id) from contract_rate_revisions r
      where p_start is not null and p_end is not null
        and r.status in ('approved', 'expired') and r.resource_id in (select id from res)
        and (r.effective_from is null or r.effective_from <= p_end)
        and (r.effective_to is null or r.effective_to >= p_start)), '[]'::jsonb))
$$;

revoke all on function public._rate_card_lines(jsonb) from public, anon;
revoke all on function public.register_rate_cards(uuid[], date, date) from public, anon;
grant execute on function public._rate_card_lines(jsonb) to authenticated, service_role;
grant execute on function public.register_rate_cards(uuid[], date, date) to authenticated, service_role;
