-- "Assign duty" where a role has two duty lengths (8 h and 12 h): the length the officer picked is the one
-- the duty gets — it used to take the first one. Safe to run twice; older app versions keep working.
DROP FUNCTION IF EXISTS public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date);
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
              AND d.duty_date <= _to AND d.end_date >= _date) THEN
    RAISE EXCEPTION 'This person already has a duty on those dates';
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

REVOKE ALL ON FUNCTION public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duty_assign(uuid, uuid, date, text, time without time zone, uuid, text, uuid, date, integer) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
