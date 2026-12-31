-- Second review, 1-Jan-2027: duty after midnight, part OT duties, expired contracts, who may ask for a rehire.
CREATE FUNCTION pg_temp.patch(_fn text, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = _fn;
  IF (length(d) - length(replace(d, _old, ''))) / length(_old) <> 1 THEN RAISE EXCEPTION 'patch %: text found % times', _fn, (length(d) - length(replace(d, _old, ''))) / length(_old); END IF;
  EXECUTE replace(d, _old, _new);
END $p$;

-- 1. A guard who starts a night duty late, after midnight, is on the duty of the evening before: the day is marked there
--    and tonight's duty can still be started. Only when that duty is still running and the evening before has no punch.
CREATE OR REPLACE FUNCTION public._punch_day_now(_candidate uuid, _at timestamptz DEFAULT now()) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t timestamp := _at AT TIME ZONE 'Asia/Kolkata'; y date := (_at AT TIME ZONE 'Asia/Kolkata')::date - 1; s time; u uuid; h numeric; j jsonb;
BEGIN
  -- A second tap or a retry after such a late start stays on the same duty.
  IF EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = y AND p.check_out_at IS NULL
              AND (p.check_in_at AT TIME ZONE 'Asia/Kolkata')::date = y + 1) THEN RETURN y; END IF;
  IF t::time >= time '12:00' OR NOT public._is_guard_person(_candidate)
     OR EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date IN (y, y + 1) AND p.check_in_at IS NOT NULL) THEN RETURN y + 1; END IF;
  j := public._shift_start_for(_candidate, y);
  s := nullif(j ->> 'start', '')::time; u := nullif(j ->> 'unit_id', '')::uuid;
  IF s IS NULL OR s < time '15:00' OR coalesce((j ->> 'cant_come')::boolean, false) THEN RETURN y + 1; END IF;
  SELECT d.duty_hours INTO h FROM public.duty_assignments d WHERE d.candidate_id = _candidate AND NOT d.is_ot AND d.status IN ('accepted','pending')
     AND y BETWEEN d.duty_date AND d.end_date ORDER BY d.start_time LIMIT 1;
  h := coalesce(h, public.self_punch_shift_hours(_candidate, u), 8);
  RETURN CASE WHEN t < y + s + h * interval '1 hour' THEN y ELSE y + 1 END;
END $f$;
REVOKE ALL ON FUNCTION public._punch_day_now(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
SELECT pg_temp.patch('self_punch_proof_rules', $o$    NEW.punch_date := (now() AT TIME ZONE 'Asia/Kolkata')::date;$o$, $n$    NEW.punch_date := public._punch_day_now(NEW.candidate_id);$n$);

-- 2. Part OT duties count exactly (2 of 12 hours = 0.1667 duty), by the worked quarter hours, never more than assigned.
SELECT pg_temp.patch('ot_duty_to_attendance', $o$round(least(extract(epoch FROM (NEW.out_at - NEW.in_at))::numeric / 3600, d.ot_hours) / d.duty_hours * 2) / 2;$o$,
  $n$round(least(round(extract(epoch FROM (NEW.out_at - NEW.in_at))::numeric / 900) / 4, d.ot_hours) / d.duty_hours, 4);$n$);

-- 3. The month stays open for a client whose contract just ended but whose last days are not paid yet.
SELECT pg_temp.patch('compliance_month_units', $o$WHERE c.record_type = 'client' AND c.status = 'active' ORDER BY c.unit_id, c.start_date DESC),$o$,
  $n$WHERE c.record_type = 'client' AND c.status IN ('active', 'expired') ORDER BY c.unit_id, (c.status = 'active') DESC, c.start_date DESC),$n$);

-- 4. A correction's difference goes on the next invoice only when there is one: after the contract's end it waits as pending arrears.
SELECT pg_temp.patch('_attendance_correction_apply', $o$      PERFORM public.arrears_add_to_invoice(arr, np.period_start, np.period_end);$o$, $n$      IF EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = c.unit_id AND coalesce(x.record_type, 'client') = 'client' AND x.status IN ('active', 'expired')
                   AND x.start_date <= np.period_end AND coalesce(x.end_date, date '2999-12-31') >= np.period_start) THEN
        PERFORM public.arrears_add_to_invoice(arr, np.period_start, np.period_end);
      END IF;$n$);

-- 5. A rehire request is raised by the people who add employees (HR, recruitment, field officers), as on the screen.
ALTER POLICY rehire_insert ON public.rehire_requests WITH CHECK (requested_by = (SELECT auth.uid()) AND (SELECT public.is_current_employee_active())
  AND ((SELECT public.is_admin_user()) OR (SELECT coalesce(public.current_user_action_allowed('employees', 'create', 'edit'), false))
    OR (SELECT coalesce(public.current_user_action_allowed('employees', 'joiners', 'edit'), false))));
