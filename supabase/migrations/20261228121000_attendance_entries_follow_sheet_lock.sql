-- A submitted or approved attendance sheet is locked on screen, but the marks behind it could still be changed by a
-- direct save (a page left open from before the approval, or marks saved late after being offline): a field officer's
-- change went into an approved sheet, and so into payroll and the invoice, with no correction and no approval.
-- The database now follows the same rule as the sheet (attendanceSheetEditable) and save_attendance_role_line:
--   approved  -> only while a correction / amendment is open;   submitted -> only people who may approve.
-- Not touched: guards' own start / end of duty (written by trigger), the automatic day rules, corrections, imports by the server.
CREATE OR REPLACE FUNCTION public.attendance_entries_sheet_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _unit uuid; _day date; s record;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1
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
    IF (s.status = 'submitted' OR s.amendment = 'submitted')
       AND coalesce(public.current_user_action_allowed('attendance', 'approve', 'approve'), false) THEN CONTINUE; END IF;
    RAISE EXCEPTION 'This attendance is % and locked. Ask to reopen it before changing the marks.', s.status
      USING ERRCODE = 'check_violation';
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END $function$;
REVOKE ALL ON FUNCTION public.attendance_entries_sheet_lock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a3_attendance_entries_sheet_lock ON public.attendance_entries;
CREATE TRIGGER a3_attendance_entries_sheet_lock
  BEFORE INSERT OR DELETE OR UPDATE OF code, ot_hours, entry_date, unit_id, candidate_id, designation_id, shift_hours, is_reliever
  ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION public.attendance_entries_sheet_lock();
