-- Control room dashboard, seen live at 5 in the morning (1-Jan-2027).
CREATE FUNCTION pg_temp.patch(_fn text, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = _fn;
  IF (length(d) - length(replace(d, _old, ''))) / length(_old) <> 1 THEN RAISE EXCEPTION 'patch %: text found % times', _fn, (length(d) - length(replace(d, _old, ''))) / length(_old); END IF;
  EXECUTE replace(d, _old, _new);
END $p$;

-- 1. Field officers and drivers who have not started are "not started yet" until 10 in the morning, absent only after that.
SELECT pg_temp.patch('_control_room_today', $o$WHEN e.away OR m.candidate_id IS NOT NULL OR s.kind IN ('field_officer', 'driver') THEN 'absent'$o$,
  $n$WHEN e.away OR m.candidate_id IS NOT NULL OR (s.kind IN ('field_officer', 'driver') AND (now() AT TIME ZONE 'Asia/Kolkata')::time >= time '10:00') THEN 'absent'$n$);
-- 2. Drivers: the control room and transport switch, and admins (owner 31-Dec).
SELECT pg_temp.patch('_control_room_scope', $o$coalesce((select current_user_explicit_permission('field_sense','show_drivers','view')), false) drivers$o$,
  $n$(select is_admin_user()) OR coalesce((select current_user_explicit_permission('field_sense','show_drivers','view')), false) drivers$n$);
