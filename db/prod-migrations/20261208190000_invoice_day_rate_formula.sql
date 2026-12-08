-- Contract role "Invoice day rate" (08-Dec-2026): the client's agreed flat per-duty billing rate, for clients that pay
-- a PO / work-order rate per day rather than monthly billing ÷ billing days. Invoice only: wages, payroll and the
-- billing divisor are unchanged. Blank = usual monthly billing ÷ billing days.

alter table public.contract_resources add column if not exists invoice_day_rate_formula text;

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
    'invoice_ed_label', cr.invoice_ed_label, 'invoice_day_rate_formula', cr.invoice_day_rate_formula
  ) order by cr.contract_id, cr.ctid), '[]'::jsonb)
  from contract_resources cr
  where cr.contract_id = any(coalesce(p_contract_ids, '{}'::uuid[]));
$function$;
