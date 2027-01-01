-- Work that runs past midnight stays on the phone: accepted visits, open client visits, a temporary guard's last night,
-- accepted rides. Night route: the site on top can always be completed, and an accepted urgent visit is never lost.

-- A client visit still counts as the running one for 12 hours after midnight is passed.
CREATE OR REPLACE FUNCTION public._visit_still_on(_visit_date date, _check_in timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT _visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date OR (_visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 AND _check_in > now() - interval '12 hours') $$;
REVOKE ALL ON FUNCTION public._visit_still_on(date, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._visit_still_on(date, timestamptz) TO authenticated, service_role;

-- At midnight: visits accepted from the control room and not reached yet move to the new day, until done or cancelled.
CREATE OR REPLACE FUNCTION public._visit_plans_carry() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; n integer;
BEGIN
  UPDATE public.field_visit_plans p SET plan_date = _today,
         status = CASE WHEN p.status = 'planned' AND EXISTS (SELECT 1 FROM public.field_visit_plans o WHERE o.candidate_id = p.candidate_id AND o.plan_date = _today AND o.status = 'planned') THEN 'on_hold' ELSE p.status END
    FROM public.field_visit_requests q
   WHERE q.id = p.request_id AND q.status = 'acknowledged' AND p.status IN ('planned','on_hold') AND p.plan_date BETWEEN _today - 7 AND _today - 1;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public._visit_plans_carry() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('visit-plans-past-midnight', '30,35 18 * * *', 'SELECT public._visit_plans_carry()');
  END IF;
END $$;

-- The control room takes back a visit nobody has reached yet; the officer is told.
CREATE OR REPLACE FUNCTION public.visit_request_cancel(_id uuid, _reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _q public.field_visit_requests;
BEGIN
  IF auth.uid() IS NULL OR NOT public.guard_absence_access_allowed()
     OR NOT (public.is_admin_user() OR public.deployment_can('edit') OR coalesce(public.current_user_role_key(), '') IN ('hr','leadership','admin','super_admin','operations_manager','vp_operations','control_center_head')
             OR coalesce(public.current_user_can_edit_organizations(), false)) THEN
    RAISE EXCEPTION 'Only a manager can cancel this visit.' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Add why the visit is cancelled'; END IF;
  SELECT * INTO _q FROM public.field_visit_requests WHERE id = _id FOR UPDATE;
  IF _q.id IS NULL THEN RAISE EXCEPTION 'Visit not found'; END IF;
  IF _q.status NOT IN ('pending','acknowledged') THEN RAISE EXCEPTION 'The officer is already at the client, or this visit is closed'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  UPDATE public.field_visit_requests SET status = 'cancelled', decline_reason = btrim(_reason) WHERE id = _id;
  PERFORM set_config('app.crm_deal', '', true);
  UPDATE public.field_visit_plans SET status = 'cancelled', cancel_reason = btrim(_reason) WHERE request_id = _id AND status IN ('planned','on_hold');
  PERFORM public.transport_notify(public.get_user_id_by_candidate(_q.candidate_id), 'own_visit_request', 'Visit cancelled', public._visit_site(_q.unit_id) || ': ' || btrim(_reason), '/admin/field-sense', 'field_visit_request', _id::text);
END $$;
REVOKE ALL ON FUNCTION public.visit_request_cancel(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visit_request_cancel(uuid, text) TO authenticated, service_role;

DO $$ DECLARE f text; i integer; edits text[][] := ARRAY[
  ARRAY['field_visit_proof_rules', 'v.visit_date = _today AND v.check_out_at IS NULL AND v.hold_at IS NULL', 'public._visit_still_on(v.visit_date, v.check_in_at) AND v.check_out_at IS NULL AND v.hold_at IS NULL'],
  ARRAY['visit_change', 'candidate_id = _me AND visit_date = _day AND check_out_at IS NULL', 'candidate_id = _me AND public._visit_still_on(visit_date, check_in_at) AND check_out_at IS NULL'],
  ARRAY['visit_request_answer', 'candidate_id = _me AND visit_date = _day AND check_out_at IS NULL', 'candidate_id = _me AND public._visit_still_on(visit_date, check_in_at) AND check_out_at IS NULL'],
  ARRAY['control_room_client_visits', 'f.hold_at IS NULL AND f.visit_date = today AS there', 'f.hold_at IS NULL AND public._visit_still_on(f.visit_date, f.check_in_at) AS there'],
  -- Only a site that stands above this one has to be done first.
  ARRAY['night_stop_proof', 'x.status = ''pending'' AND x.urgent AND x.request_id IS NOT NULL) THEN', 'x.status = ''pending'' AND x.urgent AND x.request_id IS NOT NULL AND x.position < s.position) THEN'],
  -- An accepted urgent visit, and a site with photos already taken, stay on the route whatever list comes in.
  ARRAY['night_route_change', 's.status = ''pending'' AND s.unit_id <> ALL (_units);', 's.status = ''pending'' AND s.unit_id <> ALL (_units) AND s.request_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
    UPDATE public.night_route_stops s SET position = -1 WHERE s.route_id = _route AND s.status = ''pending'' AND s.unit_id <> ALL (_units) AND s.request_id IS NOT NULL;'],
  ARRAY['_night_close', 'IF r.status IN (''sent'',''accepted'',''declined'') THEN PERFORM public._night_carry(_route); END IF;', 'PERFORM public._night_carry(_route); -- every status'],
  -- A night nobody was told about: only its left-over and urgent sites move on.
  ARRAY['_night_carry', 's.status = ''missed'' AND NOT EXISTS', 's.status = ''missed'' AND (r.sent_at IS NOT NULL OR s.carried_from IS NOT NULL OR s.urgent) AND NOT EXISTS'],
  ARRAY['temporary_punch_days', 'today date := (now() AT TIME ZONE ''Asia/Kolkata'')::date;', 'today date := public._punch_day_now(NEW.candidate_id);'],
  ARRAY['_driver_ride_moving', 't.status = ''accepted'' AND t.trip_date = (now() AT TIME ZONE ''Asia/Kolkata'')::date AND', 't.status = ''accepted'' AND (t.trip_date = (now() AT TIME ZONE ''Asia/Kolkata'')::date OR (t.trip_date = (now() AT TIME ZONE ''Asia/Kolkata'')::date - 1 AND (t.trip_date + t.start_time) AT TIME ZONE ''Asia/Kolkata'' > now() - interval ''12 hours'')) AND'],
  ARRAY['_driver_ride_moving', 'ORDER BY t.start_time NULLS LAST, t.created_at LIMIT 1', 'ORDER BY t.trip_date DESC, t.start_time NULLS LAST, t.created_at LIMIT 1']];
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT pg_get_functiondef(p.oid) INTO STRICT f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = edits[i][1];
    CONTINUE WHEN position(edits[i][3] IN f) > 0;
    IF length(f) - length(replace(f, edits[i][2], '')) <> length(edits[i][2]) THEN RAISE EXCEPTION 'Text not found once in %: %', edits[i][1], edits[i][2]; END IF;
    EXECUTE replace(f, edits[i][2], edits[i][3]);
  END LOOP;
END $$;

-- A carried-over urgent visit done in the daytime comes off the night route.
CREATE OR REPLACE FUNCTION public._night_drop_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  DELETE FROM public.night_route_stops s WHERE s.request_id = NEW.id AND s.status = 'pending' AND s.why = 'Urgent' AND (s.carried_from IS NULL OR NEW.status IN ('completed','cancelled')) AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
  UPDATE public.night_route_stops SET urgent = false, urgent_reason = NULL, request_id = NULL WHERE request_id = NEW.id AND status = 'pending';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zy_night_drop_request ON public.field_visit_requests;
CREATE TRIGGER zy_night_drop_request AFTER UPDATE OF status ON public.field_visit_requests FOR EACH ROW WHEN (NEW.status IN ('declined','cancelled','completed') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public._night_drop_request();
NOTIFY pgrst, 'reload schema';
