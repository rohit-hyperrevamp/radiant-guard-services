-- Employee debts recovered through payroll (owner 18-Dec): every payslip records which
-- deduction it recovered and how much (snapshot `recoveries` = [{id, amount}]), so the
-- "Owed to us" register and the next payroll read recovered / pending from processed
-- payslips. Additions and deductions now reach client-site payslips too (engine change).

ALTER TABLE public.payroll_run_snapshots ADD COLUMN IF NOT EXISTS recoveries jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_payroll_run_snapshots_recoveries ON public.payroll_run_snapshots (payroll_run_id, candidate_id, version) WHERE recoveries <> '[]'::jsonb;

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
  INSERT INTO public.payroll_run_snapshots(payroll_run_id,unit_id,candidate_id,version,employee_code,full_name,paid_days,ed_days,gross,total_deductions,total_employer,net_pay,earnings,deductions,employer_contributions,additions,deferred,recoveries,on_hold,posted_by)
  SELECT payroll_run_id,unit_id,candidate_id,version,employee_code,full_name,paid_days,ed_days,gross,total_deductions,total_employer,net_pay,earnings,deductions,employer_contributions,additions,COALESCE(deferred,'[]'::jsonb),COALESCE(recoveries,'[]'::jsonb),on_hold,auth.uid()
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

-- Recovered parts per deduction: latest snapshot version of each run (an amendment replaces
-- what that run recovered). Invoker rights: snapshots stay behind payroll_money_gate.
CREATE OR REPLACE FUNCTION public.deduction_recovery_history(_ids uuid[])
RETURNS TABLE(deduction_id uuid, unit_id uuid, period_start date, period_end date, amount numeric, payroll_run_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $$
  WITH s AS (
    SELECT s.payroll_run_id, s.candidate_id, s.version, s.recoveries
      FROM public.payroll_run_snapshots s
     WHERE s.recoveries <> '[]'::jsonb
  ), latest AS (
    SELECT s.* FROM s
     WHERE s.version = (SELECT max(x.version) FROM public.payroll_run_snapshots x
                         WHERE x.payroll_run_id = s.payroll_run_id AND x.candidate_id = s.candidate_id)
  )
  SELECT (r->>'id')::uuid, pr.unit_id, pr.period_start, pr.period_end, sum((r->>'amount')::numeric), pr.id
    FROM latest l
    JOIN public.payroll_runs pr ON pr.id = l.payroll_run_id
    CROSS JOIN LATERAL jsonb_array_elements(l.recoveries) r
   WHERE (r->>'id')::uuid = ANY(_ids)
   GROUP BY 1, 2, 3, 4, 6;
$$;
REVOKE ALL ON FUNCTION public.deduction_recovery_history(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduction_recovery_history(uuid[]) TO authenticated, service_role;

-- "Owed to us" register feed: every open debt (active deduction that payroll recovers) with the
-- person, the site that recovers it (own site, else home site) and whether the person left.
-- Invoker rights: deductions stay behind their Payroll / Invoice view policy.
CREATE OR REPLACE FUNCTION public.owed_to_us_rows(_candidate uuid DEFAULT NULL)
RETURNS TABLE(
  id uuid, candidate_id uuid, deduction_name text, deduction_date date, amount numeric, installments integer,
  source_kind text, entry_mode text, include_in_total_days boolean, unit_id uuid, description text,
  emi_group_id uuid, emi_total integer, deduction_type_code text,
  employee_code text, full_name text, recover_unit_id uuid, unit_code text, unit_name text, left_site text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $$
  SELECT d.id, d.candidate_id, d.deduction_name, d.deduction_date, d.amount, d.installments,
         d.source_kind, d.entry_mode, d.include_in_total_days, d.unit_id, d.description,
         d.emi_group_id, d.emi_total, t.code::text,
         c.employee_code::text, c.full_name::text, COALESCE(d.unit_id, c.unit_id), u.code::text, u.name::text,
         CASE WHEN c.id IS NULL OR c.status IS DISTINCT FROM 'active' OR c.is_enabled IS NOT TRUE THEN 'left'
              WHEN d.unit_id IS NOT NULL AND c.unit_id IS DISTINCT FROM d.unit_id
                   AND NOT EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = d.unit_id) THEN 'moved' END
    FROM public.deductions d
    LEFT JOIN public.deduction_types t ON t.id = d.deduction_type_id
    LEFT JOIN public.candidates c ON c.id = d.candidate_id
    LEFT JOIN public.units u ON u.id = COALESCE(d.unit_id, c.unit_id)
   WHERE d.status = 'active'
     AND COALESCE(d.source_kind, '') NOT IN ('payroll_amendment', 'payroll_run')
     AND COALESCE(d.source_kind, '') NOT LIKE 'pages\_%'
     AND d.amount > 0
     AND (_candidate IS NULL OR d.candidate_id = _candidate);
$$;
REVOKE ALL ON FUNCTION public.owed_to_us_rows(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owed_to_us_rows(uuid) TO authenticated, service_role;

-- A new debt without a site is recovered where the person is based: stamp the home site at insert
-- so the Deductions page shows it (and can change it) and two sites never both take it.
CREATE OR REPLACE FUNCTION public.deductions_default_recovery_site()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.unit_id IS NULL AND COALESCE(NEW.source_kind, '') NOT IN ('payroll_run', 'payroll_amendment')
     AND COALESCE(NEW.source_kind, '') NOT LIKE 'pages\_%' THEN
    SELECT c.unit_id INTO NEW.unit_id FROM public.candidates c WHERE c.id = NEW.candidate_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.deductions_default_recovery_site() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_deductions_default_recovery_site ON public.deductions;
CREATE TRIGGER a0_deductions_default_recovery_site BEFORE INSERT ON public.deductions
  FOR EACH ROW EXECUTE FUNCTION public.deductions_default_recovery_site();
