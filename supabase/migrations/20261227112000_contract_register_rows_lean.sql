-- Same rows as 20261227110000; empty and switched-off fields are left out (the page reads a missing
-- field as empty / off), so the answer is a third smaller.
CREATE OR REPLACE FUNCTION public.contract_register_rows()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(r)) ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb)
  FROM (
    SELECT c.id,
      c.contract_code,
      c.prospect_code,
      c.record_type,
      c.prospect_stage,
      c.promoted_at,
      c.unit_id,
      c.start_date,
      c.end_date,
      c.expiry_date,
      c.original_start_date,
      c.renewal_count,
      c.description,
      c.service_type_id,
      c.payroll_window_id,
      c.billing_type_id,
      c.invoice_ed_mode,
      c.invoice_ed_unit,
      nullif(c.invoice_whole_ed_day_rate, false) AS invoice_whole_ed_day_rate,
      nullif(c.invoice_main_fills_posts, false) AS invoice_main_fills_posts,
      c.invoice_main_fills_from,
      c.salary_guard_count_from,
      c.salary_guard_second_duty,
      c.salary_duty_limit,
      c.invoice_duty_limit,
      nullif(c.experience_rates, false) AS experience_rates,
      c.experience_months,
      nullif(c.salary_fill_from_billing, false) AS salary_fill_from_billing,
      nullif(c.invoice_hourly_ed_as_days, false) AS invoice_hourly_ed_as_days,
      nullif(c.invoice_per_duty_label, false) AS invoice_per_duty_label,
      nullif(c.invoice_double_shift_2x, false) AS invoice_double_shift_2x,
      c.invoice_double_shift_from,
      c.invoice_double_shift_until,
      c.gst_option,
      nullif(c.wo_as_present, false) AS wo_as_present,
      c.status,
      c.approval_status,
      c.rejection_reason,
      c.created_by,
      c.created_at
    FROM public.client_contracts c
    WHERE c.record_type = 'prospect' OR c.unit_id IS NULL
       OR EXISTS (SELECT 1 FROM public.units u WHERE u.id = c.unit_id AND u.status = 'active')
  ) r
$$;
REVOKE ALL ON FUNCTION public.contract_register_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_register_rows() TO authenticated, service_role;
