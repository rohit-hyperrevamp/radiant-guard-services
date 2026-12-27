-- A deduction that a processed payslip has already taken stays on record: deleting it (or lowering
-- it below what was taken) made the money vanish from "Penalties & recoveries" while the guard had
-- paid it. A wrong entry is given back with an addition, or its rest is cancelled.
-- Safe to run twice.
CREATE OR REPLACE FUNCTION public.guard_recovered_deduction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _taken numeric;
BEGIN
  -- Clean-up through another table (a test person removed with everything) is not a correction.
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'UPDATE' AND NEW.amount >= OLD.amount AND NEW.candidate_id IS NOT DISTINCT FROM OLD.candidate_id THEN
    RETURN NEW;
  END IF;
  SELECT round(COALESCE(sum((x->>'amount')::numeric), 0), 2) INTO _taken
    FROM (SELECT DISTINCT ON (s.payroll_run_id) s.recoveries, s.payroll_run_id
            FROM public.payroll_run_snapshots s
           WHERE s.candidate_id = OLD.candidate_id
           ORDER BY s.payroll_run_id, s.version DESC) p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id AND r.payroll_status = 'processed'
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p.recoveries, '[]'::jsonb)) x
   WHERE x->>'id' = OLD.id::text;
  IF _taken > 0 AND (TG_OP = 'DELETE' OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id OR NEW.amount < _taken) THEN
    RAISE EXCEPTION '₹% of this deduction was already taken on a processed payslip, so it stays on record. If it was wrong, give the money back with an addition, and set the deduction to Cancelled to stop the rest.', _taken
      USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.guard_recovered_deduction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a1_guard_recovered_deduction ON public.deductions;
CREATE TRIGGER a1_guard_recovered_deduction BEFORE DELETE OR UPDATE OF amount, candidate_id ON public.deductions
  FOR EACH ROW EXECUTE FUNCTION public.guard_recovered_deduction();
