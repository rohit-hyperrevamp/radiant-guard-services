-- Owner 1-Jan-2027: nobody chooses Regular or Reliever when adding a person to an attendance sheet.
-- The client with the most duties is the regular one; only a deliberate "Always OT" is kept.
-- Fixes two faults: adding someone as "regular" moved his main client before a single duty was marked,
-- and an earlier "Reliever (OT)" choice could not be taken back by choosing "Regular".
CREATE OR REPLACE FUNCTION public.save_attendance_role_line(_candidate_id uuid, _unit_id uuid, _designation_id uuid, _shift_hours integer, _is_reliever boolean, _period_start date, _period_end date, _edit boolean DEFAULT false, _old_line_id uuid DEFAULT NULL::uuid, _old_designation_id uuid DEFAULT NULL::uuid, _old_shift_hours integer DEFAULT 0, _old_is_reliever boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_other_home boolean; v_month date; v_line uuid; v_prev text; v_sheet attendance_sheets%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.current_user_can_manage_attendance_unit(_unit_id),false) THEN
    RAISE EXCEPTION 'Not authorized to edit this attendance';
  END IF;
  IF _candidate_id IS NULL OR _unit_id IS NULL OR _period_start IS NULL OR _period_end IS NULL
     OR _period_start > _period_end OR _period_end - _period_start > 62
     OR _is_reliever IS NULL OR coalesce(_shift_hours,0) NOT BETWEEN 0 AND 24 THEN
    RAISE EXCEPTION 'Invalid employee, attendance period or duty length';
  END IF;
  PERFORM 1 FROM candidates WHERE id = _candidate_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Employee not found'; END IF;
  SELECT * INTO v_sheet FROM attendance_sheets WHERE unit_id = _unit_id
    AND period_start = _period_start AND period_end = _period_end FOR UPDATE;
  IF NOT coalesce((
    (coalesce(v_sheet.status,'draft') IN ('draft','rejected') OR v_sheet.amendment_status='open')
      AND coalesce(public.current_user_action_allowed('attendance','mark','edit'),false)
    OR (v_sheet.status='submitted' OR v_sheet.amendment_status='submitted')
      AND coalesce(public.current_user_action_allowed('attendance','approve','approve'),false)
  ),false) THEN RAISE EXCEPTION 'Attendance is closed or editing is not permitted'; END IF;
  v_month := date_trunc('month',_period_end)::date;
  IF EXISTS (SELECT 1 FROM payroll_runs WHERE unit_id=_unit_id AND payroll_status='processed'
    AND period_start<=_period_end AND period_end>=_period_start) THEN
    RAISE EXCEPTION 'Payroll for this period is already processed';
  END IF;
  -- A role change can reclassify other sites, so lock all processed periods for this person.
  IF EXISTS (SELECT 1 FROM attendance_entries ae JOIN payroll_runs pr ON pr.unit_id=ae.unit_id
    AND ae.entry_date BETWEEN pr.period_start AND pr.period_end
    WHERE ae.candidate_id=_candidate_id AND pr.payroll_status='processed'
      AND date_trunc('month',pr.period_end)::date=v_month) THEN
    RAISE EXCEPTION 'Payroll for this month is already processed';
  END IF;
  v_prev := coalesce(current_setting('app.skip_attendance_rules',true),'');
  PERFORM set_config('app.skip_attendance_rules','on',true);
  -- Not "always OT" = automatic: the client with the most duties is the regular one, decided by the rules below.
  -- Editing the line without it takes an earlier "always OT" choice back; adding someone again leaves it alone.
  IF _is_reliever THEN
    INSERT INTO attendance_role_choices(candidate_id,month,unit_id,is_reliever,chosen_by)
      VALUES(_candidate_id,v_month,_unit_id,true,auth.uid())
      ON CONFLICT(candidate_id,month,unit_id) DO UPDATE SET is_reliever=true,chosen_by=excluded.chosen_by,created_at=now();
  ELSIF _edit THEN
    DELETE FROM attendance_role_choices WHERE candidate_id=_candidate_id AND month=v_month AND unit_id=_unit_id;
  END IF;
  -- Adding someone never moves his main client: only his duties do.
  v_other_home := EXISTS (SELECT 1 FROM candidate_units cu JOIN units u ON u.id=cu.unit_id
      WHERE cu.candidate_id=_candidate_id AND cu.is_primary AND cu.unit_id<>_unit_id AND u.status='active')
    OR EXISTS (SELECT 1 FROM candidates c JOIN units u ON u.id=c.unit_id
      WHERE c.id=_candidate_id AND c.unit_id<>_unit_id AND u.status='active');
  IF _edit AND _old_line_id IS NOT NULL THEN
    SELECT id INTO v_line FROM candidate_units WHERE id=_old_line_id AND candidate_id=_candidate_id AND unit_id=_unit_id FOR UPDATE;
    IF v_line IS NULL THEN RAISE EXCEPTION 'The posting changed; reopen the attendance sheet'; END IF;
  ELSE
    SELECT id INTO v_line FROM candidate_units WHERE candidate_id=_candidate_id AND unit_id=_unit_id
      AND designation_id IS NOT DISTINCT FROM _designation_id AND coalesce(shift_hours,0)=coalesce(_shift_hours,0)
      AND (is_reliever OR NOT _is_reliever) ORDER BY is_primary DESC, is_reliever LIMIT 1;
  END IF;
  IF v_line IS NULL THEN
    INSERT INTO candidate_units(candidate_id,unit_id,designation_id,shift_hours,is_reliever,is_primary)
      VALUES(_candidate_id,_unit_id,_designation_id,nullif(_shift_hours,0),_is_reliever OR v_other_home,NOT _is_reliever AND NOT v_other_home);
  ELSE
    UPDATE candidate_units SET designation_id=_designation_id,shift_hours=nullif(_shift_hours,0),is_reliever=CASE WHEN _is_reliever THEN true WHEN v_other_home THEN is_reliever ELSE false END,
      is_primary=CASE WHEN _is_reliever THEN false WHEN v_other_home THEN is_primary ELSE true END WHERE id=v_line;
  END IF;
  IF _edit THEN
    UPDATE attendance_entries SET designation_id=_designation_id,shift_hours=coalesce(_shift_hours,0),is_reliever=_is_reliever
      WHERE candidate_id=_candidate_id AND unit_id=_unit_id AND designation_id IS NOT DISTINCT FROM _old_designation_id
        AND shift_hours=coalesce(_old_shift_hours,0) AND is_reliever=_old_is_reliever
        AND entry_date BETWEEN _period_start AND _period_end;
  END IF;
  PERFORM set_config('app.skip_attendance_rules',v_prev,true);
  PERFORM apply_guard_attendance_rules(_candidate_id,_period_start,_period_end);
END $function$;
