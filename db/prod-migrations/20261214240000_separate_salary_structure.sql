-- Separate salary structure (payroll) beside the billing structure (invoice), and
-- periodic (quarterly / half-yearly / yearly) salary lines accrued on payslip snapshots
-- and paid out separately. Billing lines and invoices are untouched; a role without a
-- salary structure pays exactly its billing lines, as before.
-- Old function bodies: ~/Radiant-backups/functions-20261214/
BEGIN;
SET LOCAL lock_timeout = '8s';

ALTER TABLE public.contract_resources ADD COLUMN IF NOT EXISTS salary_structure jsonb;
ALTER TABLE public.contract_rate_revisions ADD COLUMN IF NOT EXISTS salary_structure jsonb;
ALTER TABLE public.payroll_run_snapshots ADD COLUMN IF NOT EXISTS deferred jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN public.contract_resources.salary_structure IS
  'Payroll-only lines {components, benefits, deductions, employer_contributions}; earnings may carry payout = monthly|quarterly|half_yearly|yearly. NULL/{} = salary follows the billing lines.';
COMMENT ON COLUMN public.payroll_run_snapshots.deferred IS
  'Salary lines earned this period but paid later (quarterly/half-yearly/yearly): [{name, amount, payout}]. Not part of gross or net.';

-- A new rate revision carries the role's salary structure unless the writer sent its own.
CREATE OR REPLACE FUNCTION public.rate_revision_carry_salary()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.salary_structure IS NULL THEN
    SELECT r.salary_structure INTO NEW.salary_structure FROM public.contract_resources r WHERE r.id = NEW.resource_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.rate_revision_carry_salary() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS a0_rate_revision_carry_salary ON public.contract_rate_revisions;
CREATE TRIGGER a0_rate_revision_carry_salary BEFORE INSERT ON public.contract_rate_revisions
  FOR EACH ROW EXECUTE FUNCTION public.rate_revision_carry_salary();

-- Salary-structure edits respect Contracts › Salary structure (no row = whoever edits the role).
CREATE OR REPLACE FUNCTION public.enforce_salary_structure_permission()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _new jsonb;
  _old jsonb;
  _before jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'contract_rate_revisions' AND TG_OP = 'INSERT' THEN
    SELECT r.salary_structure INTO _before FROM public.contract_resources r WHERE r.id = NEW.resource_id;
  ELSIF TG_OP = 'UPDATE' THEN
    _before := OLD.salary_structure;
  END IF;
  _new := public.contract_lines_salary_rules(NEW.components, NEW.benefits, NEW.deductions, NEW.employer_contributions);
  IF TG_OP = 'UPDATE' THEN
    _old := public.contract_lines_salary_rules(OLD.components, OLD.benefits, OLD.deductions, OLD.employer_contributions);
  END IF;
  IF jsonb_path_query_array(_new, '$[*][*] ? (@ != null)') = COALESCE(jsonb_path_query_array(_old, '$[*][*] ? (@ != null)'), '[]'::jsonb)
     AND COALESCE(NEW.salary_structure, '{}'::jsonb) = COALESCE(_before, '{}'::jsonb) THEN
    RETURN NEW;
  END IF;
  IF public.current_user_explicit_permission('contracts', 'salary_structure', 'edit') IS FALSE THEN
    RAISE EXCEPTION 'SALARY_STRUCTURE: Access Control does not allow you to change the salary structure (Contracts › Salary structure).'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_salary_structure_permission ON public.contract_resources;
CREATE TRIGGER a0_salary_structure_permission
  BEFORE INSERT OR UPDATE OF components, benefits, deductions, employer_contributions, salary_structure ON public.contract_resources
  FOR EACH ROW EXECUTE FUNCTION public.enforce_salary_structure_permission();
DROP TRIGGER IF EXISTS a1_salary_structure_permission ON public.contract_rate_revisions;
CREATE TRIGGER a1_salary_structure_permission
  BEFORE INSERT OR UPDATE OF salary_structure ON public.contract_rate_revisions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_salary_structure_permission();

CREATE OR REPLACE FUNCTION public.promote_due_contract_rates()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT * FROM contract_rate_revisions
    WHERE status = 'approved' AND promoted_at IS NULL
      AND effective_from <= (now() AT TIME ZONE 'Asia/Kolkata')::date
    ORDER BY effective_from
  LOOP
    UPDATE contract_resources SET
      gross = r.gross, components = r.components, benefits = r.benefits,
      deductions = r.deductions, employer_contributions = r.employer_contributions,
      payroll_day_base_id = r.payroll_day_base_id, billing_day_base_id = r.billing_day_base_id,
      shift_hours = r.shift_hours,
      salary_structure = COALESCE(r.salary_structure, salary_structure), updated_at = now()
    WHERE id = r.resource_id;
    UPDATE contract_rate_revisions SET promoted_at = now(), updated_at = now() WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.update_scheduled_contract_rate_revision(_id uuid, _effective_from date, _effective_to date, _payload jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE rev contract_rate_revisions; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NOT public.current_user_can_edit_contract_rates() THEN
    RAISE EXCEPTION 'Only Super Admin or Leadership can edit rates' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO rev FROM contract_rate_revisions WHERE id = _id FOR UPDATE;
  IF rev.id IS NULL OR rev.status <> 'approved' OR rev.promoted_at IS NOT NULL OR rev.effective_from <= today THEN
    RAISE EXCEPTION 'Only upcoming revised rates can be edited';
  END IF;
  IF _effective_from IS NULL OR _effective_to IS NULL OR _effective_to < _effective_from THEN
    RAISE EXCEPTION 'Choose a valid applicable from / till range';
  END IF;
  IF _effective_from <= today THEN
    RAISE EXCEPTION 'Applicable from must be a future date';
  END IF;

  -- Move the end of the rate immediately before this one.
  UPDATE contract_rate_revisions
  SET effective_to = _effective_from - 1, updated_at = now()
  WHERE resource_id = rev.resource_id
    AND id <> rev.id
    AND status IN ('approved','expired')
    AND effective_to = rev.effective_from - 1;

  UPDATE contract_rate_revisions SET
    effective_from = _effective_from,
    effective_to = _effective_to,
    gross = COALESCE((_payload->>'gross')::numeric, gross),
    components = COALESCE(_payload->'components', components),
    benefits = COALESCE(_payload->'benefits', benefits),
    deductions = COALESCE(_payload->'deductions', deductions),
    employer_contributions = COALESCE(_payload->'employer_contributions', employer_contributions),
    payroll_day_base_id = CASE WHEN _payload ? 'payroll_day_base_id' THEN NULLIF(_payload->>'payroll_day_base_id','')::uuid ELSE payroll_day_base_id END,
    billing_day_base_id = CASE WHEN _payload ? 'billing_day_base_id' THEN NULLIF(_payload->>'billing_day_base_id','')::uuid ELSE billing_day_base_id END,
    shift_hours = COALESCE((_payload->>'shift_hours')::int, shift_hours),
    salary_structure = CASE WHEN _payload ? 'salary_structure' THEN _payload->'salary_structure' ELSE salary_structure END,
    updated_at = now()
  WHERE id = _id;
END $function$;

CREATE OR REPLACE FUNCTION public.save_payroll_posting_atomic(_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  run public.payroll_runs%ROWTYPE;
  sheet public.attendance_sheets%ROWTYPE;
  rid uuid := (_payload->>'runId')::uuid;
  uid uuid := (_payload->>'unitId')::uuid;
  ver integer := (_payload->>'version')::integer;
  mode text := _payload->>'mode';
  ref text;
  kind text;
  item jsonb;
  key text;
  cols text;
  n integer;
  latest integer;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.current_user_can_process_payroll(),false) THEN
    RAISE EXCEPTION 'Payroll processing is not permitted' USING ERRCODE='42501';
  END IF;
  IF mode IS NULL OR mode NOT IN ('regular','amendment') OR ver IS NULL OR ver < 1 THEN
    RAISE EXCEPTION 'Invalid payroll posting mode or version';
  END IF;
  -- Lock the run before reading or changing any ledger; concurrent clicks serialize.
  SELECT * INTO run FROM public.payroll_runs WHERE id=rid FOR UPDATE;
  IF NOT FOUND OR run.unit_id IS DISTINCT FROM uid
    OR run.period_start IS DISTINCT FROM (_payload->>'periodStart')::date
    OR run.period_end IS DISTINCT FROM (_payload->>'periodEnd')::date THEN
    RAISE EXCEPTION 'Payroll run or period does not match';
  END IF;
  SELECT * INTO sheet FROM public.attendance_sheets
    WHERE unit_id=uid AND period_start=run.period_start AND period_end=run.period_end FOR UPDATE;
  IF NOT FOUND OR coalesce(sheet.current_version,1)<>ver THEN
    RAISE EXCEPTION 'Attendance changed; reopen and review payroll';
  END IF;
  SELECT coalesce(max(version),0) INTO latest FROM public.payroll_run_snapshots WHERE payroll_run_id=rid;
  -- Never silently replace settled money on a retry or replay.
  IF latest>=ver THEN RAISE EXCEPTION 'This payroll version is already saved; reopen payroll to see its result'; END IF;
  IF mode='regular' THEN
    IF run.status<>'approved' OR run.payroll_status='processed' OR sheet.status<>'approved' THEN
      RAISE EXCEPTION 'Approved, unprocessed payroll and approved attendance are required';
    END IF;
    kind:='payroll_run'; ref:='payroll_run:'||rid;
  ELSE
    IF run.payroll_status<>'processed' OR latest=0 OR sheet.amendment_status<>'approved' THEN
      RAISE EXCEPTION 'A paid payroll and approved attendance amendment are required';
    END IF;
    kind:='payroll_amendment'; ref:='payroll_run:'||rid||':v'||ver;
  END IF;
  FOREACH key IN ARRAY ARRAY['deductions','additions','contributions','holds','snapshots'] LOOP
    IF jsonb_typeof(_payload->key) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Missing payroll %',key; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(_payload->key) LOOP
      IF item->>'candidate_id' IS NULL OR NOT EXISTS(SELECT 1 FROM public.candidates WHERE id=(item->>'candidate_id')::uuid) THEN
        RAISE EXCEPTION 'Payroll employee not found';
      END IF;
      IF key IN ('deductions','additions','contributions') AND
        (item->>'source_kind' IS DISTINCT FROM kind OR item->>'source_ref' IS DISTINCT FROM ref) THEN
        RAISE EXCEPTION 'Payroll line reference does not match';
      END IF;
      IF key IN ('deductions','contributions','holds','snapshots') AND (item->>'unit_id')::uuid IS DISTINCT FROM uid THEN
        RAISE EXCEPTION 'Payroll line site does not match';
      END IF;
      IF key IN ('contributions','holds','snapshots') AND (item->>'payroll_run_id')::uuid IS DISTINCT FROM rid THEN
        RAISE EXCEPTION 'Payroll line run does not match';
      END IF;
      IF key='snapshots' AND (item->>'version')::integer IS DISTINCT FROM ver THEN RAISE EXCEPTION 'Snapshot version does not match'; END IF;
      IF key IN ('deductions','additions','contributions') AND
        (item->>'amount' IS NULL OR item->>'amount' IN ('NaN','Infinity','-Infinity')) THEN RAISE EXCEPTION 'Invalid payroll amount'; END IF;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(_payload->'snapshots')=0 THEN RAISE EXCEPTION 'Payroll snapshot cannot be empty'; END IF;
  DELETE FROM public.deductions WHERE source_kind=kind AND source_ref=ref;
  DELETE FROM public.additions WHERE source_kind=kind AND source_ref=ref;
  DELETE FROM public.employer_contributions WHERE payroll_run_id=rid AND source_kind=kind AND source_ref=ref;
  IF mode='regular' THEN DELETE FROM public.payroll_processing_holds WHERE payroll_run_id=rid; END IF;
  -- Only explicitly allowlisted columns are inserted; IDs and audit timestamps use defaults.
  cols:='unit_id,candidate_id,deduction_type_id,deduction_name,deduction_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref';
  EXECUTE format('INSERT INTO public.deductions (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.deductions,$1)',cols,cols) USING _payload->'deductions';
  cols:='candidate_id,addition_type_id,addition_name,addition_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref';
  EXECUTE format('INSERT INTO public.additions (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.additions,$1)',cols,cols) USING _payload->'additions';
  cols:='candidate_id,unit_id,payroll_run_id,contribution_name,amount,frequency,period_start,period_end,contribution_date,status,notes,source_kind,source_ref';
  EXECUTE format('INSERT INTO public.employer_contributions (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.employer_contributions,$1)',cols,cols) USING _payload->'contributions';
  IF mode='regular' THEN
    INSERT INTO public.payroll_processing_holds(payroll_run_id,candidate_id,unit_id,reason,status,created_by)
    SELECT payroll_run_id,candidate_id,unit_id,reason,status,auth.uid()
    FROM jsonb_populate_recordset(NULL::public.payroll_processing_holds,_payload->'holds');
  END IF;
  INSERT INTO public.payroll_run_snapshots(payroll_run_id,unit_id,candidate_id,version,employee_code,full_name,paid_days,ed_days,gross,total_deductions,total_employer,net_pay,earnings,deductions,employer_contributions,additions,deferred,on_hold,posted_by)
  SELECT payroll_run_id,unit_id,candidate_id,version,employee_code,full_name,paid_days,ed_days,gross,total_deductions,total_employer,net_pay,earnings,deductions,employer_contributions,additions,COALESCE(deferred,'[]'::jsonb),on_hold,auth.uid()
  FROM jsonb_populate_recordset(NULL::public.payroll_run_snapshots,_payload->'snapshots');
  UPDATE public.payroll_runs SET payroll_status='processed',payroll_processed_at=now(),payroll_processed_by=auth.uid() WHERE id=rid;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Payroll completion was not saved'; END IF;
  IF mode='amendment' THEN
    UPDATE public.attendance_sheets SET amendment_status='processed' WHERE id=sheet.id;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'Amendment completion was not saved'; END IF;
  END IF;
END;
$function$;

-- Periodic salary pay-outs (bonus quarterly / half-yearly / yearly): one row per person, line and cycle.
CREATE TABLE IF NOT EXISTS public.salary_deferred_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id),
  line_name text NOT NULL,
  payout text NOT NULL CHECK (payout IN ('quarterly', 'half_yearly', 'yearly')),
  cycle_start date NOT NULL,
  cycle_end date NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  paid_on date NOT NULL,
  paid_note text NOT NULL CHECK (length(trim(paid_note)) > 0),
  paid_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (unit_id, candidate_id, line_name, cycle_start)
);
CREATE INDEX IF NOT EXISTS salary_deferred_payouts_unit_idx ON public.salary_deferred_payouts (unit_id, cycle_start);
ALTER TABLE public.salary_deferred_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.salary_deferred_payouts FROM anon;
GRANT SELECT, INSERT, DELETE ON public.salary_deferred_payouts TO authenticated;
DROP POLICY IF EXISTS salary_deferred_payouts_read ON public.salary_deferred_payouts;
CREATE POLICY salary_deferred_payouts_read ON public.salary_deferred_payouts FOR SELECT TO authenticated
  USING (public.current_user_module_access('payroll', 'view') OR candidate_id = public.current_user_candidate_id());
DROP POLICY IF EXISTS salary_deferred_payouts_write ON public.salary_deferred_payouts;
CREATE POLICY salary_deferred_payouts_write ON public.salary_deferred_payouts FOR INSERT TO authenticated
  WITH CHECK ((public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit'))
              AND paid_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date);
DROP POLICY IF EXISTS salary_deferred_payouts_undo ON public.salary_deferred_payouts;
CREATE POLICY salary_deferred_payouts_undo ON public.salary_deferred_payouts FOR DELETE TO authenticated
  USING (public.current_user_can_process_payroll() OR public.current_user_module_access('payroll', 'edit'));
DROP TRIGGER IF EXISTS zz_audit ON public.salary_deferred_payouts;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.salary_deferred_payouts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Payroll');

COMMIT;
