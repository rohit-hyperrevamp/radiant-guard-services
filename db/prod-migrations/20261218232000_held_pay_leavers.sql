-- Held pay: flag people who left Radiant or no longer work at the site (owner 18-Dec). Their
-- cycle is not paid automatically by payroll (pay-out needs wages at that site in the cycle-end
-- month), so the register shows them as "Left — settle in full & final" with no projection.
DROP FUNCTION IF EXISTS public.held_pay_entries(uuid);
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
  paid_note text,
  left_site text             -- NULL = still works at this site; 'left' = left Radiant; 'moved' = no longer posted here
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
         CASE WHEN d ? 'paidCycle' THEN 'Paid in payroll' END,
         CASE WHEN c.id IS NULL OR c.status IS DISTINCT FROM 'active' OR c.is_enabled IS NOT TRUE THEN 'left'
              WHEN c.unit_id IS DISTINCT FROM l.unit_id AND NOT EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = l.unit_id) THEN 'moved' END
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
         p.cycle_start, p.cycle_end, p.paid_on, p.paid_note,
         CASE WHEN c.id IS NULL OR c.status IS DISTINCT FROM 'active' OR c.is_enabled IS NOT TRUE THEN 'left'
              WHEN c.unit_id IS DISTINCT FROM p.unit_id AND NOT EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = p.unit_id) THEN 'moved' END
  FROM public.salary_deferred_payouts p
  LEFT JOIN public.units u ON u.id = p.unit_id
  LEFT JOIN public.candidates c ON c.id = p.candidate_id
  WHERE _candidate IS NULL OR p.candidate_id = _candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.held_pay_entries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.held_pay_entries(uuid) TO authenticated;
