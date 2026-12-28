-- Two writers still reached an approved attendance sheet: a guard's own start / end of duty (the lock lets
-- triggers pass) and the nightly check-in imports (server key, no signed-in person). Safe to run twice.
CREATE OR REPLACE FUNCTION public.sync_self_punch_to_attendance_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _designation_id uuid;
  _line_shift int;
  _duty int;
  _entry uuid;
  _hours numeric := 0;
  _shift numeric := 8;
  _code text;
  _ot_days numeric := 0;
BEGIN
  IF NEW.unit_id IS NULL OR NEW.candidate_id IS NULL OR NEW.check_in_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.check_out_at IS NULL THEN
    -- Log in: P now (regular duty, no OT). Only on the log in itself.
    IF TG_OP = 'UPDATE' AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at
       AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id AND OLD.check_out_at IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.check_out_at IS NOT DISTINCT FROM NEW.check_out_at
     AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id THEN
    -- Log out: only when log in / log out times change.
    RETURN NEW;
  END IF;

  -- An approved sheet is closed: the duty is kept as a punch, the approved marks stay as they are.
  IF EXISTS (SELECT 1 FROM public.attendance_sheets s
              WHERE s.unit_id = NEW.unit_id AND NEW.punch_date BETWEEN s.period_start AND s.period_end
                AND s.status = 'approved' AND coalesce(s.amendment_status, 'none') <> 'open') THEN
    RETURN NEW;
  END IF;

  SELECT l.designation_id, l.shift_hours INTO _designation_id, _line_shift
    FROM public._self_punch_line(NEW.candidate_id, NEW.unit_id, NEW.punch_date) l;

  -- The line this day already has at this site (the officer's mark, or this punch's own P) is the one to use.
  SELECT e.id INTO _entry FROM public.attendance_entries e
   WHERE e.unit_id = NEW.unit_id AND e.candidate_id = NEW.candidate_id AND e.entry_date = NEW.punch_date
   ORDER BY (e.designation_id IS NOT DISTINCT FROM _designation_id) DESC, e.is_reliever,
            (e.shift_hours = coalesce(_line_shift, 0)) DESC, e.created_at, e.id
   LIMIT 1;

  IF NEW.check_out_at IS NULL THEN
    IF _entry IS NOT NULL THEN RETURN NEW; END IF;
    _code := 'P';
  ELSE
    SELECT d.duty_hours INTO _duty FROM public.duty_assignments d
     WHERE d.candidate_id = NEW.candidate_id AND d.unit_id = NEW.unit_id AND d.status IN ('accepted', 'completed')
       AND NEW.punch_date BETWEEN d.duty_date AND d.end_date AND d.duty_hours BETWEEN 1 AND 24
     ORDER BY d.responded_at DESC NULLS LAST LIMIT 1;
    _hours := GREATEST(0, EXTRACT(EPOCH FROM (NEW.check_out_at - NEW.check_in_at))::numeric / 3600);
    _shift := coalesce(_duty, public.self_punch_shift_hours(NEW.candidate_id, NEW.unit_id), 8);
    IF _hours >= _shift THEN
      _code := 'P';
      -- attendance_entries.ot_hours stores OT DAYS (half-day steps): hours beyond the shift / shift.
      _ot_days := ROUND(((GREATEST(0, _hours - _shift) / _shift) * 2)) / 2;
    ELSIF _hours >= _shift / 2 THEN
      _code := 'HD';
    ELSE
      _code := 'A';
    END IF;
    IF _entry IS NOT NULL THEN
      UPDATE public.attendance_entries SET code = _code, ot_hours = _ot_days, updated_at = now() WHERE id = _entry;
      RETURN NEW;
    END IF;
  END IF;

  -- The duty length is written only where the contract has this role with more than one length (0 = the only one).
  IF _line_shift IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.client_contracts cc JOIN public.contract_resources r ON r.contract_id = cc.id
        WHERE cc.unit_id = NEW.unit_id AND cc.status = 'active' AND r.designation_id = _designation_id
       HAVING count(DISTINCT r.shift_hours) > 1 AND bool_or(r.shift_hours = _line_shift)) THEN
    _line_shift := NULL;
  END IF;

  INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, shift_hours, entry_date, code, ot_hours)
  VALUES (NEW.unit_id, NEW.candidate_id, _designation_id, coalesce(_line_shift, 0), NEW.punch_date, _code, _ot_days)
  ON CONFLICT ON CONSTRAINT attendance_entries_unit_cand_desig_date_unique
  DO UPDATE SET code = EXCLUDED.code, ot_hours = EXCLUDED.ot_hours, updated_at = now()
    WHERE NEW.check_out_at IS NOT NULL;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.attendance_entries_sheet_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _unit uuid; _day date; s record;
  -- The nightly imports write with the server key: they may still fill a sheet that waits for approval, never an approved one.
  _server boolean := coalesce(auth.role(), '') = 'service_role';
BEGIN
  IF (auth.uid() IS NULL AND NOT _server) OR pg_trigger_depth() > 1
     OR coalesce(current_setting('app.attendance_rules_running', true), '') = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  FOR i IN 1..2 LOOP
    IF i = 1 THEN
      CONTINUE WHEN TG_OP = 'INSERT';
      _unit := OLD.unit_id; _day := OLD.entry_date;
    ELSE
      CONTINUE WHEN TG_OP = 'DELETE'
        OR (TG_OP = 'UPDATE' AND NEW.unit_id IS NOT DISTINCT FROM OLD.unit_id AND NEW.entry_date IS NOT DISTINCT FROM OLD.entry_date);
      _unit := NEW.unit_id; _day := NEW.entry_date;
    END IF;
    SELECT a.status, coalesce(a.amendment_status, 'none') AS amendment INTO s
      FROM public.attendance_sheets a
     WHERE a.unit_id = _unit AND _day BETWEEN a.period_start AND a.period_end
       AND a.status IN ('submitted', 'approved')
     ORDER BY a.period_end DESC LIMIT 1;
    CONTINUE WHEN NOT FOUND OR s.amendment = 'open';
    IF coalesce(current_setting('app.attendance_correction', true), '') <> ''
       AND public._attendance_correction_applying(_unit, _day) THEN CONTINUE; END IF;
    IF _server AND s.status = 'submitted' THEN CONTINUE; END IF;
    IF (s.status = 'submitted' OR s.amendment = 'submitted')
       AND coalesce(public.current_user_action_allowed('attendance', 'approve', 'approve'), false) THEN CONTINUE; END IF;
    RAISE EXCEPTION 'This attendance is % and locked. Ask to reopen it before changing the marks.', s.status
      USING ERRCODE = 'check_violation';
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END $function$;
