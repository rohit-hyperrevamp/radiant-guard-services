-- OT (Extra Duty) settings can be dated with the rate (owner 16-Dec, L&T Maharashtra per-hour OT from the rate sheet).
-- A revision whose ot_basis is set carries its own OT settings for its window; NULL = use the role's settings
-- (every older revision), so nothing changes for contracts that never dated their OT.
alter table public.contract_rate_revisions
  add column if not exists ot_basis text,
  add column if not exists ot_multiplier numeric,
  add column if not exists ot_formula text,
  add column if not exists ot_hourly_rate numeric,
  add column if not exists ot_hourly_esic numeric,
  add column if not exists ot_esi jsonb;

comment on column public.contract_rate_revisions.ot_basis is 'OT settings of this rate window (with ot_multiplier/ot_formula/ot_hourly_rate/ot_hourly_esic/ot_esi). NULL = the role''s current OT settings.';

-- Promotion copies a dated OT setting onto the role; a revision without one leaves the role's OT alone.
create or replace function public.promote_due_contract_rates()
 returns integer language plpgsql security definer set search_path to 'public' as $function$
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
      salary_structure = COALESCE(r.salary_structure, salary_structure),
      ot_basis = CASE WHEN r.ot_basis IS NOT NULL THEN r.ot_basis ELSE ot_basis END,
      ot_multiplier = CASE WHEN r.ot_basis IS NOT NULL THEN coalesce(r.ot_multiplier, 1) ELSE ot_multiplier END,
      ot_formula = CASE WHEN r.ot_basis IS NOT NULL THEN r.ot_formula ELSE ot_formula END,
      ot_hourly_rate = CASE WHEN r.ot_basis IS NOT NULL THEN r.ot_hourly_rate ELSE ot_hourly_rate END,
      ot_hourly_esic = CASE WHEN r.ot_basis IS NOT NULL THEN r.ot_hourly_esic ELSE ot_hourly_esic END,
      ot_esi = CASE WHEN r.ot_basis IS NOT NULL THEN r.ot_esi ELSE ot_esi END,
      updated_at = now()
    WHERE id = r.resource_id;
    UPDATE contract_rate_revisions SET promoted_at = now(), updated_at = now() WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

-- A first revision's expired base row keeps the role's OT settings with its old rate.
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
      ot_basis, ot_multiplier, ot_formula, ot_hourly_rate, ot_hourly_esic, ot_esi
    )
    VALUES (
      res.contract_id, res.id, 'expired', NULL, _effective_from - 1,
      res.gross, res.components, res.benefits, res.deductions, res.employer_contributions,
      res.payroll_day_base_id, res.billing_day_base_id, res.shift_hours, now(),
      auth.uid(), now(),
      -- The old window keeps the OT settings it was paid with.
      res.ot_basis, res.ot_multiplier, res.ot_formula, res.ot_hourly_rate, res.ot_hourly_esic, res.ot_esi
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
END $function$;
