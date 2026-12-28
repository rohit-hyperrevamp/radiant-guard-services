-- One person, one place at a time (owner 28-Dec): in a day a person can do the regular duty at one site and OT at one
-- more site - never a third place. (Present at two sites on one day already becomes OT at the second one.)
-- Checked only when a person saves a mark; automatic rules, punches and marks saved earlier are left alone.
CREATE OR REPLACE FUNCTION public.attendance_one_place_at_a_time()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _works boolean; _sites text; _n int; _who text;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1
     OR coalesce(current_setting('app.attendance_rules_running', true), '') = 'on' THEN RETURN NEW; END IF;
  _works := coalesce(NEW.ot_hours, 0) > 0
    OR EXISTS (SELECT 1 FROM public.attendance_codes ac WHERE ac.code = NEW.code AND ac.counts_as_present);
  IF NOT _works THEN RETURN NEW; END IF;
  -- A correction leadership approved is written as approved.
  IF coalesce(current_setting('app.attendance_correction', true), '') <> ''
     AND public._attendance_correction_applying(NEW.unit_id, NEW.entry_date) THEN RETURN NEW; END IF;
  -- The person already works at this site that day: nothing new.
  IF EXISTS (SELECT 1 FROM public.attendance_entries e LEFT JOIN public.attendance_codes ac ON ac.code = e.code
              WHERE e.candidate_id = NEW.candidate_id AND e.entry_date = NEW.entry_date AND e.unit_id = NEW.unit_id
                AND (coalesce(e.ot_hours, 0) > 0 OR coalesce(ac.counts_as_present, false))) THEN RETURN NEW; END IF;
  SELECT count(*), string_agg(q.nm, ' and ') INTO _n, _sites FROM (
    SELECT DISTINCT u.code || ' ' || u.name AS nm FROM public.attendance_entries e
      JOIN public.units u ON u.id = e.unit_id LEFT JOIN public.attendance_codes ac ON ac.code = e.code
     WHERE e.candidate_id = NEW.candidate_id AND e.entry_date = NEW.entry_date AND e.unit_id <> NEW.unit_id
       AND (coalesce(e.ot_hours, 0) > 0 OR coalesce(ac.counts_as_present, false))) q;
  IF _n >= 2 THEN
    SELECT full_name || ' (' || coalesce(employee_code, '') || ')' INTO _who FROM public.candidates WHERE id = NEW.candidate_id;
    RAISE EXCEPTION '% already worked at % on %. One person can do a regular duty at one site and OT at one more site in a day, not a third.',
      _who, _sites, to_char(NEW.entry_date, 'DD Mon YYYY') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.attendance_one_place_at_a_time() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a4_attendance_one_place ON public.attendance_entries;
CREATE TRIGGER a4_attendance_one_place BEFORE INSERT OR UPDATE OF code, ot_hours, entry_date, unit_id, candidate_id
  ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION public.attendance_one_place_at_a_time();

-- An assigned duty clashes only when the hours really overlap, so evening OT at another site can be assigned after the
-- regular duty (night duties run into the next day). No start time or length on either one = the whole day is taken.
CREATE OR REPLACE FUNCTION public.duty_times_clash(_a_from date, _a_to date, _a_start time, _a_hours int, _b_from date, _b_to date, _b_start time, _b_hours int)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _a_start IS NULL OR _b_start IS NULL OR _a_hours IS NULL OR _b_hours IS NULL
    THEN _a_from <= _b_to AND _b_from <= _a_to
    ELSE EXISTS (SELECT 1 FROM generate_series(_a_from, _a_to, interval '1 day') a, generate_series(-1, 1) k
      WHERE (a::date + k) BETWEEN _b_from AND _b_to
        AND a::date + _a_start < (a::date + k) + _b_start + make_interval(hours => _b_hours)
        AND (a::date + k) + _b_start < a::date + _a_start + make_interval(hours => _a_hours)) END;
$function$;
CREATE OR REPLACE FUNCTION public.duty_assign(_candidate uuid, _unit uuid, _date date, _shift text, _start time without time zone, _designation uuid, _note text DEFAULT NULL::text, _replaces uuid DEFAULT NULL::uuid, _end date DEFAULT NULL::date, _duty_hours integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); _hours int; _row public.duty_assignments; _by text;
        _to date := coalesce(_end, _date); _self boolean := (_candidate = me);
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RAISE EXCEPTION 'You can send duties only to your own sites'; END IF;
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Pick today or a later date'; END IF;
  IF _to < _date THEN RAISE EXCEPTION 'The last day cannot be before the first day'; END IF;
  IF _to > _date + 62 THEN RAISE EXCEPTION 'A duty can run for at most two months'; END IF;
  IF _designation IS NULL THEN RAISE EXCEPTION 'Choose the role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.status = 'active' AND coalesce(c.is_enabled, true)) THEN
    RAISE EXCEPTION 'This employee is not active';
  END IF;
  -- The same role can be on the contract with two duty lengths: the chosen one, else (older app) the first.
  SELECT r.shift_hours INTO _hours FROM public.duty_assign_site_roles(_unit) r
   WHERE r.designation_id = _designation AND (_duty_hours IS NULL OR r.shift_hours = _duty_hours) LIMIT 1;
  IF _hours IS NULL THEN RAISE EXCEPTION 'This role is not on the site''s contract'; END IF;
  IF EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = _candidate
              AND d.status IN ('pending','accepted') AND d.id IS DISTINCT FROM _replaces
              AND d.duty_date <= _to + 1 AND d.end_date >= _date - 1
              AND public.duty_times_clash(_date, _to, _start, _hours, d.duty_date, d.end_date, d.start_time, d.duty_hours)) THEN
    RAISE EXCEPTION 'This person already has a duty at that time. One person can be at one place at a time - choose a start time after that duty ends.';
  END IF;
  IF _replaces IS NOT NULL THEN
    UPDATE public.duty_assignments SET followed_up_at = coalesce(followed_up_at, now()),
      status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
     WHERE id = _replaces AND (assigned_by = me OR public.is_admin_user());
  END IF;
  INSERT INTO public.duty_assignments (candidate_id, unit_id, duty_date, end_date, shift, start_time, duty_hours, designation_id, note, assigned_by, replaces_id)
  VALUES (_candidate, _unit, _date, _to, _shift, _start, _hours, _designation, nullif(trim(_note),''), me, _replaces)
  RETURNING * INTO _row;
  IF _self THEN
    PERFORM public._duty_accept_posting(_row);
    UPDATE public.duty_assignments SET status = 'accepted', responded_at = now() WHERE id = _row.id;
  ELSE
    SELECT full_name INTO _by FROM public.candidates WHERE id = me;
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_candidate), 'duty_assigned',
      'New duty from ' || coalesce(_by, 'your field officer'), public._duty_text(_row),
      '/admin/employee-dashboard', 'duty_assignment', _row.id::text);
  END IF;
  RETURN _row.id;
END $function$;
