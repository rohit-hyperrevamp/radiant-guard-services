-- Held pay (Allowance payable): the latest payslip version decides, also when it holds nothing.
-- Before, versions with an empty list were dropped first, so a month amended to "no bonus" still
-- showed the older version's amount. Same signature, permission check, columns and grants.
CREATE OR REPLACE FUNCTION public.held_pay_entries(_candidate uuid DEFAULT NULL::uuid)
 RETURNS TABLE(kind text, candidate_id uuid, employee_code text, full_name text, unit_id uuid, unit_code text, unit_name text, period_end date, line_name text, payout text, held boolean, amount numeric, cycle_start date, cycle_end date, paid_on date, paid_note text, left_site text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.current_user_can_view_held_pay() THEN
    RAISE EXCEPTION 'Held pay is not switched on for you in Access Control (Payroll › Held pay).' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH latest AS (
    SELECT s.payroll_run_id, s.candidate_id, s.unit_id, s.deferred, s.employee_code, s.full_name
    FROM public.payroll_run_snapshots s
    WHERE s.deferred IS NOT NULL AND s.deferred <> '[]'::jsonb
      AND (_candidate IS NULL OR s.candidate_id = _candidate)
      AND s.version = (SELECT max(x.version) FROM public.payroll_run_snapshots x
                        WHERE x.payroll_run_id = s.payroll_run_id AND x.candidate_id = s.candidate_id)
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
$function$;
