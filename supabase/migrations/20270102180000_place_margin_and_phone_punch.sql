-- One rule for weak GPS (owner 2-Jan-2027): the allowed distance stays (guards 300 m, field officers / operations managers / drivers
-- 600 m), plus a margin for what the phone itself cannot know: at least 50 m, its reported error, at most 150 m.
-- Night stops use the officer's own distance. Start / End duty pressed without signal is kept on the phone and sent later.
CREATE OR REPLACE FUNCTION public.place_margin_m(_accuracy double precision) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$ SELECT least(150, greatest(50, coalesce(nullif(_accuracy, 'NaN'::float8), 0)))::int $$;
REVOKE ALL ON FUNCTION public.place_margin_m(double precision) FROM public, anon; GRANT EXECUTE ON FUNCTION public.place_margin_m(double precision) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._night_json(_route uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT to_jsonb(r) - 'approved_by' || jsonb_build_object('officer', c.full_name, 'code', c.employee_code, 'mobile', c.mobile, 'source', s.full_name, 'route_name', (SELECT v.name FROM public.night_saved_routes v WHERE v.id = r.saved_id),
    'trail', coalesce((SELECT jsonb_agg(jsonb_build_array(t.lat, t.lng) ORDER BY t.at) FROM public.night_route_trail t WHERE t.route_id = r.id), '[]'),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'unit_id', st.unit_id, 'position', st.position, 'status', st.status, 'why', st.why, 'urgent', st.urgent, 'urgent_reason', st.urgent_reason, 'mine', st.added_by = auth.uid(), 'request_id', st.request_id, 'carried_from', st.carried_from,
        'done_at', st.done_at, 'site', public._visit_site(st.unit_id), 'code', u.code, 'address', u.client_address, 'lat', u.latitude, 'lng', u.longitude, 'radius_m', public.site_radius_m(u.id, rl.radius_m),
        'places', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'lat', p.latitude, 'lng', p.longitude, 'radius_m', coalesce(p.radius_m, public.site_radius_m(u.id, rl.radius_m))) ORDER BY p.position, p.name)
           FROM public.unit_places p WHERE p.unit_id = u.id AND p.active), '[]'),
        'proofs', coalesce((SELECT jsonb_agg(to_jsonb(q) - 'stop_id' ORDER BY q.done_at) FROM public.night_route_proofs q WHERE q.stop_id = st.id), '[]'))
        ORDER BY (st.status <> 'pending') DESC, CASE WHEN st.status <> 'pending' THEN st.done_at END, st.urgent DESC, st.position)
      FROM public.night_route_stops st JOIN public.units u ON u.id = st.unit_id WHERE st.route_id = r.id), '[]'))
  FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id LEFT JOIN public.candidates s ON s.id = r.source_id CROSS JOIN LATERAL (SELECT x.radius_m FROM public.attendance_location_rule_for(r.candidate_id) x) rl WHERE r.id = _route $function$
;

CREATE OR REPLACE FUNCTION public.night_stop_proof(_stop uuid, _place uuid, _photo text, _feedback text, _lat double precision, _lng double precision, _accuracy double precision, _sign text DEFAULT NULL::text, _met text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s public.night_route_stops; r public.night_routes; u public.units; p public.unit_places; _tla double precision; _tln double precision; _rad integer; _d double precision; _left integer; _visit uuid; _day date; _name text; _first record; _q public.field_visit_requests;
BEGIN
  SELECT * INTO s FROM public.night_route_stops WHERE id = _stop FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'This site is no longer on your route'; END IF;
  r := public._night_mine(s.route_id, 'accepted');
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'This site is already complete'; END IF;
  IF now() < r.starts_at THEN RAISE EXCEPTION 'The night route starts at %', to_char(r.starts_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'); END IF;
  IF now() > r.ends_at THEN RAISE EXCEPTION 'The night route is over'; END IF;
  IF nullif(btrim(coalesce(_feedback, '')), '') IS NULL THEN RAISE EXCEPTION 'Add your feedback about the site'; END IF;
  IF NOT public.own_photo_exists('field-visit-proofs', _photo, r.candidate_id) THEN RAISE EXCEPTION 'A photo of the site is required'; END IF;
  IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required. Turn on GPS and try again.'; END IF;
  SELECT * INTO u FROM public.units WHERE id = s.unit_id;
  _rad := public.site_radius_m(u.id, (SELECT x.radius_m FROM public.attendance_location_rule_for(r.candidate_id) x)); _tla := u.latitude; _tln := u.longitude; _name := u.name;
  IF EXISTS (SELECT 1 FROM public.unit_places WHERE unit_id = u.id AND active) THEN
    SELECT * INTO p FROM public.unit_places WHERE id = _place AND unit_id = u.id AND active;
    IF p.id IS NULL THEN RAISE EXCEPTION 'Choose the location at this site'; END IF;
    _tla := p.latitude; _tln := p.longitude; _rad := coalesce(p.radius_m, _rad); _name := p.name;
  ELSE _place := NULL; END IF;
  IF _tla IS NOT NULL AND _tln IS NOT NULL THEN
    _d := public.geo_distance_m(_lat, _lng, _tla, _tln);
    IF _d > _rad + public.place_margin_m(_accuracy) THEN RAISE EXCEPTION 'You are % m from %. Go within % m to complete it.', round(_d), _name, _rad; END IF;
  ELSIF coalesce(_accuracy, 0) <= 100 AND _place IS NULL THEN
    PERFORM public.capture_unit_coordinates(u.id, _lat, _lng, 'night_route', auth.uid()); -- first check saves where the site is
  END IF;
  -- An urgent visit asked by the control room: first of all, and it needs the sign of the person met.
  IF s.request_id IS NULL AND EXISTS (SELECT 1 FROM public.night_route_stops x WHERE x.route_id = r.id AND x.status = 'pending' AND x.urgent AND x.request_id IS NOT NULL AND x.position < s.position) THEN
    RAISE EXCEPTION 'Go to the urgent site first. It is on top of your list.'; END IF;
  IF s.request_id IS NOT NULL THEN SELECT * INTO _q FROM public.field_visit_requests WHERE id = s.request_id; END IF;
  IF _q.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.unit_places x WHERE x.unit_id = u.id AND x.active AND x.id IS DISTINCT FROM _place AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs q WHERE q.stop_id = _stop AND q.place_id = x.id)) THEN
    IF nullif(btrim(coalesce(_met, '')), '') IS NULL THEN RAISE EXCEPTION 'Write who you met at the site'; END IF;
    IF _sign IS NULL OR NOT public.own_photo_exists('field-visit-proofs', _sign, r.candidate_id) THEN RAISE EXCEPTION 'The signature of the person you met is required'; END IF;
  END IF;
  INSERT INTO public.night_route_proofs(stop_id, place_id, place_name, photo_path, feedback, lat, lng, accuracy, distance_m)
  VALUES (_stop, _place, CASE WHEN _place IS NOT NULL THEN _name END, _photo, btrim(_feedback), _lat, _lng, _accuracy, _d) ON CONFLICT DO NOTHING;
  SELECT count(*) INTO _left FROM public.unit_places x WHERE x.unit_id = u.id AND x.active AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs q WHERE q.stop_id = _stop AND q.place_id = x.id);
  IF _left = 0 THEN
    _day := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    SELECT min(q.done_at) t, (array_agg(q.photo_path ORDER BY q.done_at))[1] photo, string_agg(coalesce(q.place_name || ': ', '') || q.feedback, E'\n' ORDER BY q.done_at) notes INTO _first FROM public.night_route_proofs q WHERE q.stop_id = _stop;
    PERFORM set_config('app.night_route', 'on', true);
    INSERT INTO public.field_visits(candidate_id, unit_id, visit_date, visit_seq, purpose, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_out_at, check_out_lat, check_out_lng, check_out_accuracy, visit_notes, client_photo_url, client_name, client_signature_url)
    VALUES (r.candidate_id, u.id, _day, (SELECT coalesce(max(visit_seq), 0) + 1 FROM public.field_visits WHERE candidate_id = r.candidate_id AND visit_date = _day), coalesce(_q.purpose, 'site_visit'),
      _first.t, _lat, _lng, _accuracy, now(), _lat, _lng, _accuracy, 'Night route. ' || _first.notes, _first.photo, nullif(btrim(coalesce(_met, '')), ''), _sign) RETURNING id INTO _visit;
    PERFORM set_config('app.night_route', '', true);
    UPDATE public.night_route_stops SET status = 'done', done_at = now(), visit_id = _visit WHERE id = _stop;
    IF _q.id IS NOT NULL THEN
      UPDATE public.field_visit_requests SET status = 'completed', completed_at = now(), visit_id = _visit WHERE id = _q.id AND status IN ('pending','acknowledged','in_progress');
      PERFORM public._visit_tell(r.candidate_id, u.id, _q.id, 'field_visit:completed', (SELECT full_name FROM public.candidates WHERE id = r.candidate_id) || ' completed the urgent visit to ' || public._visit_site(u.id), btrim(_feedback), _visit);
    END IF;
    PERFORM public._night_tell(r.id, 'night_route:site', (SELECT full_name FROM public.candidates WHERE id = r.candidate_id) || ' checked ' || public._visit_site(u.id), 'Night route: ' ||
      (SELECT count(*) FILTER (WHERE status = 'done') || ' of ' || count(*) FROM public.night_route_stops WHERE route_id = r.id) || ' sites done. ' || btrim(_feedback));
  END IF;
  RETURN jsonb_build_object('left', _left, 'done', _left = 0);
END $function$
;

CREATE OR REPLACE FUNCTION public._ot_duty_check_place(_me uuid, _unit uuid, _lat double precision, _lng double precision, _acc double precision, _photo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; u record; m double precision; lim int;
BEGIN
  SELECT * INTO r FROM public.attendance_location_rule_for(_me);
  IF r.require_selfie AND NOT public.own_photo_exists('attendance-selfies', _photo, _me) THEN RAISE EXCEPTION 'A photo is required. Please take it again.'; END IF;
  IF r.mode = 'anywhere' THEN RETURN; END IF;
  IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required to mark attendance.'; END IF;
  SELECT x.name, x.latitude, x.longitude INTO u FROM public.units x WHERE x.id = _unit;
  IF u.latitude IS NULL OR u.longitude IS NULL THEN
    IF NOT r.capture_missing_coords THEN RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name; END IF;
    IF _acc <= 100 THEN PERFORM public.capture_unit_coordinates(_unit, _lat, _lng, 'self_attendance'::text, auth.uid()); END IF;
    RETURN;
  END IF;
  SELECT sp.radius_m, sp.dist, sp.name INTO lim, m, u.name FROM public._site_point(_unit, _lat, _lng, r.radius_m, public._person_place(_me, _unit)) sp;
  IF m > lim + public.place_margin_m(_acc) THEN RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(m), u.name, lim; END IF;
END $function$
;

CREATE OR REPLACE FUNCTION public.duty_start_again(_lat numeric DEFAULT NULL::numeric, _lng numeric DEFAULT NULL::numeric, _accuracy numeric DEFAULT NULL::numeric, _photo text DEFAULT NULL::text, _place text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); p self_attendance_punches; r record; u record; d self_duty_days; e timestamptz; w numeric;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  IF NOT _flex_person(me) THEN RAISE EXCEPTION 'Your duty today is already completed.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO p FROM self_attendance_punches WHERE candidate_id = me AND punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date FOR UPDATE;
  IF p.check_in_at IS NULL THEN RAISE EXCEPTION 'Press Start duty first.' USING ERRCODE = 'P0001'; END IF;
  IF p.check_out_at IS NULL THEN RETURN my_flex_duty(); END IF; -- a second tap
  IF (now() AT TIME ZONE 'Asia/Kolkata')::time >= '23:59' THEN RAISE EXCEPTION 'The day is over. Start your duty after midnight.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM attendance_sheets s WHERE s.unit_id = p.unit_id AND p.punch_date BETWEEN s.period_start AND s.period_end
              AND s.status = 'approved' AND coalesce(s.amendment_status, 'none') <> 'open') THEN
    RAISE EXCEPTION 'Today''s attendance is already approved. Please call your manager.' USING ERRCODE = 'P0001'; END IF;
  -- Same proof as Start duty: the photo and the place.
  SELECT * INTO r FROM attendance_location_rule_for(me);
  IF coalesce(r.require_selfie, true) AND NOT own_photo_exists('attendance-selfies', _photo, me) THEN
    RAISE EXCEPTION 'A face photo is required to start duty. Take the photo and try again.' USING ERRCODE = 'P0001'; END IF;
  IF r.mode <> 'anywhere' AND p.unit_id IS NOT NULL
     AND NOT (office_network_person(me) AND request_client_ip() IS NOT NULL AND ip_on_office_network(request_client_ip(), p.unit_id)) THEN
    IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required to mark attendance.' USING ERRCODE = 'P0001'; END IF;
    SELECT x.name, x.latitude::double precision lat, x.longitude::double precision lng INTO u FROM units x WHERE x.id = p.unit_id;
    IF u.lat IS NOT NULL AND u.lng IS NOT NULL AND geo_distance_m(_lat, _lng, u.lat, u.lng) > site_radius_m(p.unit_id, r.radius_m) + public.place_margin_m(_accuracy) THEN
      RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(geo_distance_m(_lat, _lng, u.lat, u.lng)), u.name, site_radius_m(p.unit_id, r.radius_m) USING ERRCODE = 'P0001';
    END IF;
  END IF;

  PERFORM _flex_duty_open(p.id); -- the first part was still an old-style day
  e := _flex_regular_end(p.id);
  SELECT t.worked INTO w FROM _flex_totals(p.id) t;
  INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, start_lat, start_lng, start_accuracy, start_place, start_photo_path)
  VALUES (p.id, me, p.punch_date, now(), _lat, _lng, _accuracy, left(_place, 300), _photo);
  -- The 8 hours are done: starting again is itself the "yes" to overtime.
  IF w >= 8 AND e IS NOT NULL THEN
    UPDATE self_duty_days SET ot_from = coalesce(ot_from, greatest(now(), e)), ot_confirmed_at = greatest(now(), e) WHERE punch_id = p.id;
  END IF;
  PERFORM set_config('app.flex_duty', 'on', true);
  UPDATE self_attendance_punches SET check_out_at = NULL, check_out_lat = NULL, check_out_lng = NULL, check_out_accuracy = NULL, check_out_place = NULL,
         check_out_photo_path = NULL, check_out_face_verified = false, check_out_via_network = false, check_out_ip = NULL WHERE id = p.id;
  UPDATE self_duty_days SET closed_reason = NULL WHERE punch_id = p.id;
  PERFORM set_config('app.flex_duty', '', true);
  UPDATE attendance_entries SET code = 'P', updated_at = now()
   WHERE candidate_id = me AND unit_id = p.unit_id AND entry_date = p.punch_date AND code IN ('A', 'HD'); -- on duty again; the real mark is written at the end
  RETURN my_flex_duty();
END $function$
;

CREATE OR REPLACE FUNCTION public.enforce_attendance_checkout_location_rule()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  u record;
  _unit uuid;
  _dist double precision;
  _ip inet;
BEGIN
  IF NEW.check_out_at IS NULL OR NEW.check_out_at IS NOT DISTINCT FROM OLD.check_out_at THEN
    RETURN NEW;
  END IF;
  -- Only self check-outs are gated; admin corrections and server jobs pass through.
  IF public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id THEN
    RETURN NEW;
  END IF;

  SELECT * INTO r FROM public.attendance_location_rule_for(NEW.candidate_id);
  IF r.mode = 'anywhere' THEN
    RETURN NEW;
  END IF;

  _unit := NEW.unit_id;
  IF _unit IS NULL AND r.mode = 'home_unit' THEN
    SELECT c.unit_id INTO _unit FROM public.candidates c WHERE c.id = NEW.candidate_id;
  END IF;

  -- Same trusted office network as log in: accepted without a location fix.
  _ip := CASE WHEN public.office_network_person(NEW.candidate_id) THEN public.request_client_ip() END;
  IF _ip IS NOT NULL AND _unit IS NOT NULL AND public.ip_on_office_network(_ip, _unit) THEN
    NEW.check_out_via_network := true;
    NEW.check_out_ip := host(_ip);
    RETURN NEW;
  END IF;
  NEW.check_out_via_network := false;
  NEW.check_out_ip := host(_ip); -- record the address; it grants nothing

  IF NEW.check_out_lat IS NULL OR NEW.check_out_lng IS NULL THEN
    RAISE EXCEPTION 'Location is required to log out.' USING ERRCODE = 'P0001';
  END IF;
  IF _unit IS NULL THEN
    RETURN NEW; -- old punch without a site: nothing to compare against
  END IF;

  SELECT x.id, x.name, x.latitude::double precision AS lat, x.longitude::double precision AS lng
    INTO u FROM public.units x WHERE x.id = _unit;
  IF u.id IS NULL THEN
    RETURN NEW;
  END IF;

  IF u.lat IS NULL OR u.lng IS NULL THEN
    IF r.capture_missing_coords THEN
      IF NEW.check_out_accuracy <= 100 THEN PERFORM public.capture_unit_coordinates(u.id, NEW.check_out_lat, NEW.check_out_lng, 'self_attendance', auth.uid()); END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name USING ERRCODE = 'P0001';
  END IF;

  SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(u.id, NEW.check_out_lat, NEW.check_out_lng, r.radius_m, public._person_place(NEW.candidate_id, u.id)) sp;
  IF _dist > r.radius_m + public.place_margin_m(NEW.check_out_accuracy) THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m of the site to log out.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.enforce_attendance_location_rule()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  u record;
  _dist double precision;
  _count int;
  _ip inet;
  _net_unit uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.check_in_at IS NOT DISTINCT FROM OLD.check_in_at
     AND NEW.unit_id IS NOT DISTINCT FROM OLD.unit_id THEN
    RETURN NEW;
  END IF;
  -- Only self-punches are gated; admin corrections pass through.
  IF NEW.check_in_at IS NULL OR public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id THEN
    RETURN NEW;
  END IF;

  SELECT * INTO r FROM public.attendance_location_rule_for(NEW.candidate_id);

  IF r.mode = 'anywhere' THEN
    -- Starting from anywhere proves nothing about a site, so it never sets a site's saved location.
    RETURN NEW;
  END IF;

  -- Trusted office network (owner 15-Dec): a punch from the internet connection registered for the
  -- person's site is accepted without a location fix — old desktops/laptops cannot locate themselves.
  _ip := CASE WHEN public.office_network_person(NEW.candidate_id) THEN public.request_client_ip() END;
  IF _ip IS NOT NULL THEN
    IF r.mode = 'home_unit' THEN
      SELECT c.unit_id INTO _net_unit FROM public.candidates c WHERE c.id = NEW.candidate_id;
      IF _net_unit IS NOT NULL AND NOT public.ip_on_office_network(_ip, _net_unit) THEN _net_unit := NULL; END IF;
    ELSE
      SELECT x.id INTO _net_unit FROM public.attendance_location_units_for(NEW.candidate_id, r.mode) x
       WHERE (NEW.unit_id IS NULL OR x.id = NEW.unit_id) AND public.ip_on_office_network(_ip, x.id)
       ORDER BY x.is_primary DESC NULLS LAST LIMIT 1;
    END IF;
    IF _net_unit IS NOT NULL THEN
      NEW.unit_id := _net_unit;
      NEW.check_in_via_network := true;
      NEW.check_in_ip := host(_ip);
      RETURN NEW;
    END IF;
  END IF;
  NEW.check_in_via_network := false;
  NEW.check_in_ip := host(_ip); -- record the address; it grants nothing

  IF NEW.check_in_lat IS NULL OR NEW.check_in_lng IS NULL THEN
    RAISE EXCEPTION 'Location is required to mark attendance.' USING ERRCODE = 'P0001';
  END IF;

  IF r.mode = 'home_unit' THEN
    SELECT c.unit_id INTO NEW.unit_id FROM public.candidates c WHERE c.id = NEW.candidate_id;
    IF NEW.unit_id IS NULL THEN
      RAISE EXCEPTION 'No home office is mapped to your profile. Ask your admin to set it.' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.unit_id IS NULL THEN
    SELECT count(*) INTO _count FROM public.attendance_location_units_for(NEW.candidate_id, r.mode);
    SELECT x.id INTO NEW.unit_id
      FROM public.attendance_location_units_for(NEW.candidate_id, r.mode) x
     WHERE x.latitude IS NOT NULL AND x.longitude IS NOT NULL
       AND EXISTS (SELECT 1 FROM public._site_point(x.id, NEW.check_in_lat, NEW.check_in_lng, r.radius_m, public._person_place(NEW.candidate_id, x.id)) sp WHERE sp.dist <= sp.radius_m + public.place_margin_m(NEW.check_in_accuracy))
     ORDER BY public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, x.latitude, x.longitude)
     LIMIT 1;
    IF NEW.unit_id IS NULL AND _count = 1 THEN
      SELECT x.id INTO NEW.unit_id FROM public.attendance_location_units_for(NEW.candidate_id, r.mode) x LIMIT 1;
    END IF;
    IF NEW.unit_id IS NULL THEN
      RAISE EXCEPTION 'Pick the site you are at to mark attendance.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT x.* INTO u FROM public.attendance_location_units_for(NEW.candidate_id, r.mode) x WHERE x.id = NEW.unit_id;
  IF u.id IS NULL THEN
    RAISE EXCEPTION 'You are not mapped to this site, so attendance cannot be marked here.' USING ERRCODE = 'P0001';
  END IF;

  IF u.latitude IS NULL OR u.longitude IS NULL THEN
    IF r.capture_missing_coords THEN
      IF NEW.check_in_accuracy <= 100 THEN PERFORM public.capture_unit_coordinates(u.id, NEW.check_in_lat, NEW.check_in_lng, 'self_attendance', auth.uid()); END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name USING ERRCODE = 'P0001';
  END IF;

  SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(u.id, NEW.check_in_lat, NEW.check_in_lng, r.radius_m, public._person_place(NEW.candidate_id, u.id)) sp;
  IF _dist > r.radius_m + public.place_margin_m(NEW.check_in_accuracy) THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.presence_check_respond(_check uuid, _lat double precision, _lng double precision, _accuracy double precision DEFAULT NULL::double precision, _photo_path text DEFAULT NULL::text, _place text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c record;
  r record;
  u record;
  _dist double precision;
  _within boolean;
  _status text;
  _photo text := nullif(trim(coalesce(_photo_path, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.presence_checks WHERE id = _check FOR UPDATE;
  IF c.id IS NULL OR NOT (c.candidate_id IN (SELECT public.current_user_candidate_ids())) THEN
    RAISE EXCEPTION 'This presence check is not yours.' USING ERRCODE = '42501';
  END IF;
  IF c.status IN ('passed', 'outside') THEN
    RAISE EXCEPTION 'This presence check is already done.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((c.status = 'pending' AND c.expires_at > now())
          OR (c.status = 'scheduled' AND c.due_at <= now() AND c.due_at > now() - interval '30 minutes')) THEN
    RAISE EXCEPTION 'This presence check is closed. Your supervisor has been told.' USING ERRCODE = 'P0001';
  END IF;
  IF _lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Location is required for the presence check. Turn on GPS and try again.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO r FROM public.attendance_location_rule_for(c.candidate_id);
  IF coalesce(r.require_selfie, true) AND _photo IS NULL THEN
    RAISE EXCEPTION 'A selfie is required for the presence check.' USING ERRCODE = 'P0001';
  END IF;
  IF _photo IS NOT NULL THEN
    IF split_part(_photo, '/', 1) <> c.candidate_id::text THEN
      RAISE EXCEPTION 'This photo does not belong to you.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'attendance-selfies' AND o.name = _photo) THEN
      RAISE EXCEPTION 'The selfie did not upload. Try again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT x.id, x.name, x.latitude::double precision AS lat, x.longitude::double precision AS lng
    INTO u FROM public.units x WHERE x.id = c.unit_id;
  IF u.lat IS NULL OR u.lng IS NULL THEN r.radius_m := public.site_radius_m(c.unit_id, r.radius_m);
  ELSE
    SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(c.unit_id, _lat, _lng, r.radius_m, public._person_place(c.candidate_id, c.unit_id)) sp;
    _within := _dist <= r.radius_m + public.place_margin_m(_accuracy);
  END IF;
  _status := CASE WHEN _within IS FALSE THEN 'outside' ELSE 'passed' END;

  UPDATE public.presence_checks SET
    status = _status, responded_at = now(), sent_at = coalesce(sent_at, now()),
    lat = _lat, lng = _lng, accuracy = _accuracy, selfie_path = _photo, place = left(_place, 300),
    distance_from_site = round(_dist::numeric, 1), radius_m = r.radius_m, within_geofence = _within,
    next_reminder_at = NULL, updated_at = now()
  WHERE id = c.id;

  IF _status = 'outside' THEN
    PERFORM public.presence_check_alert_supervisors(c.id);
  END IF;

  RETURN jsonb_build_object('id', c.id, 'status', _status, 'distance_m', round(_dist), 'radius_m', r.radius_m,
                            'within_geofence', _within, 'unit_name', u.name);
END $function$
;

CREATE OR REPLACE FUNCTION public.field_visit_proof_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _me uuid := public.current_user_candidate_id();
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _photo boolean; _sign boolean; _at_site boolean; _radius integer; _start boolean; _finish boolean;
  _lat double precision; _lng double precision; _acc double precision; _dist double precision; _limit double precision;
  u record;
BEGIN
  IF current_setting('app.night_route', true) = 'on' THEN RETURN NEW; END IF; -- night route: checked in night_stop_proof
  IF TG_OP = 'DELETE' THEN
    IF OLD.candidate_id = _me AND NOT coalesce(public.is_admin_user(), false) THEN
      RAISE EXCEPTION 'A client visit cannot be deleted.' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF _me IS NULL OR _me IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.candidate_id ELSE NEW.candidate_id END) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.check_out_at IS NOT NULL THEN
      RETURN OLD; -- a finished visit stays as it was sent
    END IF;
    -- Hold and cancel only through visit_change / visit_request_answer.
    IF current_setting('app.visit_change', true) = 'on' THEN RETURN NEW; END IF;
    NEW.hold_at := OLD.hold_at; NEW.cancelled_at := OLD.cancelled_at; NEW.cancel_reason := OLD.cancel_reason;
    NEW.purpose := coalesce(OLD.purpose, NEW.purpose); -- a meeting cannot become a regular visit to skip the signature
    IF NEW.check_out_at IS NOT NULL AND OLD.hold_at IS NOT NULL THEN
      RAISE EXCEPTION 'This visit is on hold. Continue it first.' USING ERRCODE = 'P0001';
    END IF;
    NEW.candidate_id := OLD.candidate_id; NEW.unit_id := OLD.unit_id; NEW.visit_date := OLD.visit_date;
    NEW.visit_seq := OLD.visit_seq; NEW.check_in_at := OLD.check_in_at; NEW.check_in_lat := OLD.check_in_lat;
    NEW.check_in_lng := OLD.check_in_lng; NEW.check_in_accuracy := OLD.check_in_accuracy;
    NEW.distance_from_prev_m := OLD.distance_from_prev_m;
    _start := false;
  ELSE
    _start := true;
    NEW.check_out_at := NULL; NEW.hold_at := NULL; NEW.cancelled_at := NULL; NEW.cancel_reason := NULL;
  END IF;
  _finish := TG_OP = 'UPDATE' AND NEW.check_out_at IS NOT NULL;
  IF NOT _start AND NOT _finish THEN RETURN NEW; END IF;

  SELECT p.visit_photo_required, p.visit_checkout_at_site, p.radius_m, p.visit_signature_required INTO _photo, _at_site, _radius, _sign
    FROM public.attendance_location_policies p JOIN public.candidates c
      ON p.role_key = public.attendance_rule_key(c.id) WHERE c.id = _me;
  SELECT x.id, x.name, x.latitude::double precision lat, x.longitude::double precision lng INTO u
    FROM public.units x WHERE x.id = NEW.unit_id;
  _radius := public.site_radius_m(NEW.unit_id, coalesce(_radius, 300));

  IF _start THEN
    NEW.check_in_at := now(); NEW.visit_date := _today;
    IF NOT EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _me AND p.check_in_at IS NOT NULL
                    AND p.check_out_at IS NULL AND p.punch_date >= _today - 1) THEN
      RAISE EXCEPTION 'Start duty first, then check in at the client.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.field_visits v WHERE v.candidate_id = _me AND public._visit_still_on(v.visit_date, v.check_in_at) AND v.check_out_at IS NULL AND v.hold_at IS NULL) THEN
      RAISE EXCEPTION 'Finish your open client visit first.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_in_lat; _lng := NEW.check_in_lng; _acc := NEW.check_in_accuracy;
  ELSE
    NEW.check_out_at := now();
    -- Several places on this site: each one needs its own photo and review (visit_point_done).
    IF (SELECT count(*) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active) > 1 THEN
      IF EXISTS (SELECT 1 FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active
                  AND NOT EXISTS (SELECT 1 FROM public.field_visit_points k WHERE k.visit_id = NEW.id AND k.place_id = p.id)) THEN
        RAISE EXCEPTION 'This site has % locations. Still to do: %.', (SELECT count(*) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active),
          (SELECT string_agg(p.name, ', ' ORDER BY p.position) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active
            AND NOT EXISTS (SELECT 1 FROM public.field_visit_points k WHERE k.visit_id = NEW.id AND k.place_id = p.id)) USING ERRCODE = 'P0001';
      END IF;
      NEW.client_photo_url := coalesce(NEW.client_photo_url, (SELECT k.photo_path FROM public.field_visit_points k WHERE k.visit_id = NEW.id ORDER BY k.done_at LIMIT 1));
      NEW.visit_notes := coalesce(nullif(btrim(NEW.visit_notes), ''), (SELECT string_agg(p.name || ': ' || k.review, E'\n' ORDER BY p.position)
        FROM public.field_visit_points k JOIN public.unit_places p ON p.id = k.place_id WHERE k.visit_id = NEW.id));
    END IF;
    IF nullif(btrim(coalesce(NEW.visit_notes, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Add your feedback to complete the visit.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.purpose = 'client_meeting' AND (NEW.customer_rating IS NULL OR nullif(btrim(coalesce(NEW.client_name, '')), '') IS NULL) THEN
      RAISE EXCEPTION 'Add the rating and the name of the person you met.' USING ERRCODE = 'P0001';
    END IF;
    IF coalesce(_photo, true) AND NOT public.own_photo_exists('field-visit-proofs', NEW.client_photo_url, _me) THEN
      RAISE EXCEPTION 'A photo at the site is required to finish the visit.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.purpose = 'client_meeting' AND coalesce(_sign, true) AND NOT public.own_photo_exists('field-visit-proofs', NEW.client_signature_url, _me) THEN
      RAISE EXCEPTION 'The signature of the person at the client is required to complete the visit.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_out_lat; _lng := NEW.check_out_lng; _acc := NEW.check_out_accuracy;
  END IF;

  IF _lat IS NULL OR _lng IS NULL THEN
    RAISE EXCEPTION 'Location is required. Turn on GPS and try again.' USING ERRCODE = 'P0001';
  END IF;
  IF u.lat IS NOT NULL AND u.lng IS NOT NULL AND (_start OR coalesce(_at_site, true)) THEN
    SELECT sp.dist, sp.radius_m, sp.name INTO _dist, _radius, u.name FROM public._site_point(NEW.unit_id, _lat, _lng, _radius) sp;
    _limit := _radius + public.place_margin_m(_acc); -- same allowance the app shows
    IF _dist > _limit THEN
      RAISE EXCEPTION 'You are % m from %. % within % m of the site.', round(_dist), u.name,
        CASE WHEN _start THEN 'Check in' ELSE 'Finish the visit' END, _radius USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.visit_point_done(_visit uuid, _place uuid, _photo text, _review text, _lat numeric, _lng numeric, _accuracy numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _me uuid := public.current_user_candidate_id(); v record; p record; _rad integer;
BEGIN
  SELECT * INTO v FROM public.field_visits WHERE id = _visit FOR UPDATE;
  IF auth.uid() IS NULL OR _me IS NULL OR v.id IS NULL OR v.candidate_id <> _me OR NOT public.guard_absence_access_allowed() THEN
    RAISE EXCEPTION 'This visit is not yours.' USING ERRCODE = '42501'; END IF;
  IF v.check_out_at IS NOT NULL THEN RAISE EXCEPTION 'This visit is already closed'; END IF;
  IF v.hold_at IS NOT NULL THEN RAISE EXCEPTION 'This visit is on hold. Continue it first.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.unit_places x WHERE x.id = _place AND x.unit_id = v.unit_id AND x.active) THEN RAISE EXCEPTION 'This location is not on this site'; END IF;
  IF nullif(btrim(coalesce(_review, '')), '') IS NULL THEN RAISE EXCEPTION 'Write a short review of this location'; END IF;
  IF NOT coalesce(public.own_photo_exists('field-visit-proofs', _photo, _me), false) THEN RAISE EXCEPTION 'Take a photo at this location'; END IF;
  IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Location is required. Turn on GPS and try again.'; END IF;
  SELECT r.radius_m INTO _rad FROM public.attendance_location_rule_for(_me) r;
  SELECT * INTO p FROM public._site_point(v.unit_id, _lat::float8, _lng::float8, _rad, _place);
  IF p.dist > p.radius_m + public.place_margin_m(_accuracy) THEN
    RAISE EXCEPTION 'You are % m from %. Go within % m of it.', round(p.dist), p.name, p.radius_m; END IF;
  INSERT INTO public.field_visit_points(visit_id, place_id, photo_path, review, lat, lng, accuracy, distance_m)
  VALUES (_visit, _place, _photo, btrim(_review), _lat, _lng, _accuracy, round(p.dist))
  ON CONFLICT (visit_id, place_id) DO UPDATE SET photo_path = excluded.photo_path, review = excluded.review, lat = excluded.lat, lng = excluded.lng,
    accuracy = excluded.accuracy, distance_m = excluded.distance_m, done_at = now();
  RETURN jsonb_build_object('done', (SELECT count(*) FROM public.field_visit_points x JOIN public.unit_places u ON u.id = x.place_id AND u.active WHERE x.visit_id = _visit),
    'total', (SELECT count(*) FROM public.unit_places WHERE unit_id = v.unit_id AND active));
END $function$
;

CREATE OR REPLACE FUNCTION public.self_punch_proof_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _photo_needed boolean;
  _start boolean;
  _end boolean;
BEGIN
  IF current_setting('app.flex_duty', true) = 'on' THEN RETURN NEW; END IF; -- duty_start_again checked its own proof
  IF public.current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id
     AND (TG_OP = 'INSERT' OR public.current_user_candidate_id() IS DISTINCT FROM OLD.candidate_id) THEN
    RETURN NEW; -- admin corrections and server jobs
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.candidate_id := OLD.candidate_id;
    NEW.punch_date := OLD.punch_date;
    IF OLD.check_in_at IS NOT NULL THEN
      NEW.check_in_at := OLD.check_in_at; NEW.unit_id := OLD.unit_id;
      NEW.check_in_lat := OLD.check_in_lat; NEW.check_in_lng := OLD.check_in_lng;
      NEW.check_in_accuracy := OLD.check_in_accuracy; NEW.check_in_place := OLD.check_in_place;
      NEW.check_in_photo_path := OLD.check_in_photo_path; NEW.check_in_face_verified := OLD.check_in_face_verified;
      NEW.check_in_via_network := OLD.check_in_via_network; NEW.check_in_ip := OLD.check_in_ip;
    END IF;
    IF OLD.check_out_at IS NOT NULL THEN
      NEW.check_out_at := OLD.check_out_at;
      NEW.check_out_lat := OLD.check_out_lat; NEW.check_out_lng := OLD.check_out_lng;
      NEW.check_out_accuracy := OLD.check_out_accuracy; NEW.check_out_place := OLD.check_out_place;
      NEW.check_out_photo_path := OLD.check_out_photo_path; NEW.check_out_face_verified := OLD.check_out_face_verified;
      NEW.check_out_via_network := OLD.check_out_via_network; NEW.check_out_ip := OLD.check_out_ip;
    END IF;
    _start := OLD.check_in_at IS NULL AND NEW.check_in_at IS NOT NULL;
    _end := OLD.check_out_at IS NULL AND NEW.check_out_at IS NOT NULL;
  ELSE
    _start := NEW.check_in_at IS NOT NULL;
    _end := NEW.check_out_at IS NOT NULL;
    IF _end THEN RAISE EXCEPTION 'Start duty first, then end it.' USING ERRCODE = 'P0001'; END IF;
    NEW.punch_date := public._punch_day_now(NEW.candidate_id, coalesce(nullif(current_setting('app.punch_at', true), '')::timestamptz, now()));
    -- Starting twice on one day keeps the first record (the app saves with "insert or update").
    IF EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = NEW.candidate_id
                AND p.punch_date = NEW.punch_date AND p.check_in_at IS NOT NULL) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NOT coalesce(_start, false) AND NOT coalesce(_end, false) THEN RETURN NEW; END IF;

  SELECT r.require_selfie INTO _photo_needed FROM public.attendance_location_rule_for(NEW.candidate_id) r;
  IF _start THEN
    NEW.check_in_at := coalesce(nullif(current_setting('app.punch_at', true), '')::timestamptz, now()); -- the phone's clock is never trusted; app.punch_at only from self_punch_from_phone
    IF coalesce(_photo_needed, true) AND NOT public.own_photo_exists('attendance-selfies', NEW.check_in_photo_path, NEW.candidate_id) THEN
      RAISE EXCEPTION 'A face photo is required to start duty. Take the photo and try again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF _end THEN
    NEW.check_out_at := coalesce(nullif(current_setting('app.punch_at', true), '')::timestamptz, now());
    IF NEW.check_in_at IS NULL THEN RAISE EXCEPTION 'Start duty first, then end it.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM public.field_visits v WHERE v.candidate_id = NEW.candidate_id AND v.check_out_at IS NULL
                AND v.visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date) THEN
      RAISE EXCEPTION 'Finish your open client visit first, then end duty.' USING ERRCODE = 'P0001';
    END IF;
    IF coalesce(_photo_needed, true) AND NOT public.own_photo_exists('attendance-selfies', NEW.check_out_photo_path, NEW.candidate_id) THEN
      RAISE EXCEPTION 'A face photo is required to end duty. Take the photo and try again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $function$

;

CREATE OR REPLACE FUNCTION public.flex_duty_on_punch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  e timestamptz; last_ self_duty_parts;
  system_ boolean := coalesce(current_setting('app.flex_duty', true), '') = 'on';
  manager_ boolean := auth.uid() IS NOT NULL AND current_user_candidate_id() IS DISTINCT FROM NEW.candidate_id;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM self_duty_days d WHERE d.punch_id = NEW.id) THEN
    -- A live start only: imports, old days and corrections stay as they are.
    IF NEW.check_in_at IS NOT NULL AND NEW.check_out_at IS NULL AND (TG_OP = 'INSERT' OR OLD.check_in_at IS NULL)
       AND NEW.punch_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND (NEW.check_in_at BETWEEN now() - interval '10 minutes' AND now() + interval '1 minute' OR nullif(current_setting('app.punch_at', true), '') IS NOT NULL)
       AND _flex_person(NEW.candidate_id) THEN PERFORM _flex_duty_open(NEW.id); END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NULL; END IF;
  IF NEW.check_in_at IS NULL THEN
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id; DELETE FROM self_duty_days WHERE punch_id = NEW.id; RETURN NULL;
  END IF;
  IF OLD.check_in_at IS DISTINCT FROM NEW.check_in_at THEN -- a manager corrected the start
    DELETE FROM self_duty_parts WHERE punch_id = NEW.id AND end_at <= NEW.check_in_at;
    IF NOT EXISTS (SELECT 1 FROM self_duty_parts WHERE punch_id = NEW.id) THEN
      INSERT INTO self_duty_parts (punch_id, candidate_id, punch_date, start_at, end_at) VALUES (NEW.id, NEW.candidate_id, NEW.punch_date, NEW.check_in_at, CASE WHEN NEW.check_out_at IS NOT NULL THEN greatest(NEW.check_in_at, NEW.check_out_at) END);
    END IF;
    UPDATE self_duty_parts SET start_at = NEW.check_in_at WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at LIMIT 1);
  END IF;
  IF OLD.check_out_at IS DISTINCT FROM NEW.check_out_at THEN
    IF NEW.check_out_at IS NOT NULL THEN
      DELETE FROM self_duty_parts x WHERE x.punch_id = NEW.id AND x.start_at >= NEW.check_out_at
         AND EXISTS (SELECT 1 FROM self_duty_parts y WHERE y.punch_id = NEW.id AND y.start_at < x.start_at);
      SELECT * INTO last_ FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1;
      UPDATE self_duty_parts SET end_at = greatest(start_at, NEW.check_out_at), end_lat = NEW.check_out_lat, end_lng = NEW.check_out_lng,
             end_accuracy = NEW.check_out_accuracy, end_place = NEW.check_out_place, end_photo_path = NEW.check_out_photo_path WHERE id = last_.id;
    ELSIF NOT system_ THEN -- a manager opened the day again
      UPDATE self_duty_parts SET end_at = NULL WHERE id = (SELECT id FROM self_duty_parts WHERE punch_id = NEW.id ORDER BY start_at DESC LIMIT 1);
    END IF;
  END IF;
  e := _flex_regular_end(NEW.id);
  UPDATE self_duty_days d SET regular_end_at = e, asks = 0, last_ask_at = NULL, updated_at = now(),
         closed_reason = CASE WHEN system_ THEN d.closed_reason END,
         -- A time a manager wrote is confirmed; otherwise OT stays only where the person confirmed it.
         ot_from = CASE WHEN e IS NULL THEN NULL WHEN manager_ AND NEW.check_out_at > e THEN e WHEN d.ot_from IS NULL THEN NULL ELSE greatest(d.ot_from, e) END,
         ot_confirmed_at = CASE WHEN manager_ AND NEW.check_out_at > e THEN NEW.check_out_at ELSE d.ot_confirmed_at END
   WHERE d.punch_id = NEW.id;
  RETURN NULL;
END $function$
;

-- Start / End duty pressed without signal. Only the phone's waiting time is used (press -> send), so a wrong phone clock changes nothing.
CREATE OR REPLACE FUNCTION public.self_punch_from_phone(_kind text, _at timestamptz, _sent_at timestamptz, _lat double precision, _lng double precision,
  _accuracy double precision, _photo text DEFAULT NULL, _place text DEFAULT NULL, _unit uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); t timestamptz; d date; p public.self_attendance_punches; _note text;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  IF _kind NOT IN ('in', 'out') OR _at IS NULL OR _sent_at IS NULL OR _sent_at < _at THEN RAISE EXCEPTION 'This duty time cannot be used.' USING ERRCODE = 'P0001'; END IF;
  t := now() - (_sent_at - _at);
  IF t < now() - interval '16 hours' THEN RAISE EXCEPTION 'This was pressed more than 16 hours ago. Please call your officer.' USING ERRCODE = 'P0001'; END IF;
  _note := left('No signal at ' || to_char(t AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || ', sent ' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || coalesce(' · ' || nullif(btrim(_place), ''), ''), 300);
  PERFORM pg_advisory_xact_lock(hashtextextended('punch:' || me, 0));
  IF _kind = 'in' THEN
    d := public._punch_day_now(me, t);
    SELECT * INTO p FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.punch_date = d AND x.check_in_at IS NOT NULL;
    IF p.id IS NOT NULL THEN RETURN jsonb_build_object('id', p.id, 'already', true); END IF;
    IF EXISTS (SELECT 1 FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.check_in_at <= t AND x.check_out_at > t) THEN
      RAISE EXCEPTION 'You were already on duty at that time.' USING ERRCODE = 'P0001'; END IF;
    PERFORM set_config('app.punch_at', t::text, true);
    INSERT INTO public.self_attendance_punches AS x (candidate_id, punch_date, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_in_photo_path, check_in_place, unit_id)
    VALUES (me, d, t, _lat, _lng, _accuracy, _photo, _note, _unit)
    ON CONFLICT (candidate_id, punch_date) DO UPDATE SET check_in_at = excluded.check_in_at, check_in_lat = excluded.check_in_lat, check_in_lng = excluded.check_in_lng,
      check_in_accuracy = excluded.check_in_accuracy, check_in_photo_path = excluded.check_in_photo_path, check_in_place = excluded.check_in_place, unit_id = excluded.unit_id
    RETURNING * INTO p;
  ELSE
    SELECT * INTO p FROM public.self_attendance_punches x WHERE x.candidate_id = me AND x.check_in_at <= t AND x.check_in_at > t - interval '36 hours' ORDER BY x.check_in_at DESC LIMIT 1;
    IF p.id IS NULL THEN RAISE EXCEPTION 'Start duty first, then end it.' USING ERRCODE = 'P0001'; END IF;
    IF p.check_out_at IS NOT NULL THEN RETURN jsonb_build_object('id', p.id, 'already', true); END IF;
    PERFORM set_config('app.punch_at', t::text, true);
    UPDATE public.self_attendance_punches SET check_out_at = t, check_out_lat = _lat, check_out_lng = _lng, check_out_accuracy = _accuracy, check_out_photo_path = _photo, check_out_place = _note
     WHERE id = p.id RETURNING * INTO p;
  END IF;
  PERFORM set_config('app.punch_at', '', true);
  RETURN jsonb_build_object('id', p.id, 'already', false, 'at', CASE WHEN _kind = 'in' THEN p.check_in_at ELSE p.check_out_at END);
END $function$;
REVOKE ALL ON FUNCTION public.self_punch_from_phone(text, timestamptz, timestamptz, double precision, double precision, double precision, text, text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.self_punch_from_phone(text, timestamptz, timestamptz, double precision, double precision, double precision, text, text, uuid) TO authenticated;

-- Where the driver's own ride goes (and where it began), so the app can tell him he has reached. It never blocks a step.
CREATE OR REPLACE FUNCTION public.transport_my_ride_place(_trip uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('name', u.name, 'lat', u.latitude, 'lng', u.longitude,
    'radius_m', public.site_radius_m(u.id, (SELECT r.radius_m FROM public.attendance_location_rule_for(t.driver_id) r)),
    'start_lat', k.lat, 'start_lng', k.lng)
  FROM public.driver_trips t LEFT JOIN public.units u ON u.id = t.unit_id
  LEFT JOIN LATERAL (SELECT x.lat, x.lng FROM public.driver_track_points x WHERE x.driver_id = t.driver_id AND x.recorded_at BETWEEN t.started_at - interval '15 minutes' AND t.started_at + interval '30 minutes' ORDER BY x.recorded_at LIMIT 1) k ON true
  WHERE t.id = _trip AND t.driver_id = public.current_user_candidate_id()
$function$;
REVOKE ALL ON FUNCTION public.transport_my_ride_place(uuid) FROM public, anon; GRANT EXECUTE ON FUNCTION public.transport_my_ride_place(uuid) TO authenticated;
