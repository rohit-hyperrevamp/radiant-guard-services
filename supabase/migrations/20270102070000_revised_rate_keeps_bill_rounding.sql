-- "Round off" of the final billing rate, changed in the revised-rate editor, is now saved with that rate (it was dropped).
-- Who may approve or edit a rate is unchanged.
CREATE OR REPLACE FUNCTION public.approve_contract_rate_revision(_id uuid, _effective_from date, _effective_to date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE rev contract_rate_revisions; res contract_resources; prev_from date; info jsonb;
  via_request boolean := coalesce(current_setting('app.rate_change_request', true), '') = 'on';
BEGIN
  IF NOT via_request AND NOT public.current_user_can_edit_contract_rates() THEN
    RAISE EXCEPTION 'Only Super Admin or Leadership can approve rates' USING ERRCODE = '42501';
  END IF;
  -- A revised rate has a start date only (owner 15-Dec): it runs until the next revision. _effective_to is ignored.
  IF _effective_from IS NULL THEN
    RAISE EXCEPTION 'Choose the date the revised rate starts';
  END IF;

  SELECT * INTO rev FROM contract_rate_revisions WHERE id = _id FOR UPDATE;
  IF rev.id IS NULL OR rev.status <> 'new_rate' THEN
    RAISE EXCEPTION 'This revised rate is no longer pending';
  END IF;
  IF NOT via_request THEN
    info := public.rate_change_closed_info(rev.resource_id, _effective_from, NULL);
    IF (info ->> 'closed')::boolean THEN
      RAISE EXCEPTION 'CLOSED_MONTH: % — send it for approval; the difference becomes arrears on a later invoice', info ->> 'reason';
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM contract_rate_revisions
    WHERE resource_id = rev.resource_id
      AND status = 'approved'
      AND effective_from >= _effective_from
  ) THEN
    RAISE EXCEPTION 'Applicable from date must be after the present rate''s start date';
  END IF;

  SELECT * INTO res FROM contract_resources WHERE id = rev.resource_id;
  SELECT effective_from INTO prev_from
  FROM contract_rate_revisions
  WHERE resource_id = rev.resource_id AND status = 'approved'
  ORDER BY effective_from DESC
  LIMIT 1;

  IF prev_from IS NOT NULL THEN
    UPDATE contract_rate_revisions
    SET status = 'expired', effective_to = _effective_from - 1, updated_at = now()
    WHERE resource_id = rev.resource_id
      AND status = 'approved'
      AND effective_from = prev_from;
  ELSE
    INSERT INTO contract_rate_revisions (
      contract_id, resource_id, status, effective_from, effective_to,
      gross, components, benefits, deductions, employer_contributions,
      payroll_day_base_id, billing_day_base_id, shift_hours, promoted_at,
      approved_by, approved_at,
      ot_basis, ot_multiplier, ot_formula, ot_hourly_rate, ot_hourly_esic, ot_esi, round_off_final, billing_wo_paid, salary_wo_paid, invoice_ed_rate_formula
    )
    VALUES (
      res.contract_id, res.id, 'expired', NULL, _effective_from - 1,
      res.gross, res.components, res.benefits, res.deductions, res.employer_contributions,
      res.payroll_day_base_id, res.billing_day_base_id, res.shift_hours, now(),
      auth.uid(), now(),
      -- The old window keeps the OT settings it was paid with.
      res.ot_basis, res.ot_multiplier, res.ot_formula, res.ot_hourly_rate, res.ot_hourly_esic, res.ot_esi,
      -- and the bill rounding it was invoiced with.
      res.round_off_final, res.billing_wo_paid, res.salary_wo_paid,
      case when rev.invoice_ed_rate_formula is null then null when res.ot_basis = 'hourly' then '' else coalesce(res.invoice_ed_rate_formula, '') end
    );
  END IF;

  -- A revised rate with its own OT: the earlier rates that read the role's OT keep what they were billed and paid with.
  UPDATE contract_rate_revisions x SET invoice_ed_rate_formula = CASE WHEN coalesce(x.ot_basis, res.ot_basis) = 'hourly' THEN '' ELSE coalesce(res.invoice_ed_rate_formula, '') END
   WHERE rev.invoice_ed_rate_formula IS NOT NULL AND x.resource_id = rev.resource_id AND x.id <> rev.id AND x.status IN ('approved', 'expired') AND x.invoice_ed_rate_formula IS NULL;
  UPDATE contract_rate_revisions x SET ot_basis = res.ot_basis, ot_multiplier = res.ot_multiplier, ot_formula = res.ot_formula, ot_hourly_rate = res.ot_hourly_rate, ot_hourly_esic = res.ot_hourly_esic, ot_esi = res.ot_esi
   WHERE rev.ot_basis IS NOT NULL AND x.resource_id = rev.resource_id AND x.id <> rev.id AND x.status IN ('approved', 'expired') AND x.ot_basis IS NULL;

  -- A revised rate with its own bill rounding: earlier rates keep the one they were billed with.
  UPDATE contract_rate_revisions x SET round_off_final = coalesce(res.round_off_final, false)
   WHERE rev.round_off_final IS NOT NULL AND x.resource_id = rev.resource_id AND x.id <> rev.id AND x.status IN ('approved', 'expired') AND x.round_off_final IS NULL;

  UPDATE contract_rate_revisions
  SET status = 'approved',
      effective_from = _effective_from,
      effective_to = NULL,
      approved_by = auth.uid(),
      approved_at = now(),
      updated_at = now()
  WHERE id = _id;

  PERFORM public.promote_due_contract_rates();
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
  IF _effective_from IS NULL THEN
    RAISE EXCEPTION 'Choose the date the revised rate starts';
  END IF;
  IF _effective_from <= today THEN
    RAISE EXCEPTION 'Applicable from must be a future date';
  END IF;

  IF EXISTS (SELECT 1 FROM contract_rate_revisions x WHERE x.resource_id = rev.resource_id AND x.id <> rev.id AND x.status IN ('approved','expired')
             AND x.effective_from BETWEEN least(rev.effective_from, _effective_from) AND greatest(rev.effective_from, _effective_from)) THEN
    RAISE EXCEPTION 'Another revised rate of this role starts in between. Change or cancel that one first.';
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
    effective_to = NULL,
    gross = COALESCE((_payload->>'gross')::numeric, gross),
    components = COALESCE(_payload->'components', components),
    benefits = COALESCE(_payload->'benefits', benefits),
    deductions = COALESCE(_payload->'deductions', deductions),
    employer_contributions = COALESCE(_payload->'employer_contributions', employer_contributions),
    payroll_day_base_id = CASE WHEN _payload ? 'payroll_day_base_id' THEN NULLIF(_payload->>'payroll_day_base_id','')::uuid ELSE payroll_day_base_id END,
    billing_day_base_id = CASE WHEN _payload ? 'billing_day_base_id' THEN NULLIF(_payload->>'billing_day_base_id','')::uuid ELSE billing_day_base_id END,
    shift_hours = COALESCE((_payload->>'shift_hours')::int, shift_hours),
    billing_wo_paid = COALESCE((_payload->>'billing_wo_paid')::boolean, billing_wo_paid), salary_wo_paid = COALESCE((_payload->>'salary_wo_paid')::boolean, salary_wo_paid),
    ot_basis = CASE WHEN _payload ? 'ot_basis' THEN _payload->>'ot_basis' ELSE ot_basis END,
    ot_multiplier = CASE WHEN _payload ? 'ot_basis' THEN (_payload->>'ot_multiplier')::numeric ELSE ot_multiplier END,
    ot_formula = CASE WHEN _payload ? 'ot_basis' THEN _payload->>'ot_formula' ELSE ot_formula END,
    ot_hourly_rate = CASE WHEN _payload ? 'ot_basis' THEN (_payload->>'ot_hourly_rate')::numeric ELSE ot_hourly_rate END,
    ot_hourly_esic = CASE WHEN _payload ? 'ot_basis' THEN (_payload->>'ot_hourly_esic')::numeric ELSE ot_hourly_esic END,
    ot_esi = CASE WHEN _payload ? 'ot_basis' THEN nullif(_payload->'ot_esi', 'null'::jsonb) ELSE ot_esi END,
    invoice_ed_rate_formula = CASE WHEN _payload ? 'invoice_ed_rate_formula' THEN _payload->>'invoice_ed_rate_formula' ELSE invoice_ed_rate_formula END,
    round_off_final = CASE WHEN _payload ? 'round_off_final' THEN (_payload->>'round_off_final')::boolean ELSE round_off_final END,
    salary_structure = CASE WHEN _payload ? 'salary_structure' THEN _payload->'salary_structure' ELSE salary_structure END,
    updated_at = now()
  WHERE id = _id;
END $function$;
