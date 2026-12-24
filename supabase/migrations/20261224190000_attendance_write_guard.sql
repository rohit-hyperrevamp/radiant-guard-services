-- 1) Only back-office staff (incl. field officers with sites) write attendance directly. Guards and
--    drivers mark theirs by logging in / out: that runs in the database and is not affected.
CREATE POLICY staff_attendance_insert_gate ON public.attendance_entries AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK ((SELECT public.current_user_is_backoffice()));
CREATE POLICY staff_attendance_update_gate ON public.attendance_entries AS RESTRICTIVE FOR UPDATE TO authenticated
USING ((SELECT public.current_user_is_backoffice()));
CREATE POLICY staff_attendance_delete_gate ON public.attendance_entries AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.current_user_is_backoffice()));

-- 2) A finalised invoice freezes the days themselves too, not only the sheet status. Applies to a
--    person's own direct save (depth 1); the database's own rules keep running.
CREATE OR REPLACE FUNCTION public.attendance_entries_invoice_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE u uuid; d date; inv text;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP <> 'INSERT' THEN u := OLD.unit_id; d := OLD.entry_date; inv := public.period_invoice_lock(u, d, d); END IF;
  IF inv IS NULL AND TG_OP <> 'DELETE' THEN inv := public.period_invoice_lock(NEW.unit_id, NEW.entry_date, NEW.entry_date); END IF;
  IF inv IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice % is final for this period. Ask the Super Admin to reopen the invoice before changing attendance.', inv
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER a2_attendance_entries_invoice_lock BEFORE INSERT OR DELETE OR UPDATE OF code, ot_hours, entry_date, unit_id, candidate_id, designation_id
ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION public.attendance_entries_invoice_lock();

CREATE OR REPLACE FUNCTION public.attendance_sheet_delete_invoice_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE inv text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN OLD; END IF;
  inv := public.period_invoice_lock(OLD.unit_id, OLD.period_start, OLD.period_end);
  IF inv IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice % is final for this period, so its attendance sheet cannot be deleted.', inv USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER a2_attendance_sheet_delete_invoice_lock BEFORE DELETE ON public.attendance_sheets
FOR EACH ROW EXECUTE FUNCTION public.attendance_sheet_delete_invoice_lock();
REVOKE ALL ON FUNCTION public.attendance_entries_invoice_lock(), public.attendance_sheet_delete_invoice_lock() FROM PUBLIC, anon, authenticated;
