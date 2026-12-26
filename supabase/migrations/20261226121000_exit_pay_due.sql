-- Exit pay clock: people who left in the last 45 days and still have worked days without a processed payslip.
-- Code on Wages 2019, section 17(2): wages within two working days of leaving. Shows only; pays and changes nothing.
CREATE TABLE IF NOT EXISTS public.exit_pay_settled (
  candidate_id uuid NOT NULL REFERENCES public.candidates(id),
  last_day date NOT NULL,
  paid_on date NOT NULL,
  note text NOT NULL CHECK (btrim(note) <> ''),
  recorded_by uuid REFERENCES public.candidates(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, last_day)
);
ALTER TABLE public.exit_pay_settled ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exit_pay_settled FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_audit ON public.exit_pay_settled;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.exit_pay_settled FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Payroll');

CREATE OR REPLACE FUNCTION public._working_day_after(_from date, _n integer) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d::date FROM generate_series(_from + 1, _from + 30, interval '1 day') d
   WHERE extract(isodow FROM d) <> 7
     AND NOT EXISTS (SELECT 1 FROM public.public_holidays h WHERE h.enabled IS TRUE AND h.holiday_month = extract(month FROM d)::int AND h.holiday_day = extract(day FROM d)::int)
   ORDER BY d OFFSET greatest(_n, 1) - 1 LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.exit_pay_due()
RETURNS TABLE(candidate_id uuid, code text, name text, last_day date, due_on date, days_worked integer, unit_id uuid, unit_code text, unit_name text, sites integer, period_start date, period_end date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NOT (public.current_user_is_backoffice() AND public.current_user_module_access('payroll', 'view')) THEN RETURN; END IF;
  RETURN QUERY
  WITH left_ AS (
    SELECT c.id, c.employee_code, c.full_name, (c.offboarding_details->>'date_of_last_working')::date AS d FROM public.candidates c
     WHERE NOT coalesce(c.is_enabled, false) AND c.offboarding_details->>'date_of_last_working' ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
       AND c.offboarding_details->>'date_of_last_working' BETWEEN (_today - 45)::text AND _today::text),
  worked AS (
    SELECT l.id, a.unit_id AS uid, a.entry_date, pr.ps, pr.pe FROM left_ l JOIN public.attendance_entries a ON a.candidate_id = l.id
     -- only the pay period the last day falls in; earlier periods belong to earlier salaries
     CROSS JOIN LATERAL (SELECT coalesce(max(s.period_start), date_trunc('month', l.d)::date) AS ps,
                                coalesce(max(s.period_end), (date_trunc('month', l.d) + interval '1 month - 1 day')::date) AS pe
                           FROM public.attendance_sheets s WHERE s.unit_id = a.unit_id AND l.d BETWEEN s.period_start AND s.period_end) pr
     WHERE a.entry_date >= date_trunc('month', l.d)::date - 45 AND a.entry_date BETWEEN pr.ps AND l.d
       AND (upper(a.code) IN ('P', 'HD', 'PH') OR a.ot_hours > 0)
       AND NOT EXISTS (SELECT 1 FROM public.payroll_run_snapshots s JOIN public.payroll_runs r ON r.id = s.payroll_run_id
                        WHERE s.candidate_id = l.id AND s.unit_id = a.unit_id AND NOT coalesce(s.on_hold, false) AND a.entry_date BETWEEN r.period_start AND r.period_end))
  SELECT l.id, l.employee_code::text, l.full_name::text, l.d, public._working_day_after(l.d, 2), count(DISTINCT w.entry_date)::int,
         (array_agg(w.uid ORDER BY w.entry_date DESC))[1], (array_agg(u.code::text ORDER BY w.entry_date DESC))[1], (array_agg(u.name::text ORDER BY w.entry_date DESC))[1], count(DISTINCT w.uid)::int,
         (array_agg(w.ps ORDER BY w.entry_date DESC))[1], (array_agg(w.pe ORDER BY w.entry_date DESC))[1]
    FROM left_ l JOIN worked w ON w.id = l.id JOIN public.units u ON u.id = w.uid
   WHERE NOT EXISTS (SELECT 1 FROM public.exit_pay_settled e WHERE e.candidate_id = l.id AND e.last_day = l.d)
   GROUP BY l.id, l.employee_code, l.full_name, l.d ORDER BY l.d, l.full_name;
END $$;

-- Paid outside Radiant (cash, Pages Payroll…): date and how, once. Leaves the list; nothing else changes.
CREATE OR REPLACE FUNCTION public.exit_pay_mark_paid(_candidate uuid, _paid_on date, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _d date;
BEGIN
  IF NOT (public.current_user_is_backoffice() AND coalesce(public.current_user_can_process_payroll(), false)) THEN RAISE EXCEPTION 'Only people who process payroll can mark this'; END IF;
  IF btrim(coalesce(_note, '')) = '' THEN RAISE EXCEPTION 'Write how it was paid'; END IF;
  SELECT x.last_day INTO _d FROM public.exit_pay_due() x WHERE x.candidate_id = _candidate;
  IF _d IS NULL THEN RAISE EXCEPTION 'This person is no longer on the list'; END IF;
  IF _paid_on IS NULL OR _paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date OR _paid_on < _d - 45 THEN RAISE EXCEPTION 'Check the payment date'; END IF;
  INSERT INTO public.exit_pay_settled (candidate_id, last_day, paid_on, note, recorded_by) VALUES (_candidate, _d, _paid_on, btrim(_note), public.current_user_candidate_id()) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public._working_day_after(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.exit_pay_due(), public.exit_pay_mark_paid(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exit_pay_due(), public.exit_pay_mark_paid(uuid, date, text) TO authenticated;
