-- Owner 16-Dec: a self log in puts P on the sheet straight away.
--  * Log in            -> P for the day (only if the day has no entry yet: never overwrites a field officer's mark).
--  * Log out           -> hours decide, as before: full shift = P (+ OT in half-day steps), half or more = HD, less = A.
--  * No log out at all -> the P from log in stays: a full regular duty, never OT.
-- The trigger acts only when log in / log out themselves change, so selfie, presence-check or note
-- updates on the punch never rewrite the day.
CREATE OR REPLACE FUNCTION public.sync_self_punch_to_attendance_entry()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _designation_id uuid;
  _hours numeric := 0;
  _shift numeric := 8;
  _code text;
  _ot_days numeric := 0;
BEGIN
  IF NEW.unit_id IS NULL OR NEW.candidate_id IS NULL OR NEW.check_in_at IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.designation_id INTO _designation_id FROM public.candidates c WHERE c.id = NEW.candidate_id;

  IF NEW.check_out_at IS NULL THEN
    -- Log in: P now (regular duty, no OT). Only on the log in itself.
    IF TG_OP = 'UPDATE' AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at
       AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id AND OLD.check_out_at IS NULL THEN
      RETURN NEW;
    END IF;
    INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, entry_date, code, ot_hours)
    VALUES (NEW.unit_id, NEW.candidate_id, _designation_id, NEW.punch_date, 'P', 0)
    ON CONFLICT ON CONSTRAINT attendance_entries_unit_cand_desig_date_unique DO NOTHING;
    RETURN NEW;
  END IF;

  -- Log out: only when log in / log out times change.
  IF TG_OP = 'UPDATE' AND OLD.check_out_at IS NOT DISTINCT FROM NEW.check_out_at
     AND OLD.check_in_at IS NOT DISTINCT FROM NEW.check_in_at AND OLD.unit_id IS NOT DISTINCT FROM NEW.unit_id THEN
    RETURN NEW;
  END IF;
  _hours := GREATEST(0, EXTRACT(EPOCH FROM (NEW.check_out_at - NEW.check_in_at))::numeric / 3600);
  _shift := coalesce(public.self_punch_shift_hours(NEW.candidate_id, NEW.unit_id), 8);
  IF _hours >= _shift THEN
    _code := 'P';
    -- attendance_entries.ot_hours stores OT DAYS (half-day steps): hours beyond the shift / shift.
    _ot_days := ROUND(((GREATEST(0, _hours - _shift) / _shift) * 2)) / 2;
  ELSIF _hours >= _shift / 2 THEN
    _code := 'HD';
  ELSE
    _code := 'A';
  END IF;

  INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, entry_date, code, ot_hours)
  VALUES (NEW.unit_id, NEW.candidate_id, _designation_id, NEW.punch_date, _code, _ot_days)
  ON CONFLICT ON CONSTRAINT attendance_entries_unit_cand_desig_date_unique
  DO UPDATE SET code = EXCLUDED.code, ot_hours = EXCLUDED.ot_hours, updated_at = now();
  RETURN NEW;
END;
$function$;
