-- Root cause (CLI3519, 30-Nov-2026): marks made on an employee's REGULAR muster row
-- were saved on a separate reliever (R) row.
--
-- enforce_reliever_extra_duty_only() rewrote every inserted non-reliever row to
-- is_reliever = true whenever the person's only posting at that unit was a
-- reliever posting. "Set regular" at a non-home unit records the explicit regular
-- choice, but the monthly rule then demotes that unit's posting back to reliever
-- (home stays primary). From then on every sheet edit, sent as an upsert on the
-- regular line, was flipped BEFORE the conflict check, missed the existing regular
-- row and inserted a duplicate on the reliever line.
--
-- The flip is only a default for people with no regular attendance at the unit.
-- It must not override an explicit regular choice for the month, nor a person who
-- already has regular attendance at the unit that month: the sheet sends the line
-- the user clicked, and apply_guard_attendance_rules remains the classifier.
CREATE OR REPLACE FUNCTION public.enforce_reliever_extra_duty_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Attendance can be entered for anyone at any unit. The statement-level rules
  -- (apply_guard_attendance_rules) decide the regular unit (most days) and turn
  -- every other unit's Present days into Extra Duty, so nothing is refused here.
  IF coalesce(current_setting('app.attendance_rules_running', true), '') = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NOT NEW.is_reliever AND NOT NEW.ed_from_cap THEN
    IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = NEW.candidate_id AND c.unit_id = NEW.unit_id)
       AND NOT EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = NEW.candidate_id AND cu.unit_id = NEW.unit_id AND NOT cu.is_reliever)
       AND EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = NEW.candidate_id AND cu.unit_id = NEW.unit_id AND cu.is_reliever)
       -- Explicit "Set regular" for this unit and month wins.
       AND NOT EXISTS (
         SELECT 1 FROM public.attendance_role_choices ch
         WHERE ch.candidate_id = NEW.candidate_id AND ch.unit_id = NEW.unit_id
           -- Windows like 21-20 store the choice under the month the window ends in.
           AND ch.month IN (date_trunc('month', NEW.entry_date)::date,
                            (date_trunc('month', NEW.entry_date) + interval '1 month')::date)
           AND NOT ch.is_reliever)
       -- A person already on a regular line here this month keeps editing that line.
       AND NOT EXISTS (
         SELECT 1 FROM public.attendance_entries e
         WHERE e.candidate_id = NEW.candidate_id AND e.unit_id = NEW.unit_id AND NOT e.is_reliever
           AND e.entry_date BETWEEN NEW.entry_date - 31 AND NEW.entry_date + 31)
    THEN
      NEW.is_reliever := true;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
