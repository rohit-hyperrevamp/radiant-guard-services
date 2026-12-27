-- A guard's own start / end of duty must land on the muster line of the work they were sent for.
--   1. Sent to another site on another role ("Assign duty": Head Guard, 12 hours): the mark went on the guard's
--      home role with 8 hours, so the wrong role was paid / billed and a normal 12-hour duty showed extra duty.
--   2. A site whose contract has the same role with two duty lengths: the officer's mark sits on the 12-hour line
--      and the guard's own start wrote a second line for the same day, so one duty counted twice.
--   3. The same guard sent to the same site and role a second time got a second posting line there (the posting
--      trigger turns the new line regular, so the "already there" check missed it) and showed twice on the muster.
-- Rules that stay as they were: starting duty never overwrites an existing mark; ending duty re-decides it by hours.

-- Role and duty length of this person at this site on this day: the duty they accepted, else their posting there.
CREATE OR REPLACE FUNCTION public._self_punch_line(_candidate uuid, _unit uuid, _date date)
 RETURNS TABLE(designation_id uuid, shift_hours integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT x.designation_id, x.shift_hours FROM (
    SELECT 1 AS o, d.designation_id, d.duty_hours AS shift_hours, d.responded_at AS t
      FROM public.duty_assignments d
     WHERE d.candidate_id = _candidate AND d.unit_id = _unit AND d.status IN ('accepted', 'completed')
       AND d.designation_id IS NOT NULL AND _date BETWEEN d.duty_date AND d.end_date
    UNION ALL
    SELECT 2, coalesce(l.designation_id, c.designation_id), l.shift_hours::int, NULL::timestamptz
      FROM public.candidates c
      LEFT JOIN LATERAL (
        SELECT cu.designation_id, cu.shift_hours FROM public.candidate_units cu
         WHERE cu.candidate_id = c.id AND cu.unit_id = _unit
         ORDER BY (cu.designation_id IS NOT DISTINCT FROM c.designation_id OR cu.designation_id IS NULL) DESC,
                  cu.is_primary DESC NULLS LAST, cu.is_reliever ASC NULLS FIRST, cu.sort_order NULLS LAST
         LIMIT 1) l ON true
     WHERE c.id = _candidate
  ) x ORDER BY x.o, x.t DESC NULLS LAST LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public._self_punch_line(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.self_punch_shift_hours(_candidate uuid, _unit uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.self_attendance_is_office_role(c.role_key) THEN 8 ELSE coalesce(
    (SELECT cu.shift_hours::int FROM public.candidate_units cu
      WHERE cu.candidate_id = c.id AND cu.unit_id = coalesce(_unit, c.unit_id) AND cu.shift_hours BETWEEN 1 AND 24
      ORDER BY cu.is_primary DESC NULLS LAST, cu.is_reliever ASC NULLS FIRST, cu.sort_order NULLS LAST LIMIT 1),
    -- Sent there by "Assign duty": the hours of that duty.
    (SELECT d.duty_hours FROM public.duty_assignments d
      WHERE d.candidate_id = c.id AND d.unit_id = coalesce(_unit, c.unit_id) AND d.status IN ('accepted', 'completed')
        AND d.duty_hours BETWEEN 1 AND 24
      ORDER BY abs(d.duty_date - (now() AT TIME ZONE 'Asia/Kolkata')::date), d.duty_date DESC LIMIT 1),
    (SELECT cr.shift_hours FROM public.client_contracts cc
       JOIN public.contract_resources cr ON cr.contract_id = cc.id
      WHERE cc.unit_id = coalesce(_unit, c.unit_id) AND cc.status = 'active'
        AND cr.designation_id = c.designation_id AND cr.shift_hours BETWEEN 1 AND 24
      ORDER BY cr.shift_hours LIMIT 1),
    8) END
  FROM public.candidates c WHERE c.id = _candidate;
$function$;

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

CREATE OR REPLACE FUNCTION public._duty_accept_posting(d public.duty_assignments)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = d.candidate_id AND c.unit_id = d.unit_id AND c.designation_id IS NOT DISTINCT FROM d.designation_id)
     OR EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = d.candidate_id AND cu.unit_id = d.unit_id
                 AND cu.designation_id IS NOT DISTINCT FROM d.designation_id) THEN RETURN; END IF;
  INSERT INTO public.candidate_units (candidate_id, unit_id, designation_id, is_reliever, is_primary)
  VALUES (d.candidate_id, d.unit_id, d.designation_id, true, false)
  ON CONFLICT ON CONSTRAINT candidate_units_line_key DO NOTHING;
END $function$;
