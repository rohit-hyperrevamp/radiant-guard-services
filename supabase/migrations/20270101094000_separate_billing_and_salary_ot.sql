-- Owner 1-Jan-2027: OT billed to the client and OT paid to the guard are two settings.
-- The guard's own OT lives in salary_structure->'ot' (absent = same as the role's OT setting, so no contract changes here).
-- These functions carry it, and the invoice's OT formula, with the dated rates: months before a change keep the OT they had.

CREATE OR REPLACE FUNCTION public._salary_lines_text(_s jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select concat_ws(chr(12), _rate_lines_text(_s->'components'), _rate_lines_text(_s->'benefits'), _rate_lines_text(_s->'deductions'), _rate_lines_text(_s->'employer_contributions'), nullif(_s->'ot', 'null'::jsonb)::text)
$function$
;
CREATE OR REPLACE FUNCTION public.contract_role_lines_follow_rate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v contract_rate_revisions; info jsonb; bill boolean; sal boolean; ot boolean;
begin
  if auth.uid() is null then return null; end if;
  bill := _rate_lines_text(old.components) <> _rate_lines_text(new.components) or _rate_lines_text(old.benefits) <> _rate_lines_text(new.benefits)
    or _rate_lines_text(old.deductions) <> _rate_lines_text(new.deductions) or _rate_lines_text(old.employer_contributions) <> _rate_lines_text(new.employer_contributions);
  sal := new.salary_structure is not null and _salary_lines_text(old.salary_structure) <> _salary_lines_text(new.salary_structure);
  ot := (old.ot_basis, old.ot_multiplier, old.ot_formula, old.ot_hourly_rate, old.ot_hourly_esic, old.ot_esi)
    is distinct from (new.ot_basis, new.ot_multiplier, new.ot_formula, new.ot_hourly_rate, new.ot_hourly_esic, new.ot_esi);
  if not (bill or sal or ot) then return null; end if;
  v := _role_rate_in_force(new.id);
  if v.id is null then return null; end if;
  -- Only a rate that carried the role's amounts follows it; a rate with its own amounts is changed on the rate itself.
  bill := bill and _rate_lines_same(old.components, v.components) and _rate_lines_same(old.benefits, v.benefits)
    and _rate_lines_same(old.deductions, v.deductions) and _rate_lines_same(old.employer_contributions, v.employer_contributions)
    and (_rate_lines_text(new.components) <> _rate_lines_text(v.components) or _rate_lines_text(new.benefits) <> _rate_lines_text(v.benefits)
      or _rate_lines_text(new.deductions) <> _rate_lines_text(v.deductions) or _rate_lines_text(new.employer_contributions) <> _rate_lines_text(v.employer_contributions));
  sal := sal and _rate_lines_same(old.salary_structure->'components', v.salary_structure->'components')
    and _rate_lines_same(old.salary_structure->'benefits', v.salary_structure->'benefits')
    and _rate_lines_same(old.salary_structure->'deductions', v.salary_structure->'deductions')
    and _rate_lines_same(old.salary_structure->'employer_contributions', v.salary_structure->'employer_contributions')
    and old.salary_structure->'ot' is not distinct from v.salary_structure->'ot'
    and _salary_lines_text(new.salary_structure) <> _salary_lines_text(v.salary_structure);
  -- OT not dated on the rate is read from the role itself.
  ot := ot and v.ot_basis is not null
    and (old.ot_basis, old.ot_multiplier, old.ot_formula, old.ot_hourly_rate, old.ot_hourly_esic, old.ot_esi)
      is not distinct from (v.ot_basis, v.ot_multiplier, v.ot_formula, v.ot_hourly_rate, v.ot_hourly_esic, v.ot_esi);
  if not (bill or sal or ot) then return null; end if;
  info := rate_change_closed_info(new.id, v.effective_from, null);
  if coalesce((info->>'closed')::boolean, false) then
    raise exception 'Not saved: this role is billed by its rate from %, and bills or payroll are already made with it. Refresh the page and save again; you will be asked from when the change starts.',
      to_char(v.effective_from, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  update contract_rate_revisions set
    gross = case when bill then new.gross else gross end,
    components = case when bill then new.components else components end, benefits = case when bill then new.benefits else benefits end,
    deductions = case when bill then new.deductions else deductions end, employer_contributions = case when bill then new.employer_contributions else employer_contributions end,
    salary_structure = case when sal then new.salary_structure else salary_structure end,
    ot_basis = case when ot then new.ot_basis else ot_basis end, ot_multiplier = case when ot then new.ot_multiplier else ot_multiplier end,
    ot_formula = case when ot then new.ot_formula else ot_formula end, ot_hourly_rate = case when ot then new.ot_hourly_rate else ot_hourly_rate end,
    ot_hourly_esic = case when ot then new.ot_hourly_esic else ot_hourly_esic end, ot_esi = case when ot then new.ot_esi else ot_esi end,
    updated_at = now() where id = v.id;
  return null;
end $function$
;
CREATE OR REPLACE FUNCTION public.contract_role_change_apply(_resource uuid, _mode text, _patch jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r contract_resources; v contract_rate_revisions; n contract_rate_revisions; info jsonb; new_id uuid; k client_contracts; v_ot boolean := false;
  allowed text[] := array['gross','components','benefits','deductions','employer_contributions','salary_structure','payroll_day_base_id','billing_day_base_id','shift_hours',
                          'ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi','round_off_final','billing_wo_paid','salary_wo_paid','invoice_ed_rate_formula'];
begin
  if exists (select 1 from jsonb_object_keys(_patch) x where x <> all(allowed)) then raise exception 'Unknown rate field'; end if;
  select * into r from contract_resources where id = _resource for update;
  if r.id is null then raise exception 'Contract role not found'; end if;
  select * into k from client_contracts where id = r.contract_id;
  if not (current_user_can_edit_contract_rates() or (_mode = 'current' and (current_user_has_permission('contracts', 'resources', 'edit')
       or current_user_has_permission('contracts', 'edit_existing_rates', 'edit') or current_user_has_contract_edit_grant(r.contract_id)))) then
    raise exception 'You do not have permission to change this rate' using errcode = '42501'; end if;
  v := _role_rate_in_force(r.id);

  if _mode = 'current' then
    if v.id is null then return 'role'; end if;
    v_ot := _patch ? 'ot_basis';
    -- OT not dated on the rate is read from the role itself.
    if v.ot_basis is null then _patch := _patch - array['ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi']; end if;
    -- Earlier rates that read the role's OT keep what they were billed and paid with.
    update contract_rate_revisions x set ot_basis = r.ot_basis, ot_multiplier = r.ot_multiplier, ot_formula = r.ot_formula, ot_hourly_rate = r.ot_hourly_rate, ot_hourly_esic = r.ot_hourly_esic, ot_esi = r.ot_esi
     where v_ot and x.resource_id = r.id and x.id <> v.id and x.status in ('approved', 'expired') and x.ot_basis is null;
    -- Earlier rates that read the role's invoice OT formula keep it ('' = none; a per-hour rate never used it).
    update contract_rate_revisions x set invoice_ed_rate_formula = case when coalesce(x.ot_basis, r.ot_basis) = 'hourly' then '' else coalesce(r.invoice_ed_rate_formula, '') end
     where _patch ? 'invoice_ed_rate_formula' and x.resource_id = r.id and x.id <> v.id and x.status in ('approved', 'expired') and x.invoice_ed_rate_formula is null;
    -- Earlier rates that read the role's switch keep what they were billed and paid with.
    update contract_rate_revisions x set billing_wo_paid = coalesce(x.billing_wo_paid, r.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, r.salary_wo_paid)
     where (_patch ? 'billing_wo_paid' or _patch ? 'salary_wo_paid') and x.resource_id = r.id and x.id <> v.id and x.status in ('approved', 'expired');
    n := jsonb_populate_record(v, _patch);
    update contract_rate_revisions set gross = n.gross, components = n.components, benefits = n.benefits, deductions = n.deductions, employer_contributions = n.employer_contributions,
      salary_structure = n.salary_structure, payroll_day_base_id = n.payroll_day_base_id, billing_day_base_id = n.billing_day_base_id, shift_hours = n.shift_hours,
      ot_basis = n.ot_basis, ot_multiplier = n.ot_multiplier, ot_formula = n.ot_formula, ot_hourly_rate = n.ot_hourly_rate, ot_hourly_esic = n.ot_hourly_esic, ot_esi = n.ot_esi,
      round_off_final = n.round_off_final, billing_wo_paid = n.billing_wo_paid, salary_wo_paid = n.salary_wo_paid,
      invoice_ed_rate_formula = case when v.invoice_ed_rate_formula is null then null else n.invoice_ed_rate_formula end, updated_at = now() where id = v.id;
    return to_char(v.effective_from, 'DD Mon YYYY');
  elsif _mode = 'next' then
    if exists (select 1 from contract_rate_revisions x where x.resource_id = r.id and x.status = 'new_rate') then
      raise exception 'A revised rate is already being prepared for this designation. Finish or discard it first.'; end if;
    info := rate_change_closed_info(r.id, coalesce(v.effective_from, k.start_date, date '2000-01-01'), null);
    -- Earlier months keep the OT and rounding they were billed with.
    update contract_rate_revisions x set ot_basis = r.ot_basis, ot_multiplier = r.ot_multiplier, ot_formula = r.ot_formula, ot_hourly_rate = r.ot_hourly_rate, ot_hourly_esic = r.ot_hourly_esic, ot_esi = r.ot_esi
     where _patch ? 'ot_basis' and x.resource_id = r.id and x.status in ('approved', 'expired') and x.ot_basis is null;
    update contract_rate_revisions x set round_off_final = r.round_off_final
     where _patch ? 'round_off_final' and x.resource_id = r.id and x.status in ('approved', 'expired') and x.round_off_final is null;
    update contract_rate_revisions x set billing_wo_paid = coalesce(x.billing_wo_paid, r.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, r.salary_wo_paid)
     where (_patch ? 'billing_wo_paid' or _patch ? 'salary_wo_paid') and x.resource_id = r.id and x.status in ('approved', 'expired');
    -- Earlier rates that read the role's invoice OT formula keep it ('' = none; a per-hour rate never used it).
    update contract_rate_revisions x set invoice_ed_rate_formula = case when coalesce(x.ot_basis, r.ot_basis) = 'hourly' then '' else coalesce(r.invoice_ed_rate_formula, '') end
     where _patch ? 'invoice_ed_rate_formula' and x.resource_id = r.id and x.status in ('approved', 'expired') and x.invoice_ed_rate_formula is null;
    n := jsonb_populate_record(null::contract_rate_revisions, (to_jsonb(r) - array['ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi','round_off_final','invoice_ed_rate_formula']) || _patch);
    insert into contract_rate_revisions(contract_id, resource_id, status, gross, components, benefits, deductions, employer_contributions, salary_structure, payroll_day_base_id, billing_day_base_id, shift_hours,
        ot_basis, ot_multiplier, ot_formula, ot_hourly_rate, ot_hourly_esic, ot_esi, round_off_final, billing_wo_paid, salary_wo_paid, invoice_ed_rate_formula, created_by)
      values (r.contract_id, r.id, 'new_rate', n.gross, n.components, n.benefits, n.deductions, n.employer_contributions, n.salary_structure, n.payroll_day_base_id, n.billing_day_base_id, n.shift_hours,
        n.ot_basis, n.ot_multiplier, n.ot_formula, n.ot_hourly_rate, n.ot_hourly_esic, n.ot_esi, n.round_off_final, n.billing_wo_paid, n.salary_wo_paid, n.invoice_ed_rate_formula, auth.uid()) returning id into new_id;
    perform approve_contract_rate_revision(new_id, (info->>'first_open')::date, null);
    return to_char((info->>'first_open')::date, 'DD Mon YYYY');
  end if;
  raise exception 'Choose when the change starts';
end $function$
;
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
    UPDATE contract_rate_revisions x SET billing_wo_paid = coalesce(x.billing_wo_paid, c.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, c.salary_wo_paid)
      FROM contract_resources c
     WHERE c.id = r.resource_id AND x.resource_id = c.id AND x.id <> r.id AND x.status IN ('approved', 'expired')
       AND (coalesce(r.billing_wo_paid, c.billing_wo_paid) <> c.billing_wo_paid OR coalesce(r.salary_wo_paid, c.salary_wo_paid) <> c.salary_wo_paid);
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
      invoice_ed_rate_formula = CASE WHEN r.invoice_ed_rate_formula IS NOT NULL THEN nullif(trim(r.invoice_ed_rate_formula), '') ELSE invoice_ed_rate_formula END,
      round_off_final = coalesce(r.round_off_final, round_off_final), billing_wo_paid = coalesce(r.billing_wo_paid, billing_wo_paid), salary_wo_paid = coalesce(r.salary_wo_paid, salary_wo_paid),
      updated_at = now()
    WHERE id = r.resource_id;
    UPDATE contract_rate_revisions SET promoted_at = now(), updated_at = now() WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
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
    salary_structure = CASE WHEN _payload ? 'salary_structure' THEN _payload->'salary_structure' ELSE salary_structure END,
    updated_at = now()
  WHERE id = _id;
END $function$
;
