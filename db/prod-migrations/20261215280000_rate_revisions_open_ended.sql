-- Rate revisions have a start date only (owner 15-Dec): a revised rate runs from the day it starts until the next
-- revision (payroll/invoice already pick the latest started rate). Approval and upcoming-rate edits no longer take
-- an end date (the old _effective_to argument is ignored); approved rates whose end date was still in the future
-- are made open-ended — past end dates stay, so no closed month changes. When a rate is recorded stays in
-- created_at / approved_at. Backup: _bak_rate_rev_open_ended_20261215.

CREATE TABLE IF NOT EXISTS public._bak_rate_rev_open_ended_20261215 AS
  SELECT * FROM public.contract_rate_revisions WHERE status = 'approved' AND effective_to IS NOT NULL;
ALTER TABLE public._bak_rate_rev_open_ended_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_rate_rev_open_ended_20261215 FROM anon, authenticated;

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
      approved_by, approved_at
    )
    VALUES (
      res.contract_id, res.id, 'expired', NULL, _effective_from - 1,
      res.gross, res.components, res.benefits, res.deductions, res.employer_contributions,
      res.payroll_day_base_id, res.billing_day_base_id, res.shift_hours, now(),
      auth.uid(), now()
    );
  END IF;

  UPDATE contract_rate_revisions
  SET status = 'approved',
      effective_from = _effective_from,
      effective_to = NULL,
      approved_by = auth.uid(),
      approved_at = now(),
      updated_at = now()
  WHERE id = _id;

  PERFORM public.promote_due_contract_rates();
END $function$

;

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
    salary_structure = CASE WHEN _payload ? 'salary_structure' THEN _payload->'salary_structure' ELSE salary_structure END,
    updated_at = now()
  WHERE id = _id;
END $function$

;

UPDATE public.contract_rate_revisions SET effective_to = NULL, updated_at = now()
 WHERE status = 'approved' AND effective_to >= (now() AT TIME ZONE 'Asia/Kolkata')::date;
