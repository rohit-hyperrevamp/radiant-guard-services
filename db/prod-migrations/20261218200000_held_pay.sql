-- Held pay (owner 18-Dec-2026): one company-wide view of money we owe employees later —
-- salary lines paid quarterly / half-yearly / yearly (bonus, leave, gratuity…) and employer
-- contributions held for the employee. Each processed payslip already stores that month's earned
-- share in payroll_run_snapshots.deferred; payroll pays a cycle in the month it ends ("paidCycle"
-- marker) or it is recorded by hand in salary_deferred_payouts. Nothing new is stored here — the
-- function only reads those rows across every site.
--
-- Access: Access Control switch payroll::held_pay (explicit row; Leadership + Super Admin on by
-- default, every other role an explicit "off" row). Checked inside the function, which reads
-- across sites with definer rights.

CREATE OR REPLACE FUNCTION public.current_user_can_view_held_pay()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.current_user_is_super_admin(), false)
      OR COALESCE(public.current_user_explicit_permission('payroll', 'held_pay', 'view'), false);
$$;

CREATE OR REPLACE FUNCTION public.held_pay_entries(_candidate uuid DEFAULT NULL)
RETURNS TABLE (
  kind text,                 -- 'accrual' (one month's share), 'payroll_paid' (paid in a payslip), 'manual_paid'
  candidate_id uuid,
  employee_code text,
  full_name text,
  unit_id uuid,
  unit_code text,
  unit_name text,
  period_end date,           -- payroll month (accrual / payroll_paid)
  line_name text,
  payout text,               -- quarterly | half_yearly | yearly
  held boolean,              -- employer contribution held for the employee
  amount numeric,
  cycle_start date,          -- paid rows: the cycle paid
  cycle_end date,
  paid_on date,
  paid_note text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.current_user_can_view_held_pay() THEN
    RAISE EXCEPTION 'Held pay is not switched on for you in Access Control (Payroll › Held pay).' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH latest AS (
    SELECT DISTINCT ON (s.payroll_run_id, s.candidate_id)
           s.payroll_run_id, s.candidate_id, s.unit_id, s.deferred, s.employee_code, s.full_name
    FROM public.payroll_run_snapshots s
    WHERE s.deferred IS NOT NULL AND s.deferred <> '[]'::jsonb
      AND (_candidate IS NULL OR s.candidate_id = _candidate)
    ORDER BY s.payroll_run_id, s.candidate_id, s.version DESC
  )
  SELECT CASE WHEN d ? 'paidCycle' THEN 'payroll_paid' ELSE 'accrual' END,
         l.candidate_id,
         COALESCE(NULLIF(l.employee_code, ''), c.employee_code)::text,
         COALESCE(NULLIF(l.full_name, ''), c.full_name)::text,
         l.unit_id, u.code::text, u.name::text,
         r.period_end,
         (d->>'name')::text,
         COALESCE(d->>'payout', 'yearly')::text,
         COALESCE((d->>'held')::boolean, false),
         COALESCE((d->>'amount')::numeric, 0),
         (d->'paidCycle'->>'start')::date,
         (d->'paidCycle'->>'end')::date,
         CASE WHEN d ? 'paidCycle' THEN r.period_end END,
         CASE WHEN d ? 'paidCycle' THEN 'Paid in payroll' END
  FROM latest l
  JOIN public.payroll_runs r ON r.id = l.payroll_run_id
  LEFT JOIN public.units u ON u.id = l.unit_id
  LEFT JOIN public.candidates c ON c.id = l.candidate_id
  CROSS JOIN LATERAL jsonb_array_elements(l.deferred) d
  WHERE jsonb_typeof(d) = 'object'
    AND COALESCE(d->>'payout', 'monthly') <> 'monthly'
  UNION ALL
  SELECT 'manual_paid', p.candidate_id, c.employee_code::text, c.full_name::text,
         p.unit_id, u.code::text, u.name::text,
         NULL::date, p.line_name, p.payout, false, p.amount,
         p.cycle_start, p.cycle_end, p.paid_on, p.paid_note
  FROM public.salary_deferred_payouts p
  LEFT JOIN public.units u ON u.id = p.unit_id
  LEFT JOIN public.candidates c ON c.id = p.candidate_id
  WHERE _candidate IS NULL OR p.candidate_id = _candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.held_pay_entries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.held_pay_entries(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.current_user_can_view_held_pay() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_view_held_pay() TO authenticated;

-- Access Control switch: Leadership + Super Admin on, everyone else an explicit "off" row.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'payroll', 'held_pay', r.key IN ('leadership', 'super_admin'), false, false, false
FROM public.roles r
ON CONFLICT (role_key, module_key, sub_module_key)
DO UPDATE SET can_view = EXCLUDED.can_view;
