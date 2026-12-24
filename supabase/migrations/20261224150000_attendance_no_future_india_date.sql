-- "No future attendance" compares with the India date. CURRENT_DATE is the UTC date, so between 00:00 and 05:30 IST
-- today's date counted as future: a guard logging in (or an officer marking today) in those hours was refused.
CREATE OR REPLACE FUNCTION public.attendance_entries_no_future()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.entry_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Attendance cannot be marked for future date %', NEW.entry_date
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
