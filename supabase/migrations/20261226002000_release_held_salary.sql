-- Held salaries: a payroll processor (not only an admin) can hold someone while processing, and a held salary can be
-- released later. Releasing posts that person's saved payslip lines and lets the Bank file pay them. No payslip amount changes.
ALTER TABLE public.payroll_processing_holds
  ADD COLUMN IF NOT EXISTS released_at timestamptz,
  ADD COLUMN IF NOT EXISTS released_by uuid,
  ADD COLUMN IF NOT EXISTS release_note text,
  ADD COLUMN IF NOT EXISTS released_version integer;

DROP POLICY IF EXISTS "Payroll processors insert holds" ON public.payroll_processing_holds;
CREATE POLICY "Payroll processors insert holds" ON public.payroll_processing_holds FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_can_process_payroll()) AND status = 'on_hold');
DROP POLICY IF EXISTS "Payroll processors delete holds" ON public.payroll_processing_holds;
CREATE POLICY "Payroll processors delete holds" ON public.payroll_processing_holds FOR DELETE TO authenticated
  USING ((SELECT public.current_user_can_process_payroll()));
DROP POLICY IF EXISTS "Payroll viewers read holds" ON public.payroll_processing_holds;
CREATE POLICY "Payroll viewers read holds" ON public.payroll_processing_holds FOR SELECT TO authenticated
  USING ((SELECT public.current_user_sees_payroll_money()) AND (SELECT public.current_user_is_backoffice())
         AND payroll_run_id IN (SELECT id FROM public.payroll_runs));

-- _lines = {deductions:[…], additions:[…], contributions:[…]} built by the same code that posts a normal payroll;
-- every line must be on the person's saved payslip.
CREATE OR REPLACE FUNCTION public.payroll_release_hold(_run uuid, _candidate uuid, _note text, _lines jsonb)
 RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE run payroll_runs%ROWTYPE; h payroll_processing_holds%ROWTYPE; s payroll_run_snapshots%ROWTYPE; k text; item jsonb; side jsonb; ref text := 'payroll_run:' || _run;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(current_user_can_process_payroll(), false) THEN
    RAISE EXCEPTION 'Only a payroll processor can release a held salary' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(coalesce(_note, '')), '') IS NULL THEN RAISE EXCEPTION 'Write why the salary is released'; END IF;
  SELECT * INTO run FROM payroll_runs WHERE id = _run FOR UPDATE;
  IF NOT FOUND OR run.payroll_status IS DISTINCT FROM 'processed' THEN RAISE EXCEPTION 'This payroll is not processed yet'; END IF;
  IF NOT is_admin_user() AND current_user_has_branch_scope() AND NOT is_unit_in_current_user_branch(run.unit_id) THEN
    RAISE EXCEPTION 'This client is not in your branch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO h FROM payroll_processing_holds WHERE payroll_run_id = _run AND candidate_id = _candidate FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This salary is not on hold'; END IF;
  IF h.status = 'released' THEN RAISE EXCEPTION 'This salary is already released'; END IF;
  SELECT * INTO s FROM payroll_run_snapshots WHERE payroll_run_id = _run AND candidate_id = _candidate ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'The saved payslip was not found'; END IF;
  FOREACH k IN ARRAY ARRAY['deductions','additions','contributions'] LOOP
    side := CASE k WHEN 'deductions' THEN s.deductions WHEN 'additions' THEN s.additions ELSE s.employer_contributions END;
    FOR item IN SELECT value FROM jsonb_array_elements(coalesce(_lines->k, '[]')) LOOP
      IF (item->>'candidate_id')::uuid IS DISTINCT FROM _candidate OR item->>'source_ref' IS DISTINCT FROM ref OR item->>'source_kind' IS DISTINCT FROM 'payroll_run'
         OR (item->>'unit_id')::uuid IS DISTINCT FROM run.unit_id
         OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(side, '[]')) x
                         WHERE x->>'name' = coalesce(item->>'deduction_name', item->>'addition_name', item->>'contribution_name')
                           AND abs((x->>'amount')::numeric - (item->>'amount')::numeric) < 0.011) THEN
        RAISE EXCEPTION 'A line does not match the saved payslip; refresh and try again';
      END IF;
    END LOOP;
  END LOOP;
  INSERT INTO deductions(unit_id,candidate_id,deduction_type_id,deduction_name,deduction_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref)
    SELECT unit_id,candidate_id,deduction_type_id,deduction_name,deduction_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref
      FROM jsonb_populate_recordset(NULL::deductions, coalesce(_lines->'deductions', '[]'));
  INSERT INTO additions(candidate_id,addition_type_id,addition_name,addition_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref)
    SELECT candidate_id,addition_type_id,addition_name,addition_date,amount,calculation_type,entry_mode,installments,description,status,source_kind,source_ref
      FROM jsonb_populate_recordset(NULL::additions, coalesce(_lines->'additions', '[]'));
  INSERT INTO employer_contributions(candidate_id,unit_id,payroll_run_id,contribution_name,amount,frequency,period_start,period_end,contribution_date,status,notes,source_kind,source_ref)
    SELECT candidate_id,unit_id,_run,contribution_name,amount,frequency,period_start,period_end,contribution_date,status,notes,source_kind,source_ref
      FROM jsonb_populate_recordset(NULL::employer_contributions, coalesce(_lines->'contributions', '[]'));
  UPDATE payroll_processing_holds SET status = 'released', released_at = now(), released_by = auth.uid(), release_note = btrim(_note), released_version = s.version, updated_at = now() WHERE id = h.id;
  UPDATE payroll_run_snapshots SET on_hold = false WHERE payroll_run_id = _run AND candidate_id = _candidate;
  INSERT INTO system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, details)
    VALUES ('Payroll', 'release_hold', 'payroll_runs', _run::text, s.full_name, auth.uid(), 'success',
            jsonb_build_object('candidate_id', _candidate, 'net_pay', s.net_pay, 'note', btrim(_note)));
  RETURN s.net_pay;
END $$;
REVOKE ALL ON FUNCTION public.payroll_release_hold(uuid, uuid, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.payroll_release_hold(uuid, uuid, text, jsonb) TO authenticated;

-- Bank file: a released salary is payable, from the payslip it was released with; everyone else as before (first payslip).
CREATE OR REPLACE FUNCTION public._bank_file_payable(_runs uuid[])
 RETURNS TABLE(payroll_run_id uuid, unit_id uuid, candidate_id uuid, employee_code text, full_name text, net_pay numeric, held boolean, file_at timestamp with time zone)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select f.payroll_run_id, r.unit_id, f.candidate_id, coalesce(f.employee_code, ''), coalesce(f.full_name, ''), coalesce(f.net_pay, 0),
         coalesce(f.on_hold, false) or exists (select 1 from payroll_processing_holds h
            where h.payroll_run_id = f.payroll_run_id and h.candidate_id = f.candidate_id and h.status <> 'released'),
         (select max(b.created_at) from payroll_bank_file_lines l join payroll_bank_files b on b.id = l.file_id
           where l.payroll_run_id = f.payroll_run_id and l.candidate_id = f.candidate_id and b.cancelled_at is null)
    from (select distinct on (s.payroll_run_id, s.candidate_id) s.*
            from payroll_run_snapshots s
            left join payroll_processing_holds rel on rel.payroll_run_id = s.payroll_run_id and rel.candidate_id = s.candidate_id and rel.status = 'released'
           where s.payroll_run_id = any(_runs) and (rel.released_version is null or s.version >= rel.released_version)
           order by s.payroll_run_id, s.candidate_id, s.version) f
    join payroll_runs r on r.id = f.payroll_run_id and r.payroll_status = 'processed';
$function$;
REVOKE ALL ON FUNCTION public._bank_file_payable(uuid[]) FROM public, anon, authenticated;
