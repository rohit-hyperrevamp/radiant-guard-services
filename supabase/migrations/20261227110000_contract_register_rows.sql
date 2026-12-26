-- Clients & Contracts list in one read (27-Dec): only contracts of active sites, contracts without a
-- site and prospects — the rows the list shows — instead of paging every contract ever made.
-- Security invoker: the tables' own row rules decide what each person sees. Adds nothing to records.
CREATE OR REPLACE FUNCTION public.contract_register_rows()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb)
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
      c.invoice_whole_ed_day_rate,
      c.invoice_main_fills_posts,
      c.invoice_main_fills_from,
      c.salary_guard_count_from,
      c.salary_guard_second_duty,
      c.salary_duty_limit,
      c.invoice_duty_limit,
      c.experience_rates,
      c.experience_months,
      c.salary_fill_from_billing,
      c.invoice_hourly_ed_as_days,
      c.invoice_per_duty_label,
      c.invoice_double_shift_2x,
      c.invoice_double_shift_from,
      c.invoice_double_shift_until,
      c.gst_option,
      c.wo_as_present,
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
