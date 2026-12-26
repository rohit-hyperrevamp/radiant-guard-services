-- "My reliever has not come": a guard whose duty is over but who cannot leave the post tells the field officer with one
-- tap. The waiting time is only recorded: it changes no attendance, payroll or invoice.
CREATE TABLE IF NOT EXISTS public.reliever_waits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id),
  unit_id uuid REFERENCES public.units(id),
  punch_id uuid NOT NULL UNIQUE REFERENCES public.self_attendance_punches(id),
  duty_end timestamptz NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT now(),
  came_at timestamptz,
  closed_by uuid REFERENCES public.candidates(id)
);
CREATE INDEX IF NOT EXISTS reliever_waits_recent ON public.reliever_waits (asked_at DESC);
ALTER TABLE public.reliever_waits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reliever_waits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reliever_waits TO authenticated;
DROP POLICY IF EXISTS reliever_waits_read ON public.reliever_waits;
CREATE POLICY reliever_waits_read ON public.reliever_waits FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.is_admin_user()));
DROP TRIGGER IF EXISTS zz_audit ON public.reliever_waits;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.reliever_waits FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('attendance');

-- My open duty right now and what I already sent; null when I am not on duty (or do office work).
CREATE OR REPLACE FUNCTION public.my_reliever_wait() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); p record; w public.reliever_waits; _end timestamptz;
BEGIN
  IF me IS NULL OR public.self_attendance_is_office_role((SELECT role_key FROM public.candidates WHERE id = me)) THEN RETURN NULL; END IF;
  SELECT x.id, x.unit_id, x.check_in_at INTO p FROM public.self_attendance_punches x
   WHERE x.candidate_id = me AND x.check_in_at > now() - interval '36 hours' AND x.check_out_at IS NULL AND x.unit_id IS NOT NULL
   ORDER BY x.check_in_at DESC LIMIT 1;
  IF p.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO w FROM public.reliever_waits WHERE punch_id = p.id;
  _end := coalesce(w.duty_end, p.check_in_at + make_interval(hours => coalesce(public.self_punch_shift_hours(me, p.unit_id), 8)::int));
  RETURN jsonb_build_object('duty_end', _end, 'asked_at', w.asked_at, 'came_at', w.came_at,
    'told', CASE WHEN w.id IS NULL THEN NULL ELSE (SELECT coalesce(jsonb_agg(o.full_name ORDER BY o.full_name), '[]') FROM public._absence_officers(me, p.unit_id) a
      JOIN public.candidates o ON o.id = a.candidate_id WHERE public.get_user_id_by_candidate_id(o.id) IS NOT NULL) END);
END $$;

CREATE OR REPLACE FUNCTION public.reliever_not_come() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); s jsonb := public.my_reliever_wait(); p record; _id uuid; o uuid; _name text; _code text; _site text;
BEGIN
  IF s IS NULL THEN RAISE EXCEPTION 'Start your duty first'; END IF;
  IF (s->>'duty_end')::timestamptz > now() + interval '15 minutes' THEN RAISE EXCEPTION 'You can send this from 15 minutes before your duty ends'; END IF;
  SELECT x.id, x.unit_id INTO p FROM public.self_attendance_punches x
   WHERE x.candidate_id = me AND x.check_in_at > now() - interval '36 hours' AND x.check_out_at IS NULL AND x.unit_id IS NOT NULL
   ORDER BY x.check_in_at DESC LIMIT 1;
  INSERT INTO public.reliever_waits (candidate_id, unit_id, punch_id, duty_end) VALUES (me, p.unit_id, p.id, (s->>'duty_end')::timestamptz)
  ON CONFLICT (punch_id) DO NOTHING RETURNING id INTO _id;
  IF _id IS NOT NULL THEN -- a second tap never sends a second notice
    SELECT full_name, employee_code INTO _name, _code FROM public.candidates WHERE id = me;
    SELECT concat_ws(' ', code, name) INTO _site FROM public.units WHERE id = p.unit_id;
    FOR o IN SELECT candidate_id FROM public._absence_officers(me, p.unit_id) LOOP
      PERFORM public.transport_notify(public.get_user_id_by_candidate_id(o), 'reliever_wait', 'Reliever has not come · ' || coalesce(_site, 'site'),
        concat_ws(' · ', _name, _code) || ' is still at the post after duty. Send someone or call.',
        (SELECT CASE WHEN x.role_key = 'field_officer' THEN '/admin/field-dashboard?reliever=1' ELSE '/admin/dashboard?reliever=1' END FROM public.candidates x WHERE x.id = o),
        'reliever_wait', _id::text);
    END LOOP;
  END IF;
  RETURN public.my_reliever_wait();
END $$;

-- "My reliever has come": the guard, the officers of that site or an admin.
CREATE OR REPLACE FUNCTION public.reliever_came(_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); w public.reliever_waits;
BEGIN
  IF _id IS NULL THEN
    SELECT r.* INTO w FROM public.reliever_waits r JOIN public.self_attendance_punches p ON p.id = r.punch_id
     WHERE r.candidate_id = me AND r.came_at IS NULL AND p.check_out_at IS NULL ORDER BY r.asked_at DESC LIMIT 1 FOR UPDATE OF r;
  ELSE SELECT * INTO w FROM public.reliever_waits WHERE id = _id FOR UPDATE; END IF;
  IF w.id IS NULL OR me IS NULL OR NOT (w.candidate_id = me OR public.is_admin_user() OR me IN (SELECT a.candidate_id FROM public._absence_officers(w.candidate_id, w.unit_id) a)) THEN
    RAISE EXCEPTION 'Not one of your people'; END IF;
  UPDATE public.reliever_waits SET came_at = now(), closed_by = me WHERE id = w.id AND came_at IS NULL;
END $$;

-- Officers: who is waiting now, and who waited in the last 2 days. Ending the duty also ends the wait.
CREATE OR REPLACE FUNCTION public.reliever_waits_for_me()
RETURNS TABLE(id uuid, candidate_id uuid, person text, person_code text, mobile text, unit_id uuid, unit_code text, unit_name text, duty_end timestamptz, asked_at timestamptz, ended_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); admin_ boolean := public.is_admin_user();
BEGIN
  IF me IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT w.id, w.candidate_id, c.full_name::text, c.employee_code::text, c.mobile::text, w.unit_id, u.code::text, u.name::text, w.duty_end, w.asked_at, least(w.came_at, p.check_out_at)
    FROM public.reliever_waits w JOIN public.candidates c ON c.id = w.candidate_id JOIN public.self_attendance_punches p ON p.id = w.punch_id
    LEFT JOIN public.units u ON u.id = w.unit_id
   WHERE w.asked_at > now() - interval '48 hours'
     AND (admin_ OR me IN (SELECT a.candidate_id FROM public._absence_officers(w.candidate_id, w.unit_id) a))
   ORDER BY (coalesce(w.came_at, p.check_out_at) IS NULL) DESC, w.asked_at DESC LIMIT 50;
END $$;
REVOKE ALL ON FUNCTION public.my_reliever_wait(), public.reliever_not_come(), public.reliever_came(uuid), public.reliever_waits_for_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_reliever_wait(), public.reliever_not_come(), public.reliever_came(uuid), public.reliever_waits_for_me() TO authenticated;
