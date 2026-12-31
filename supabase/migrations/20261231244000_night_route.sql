-- Night route (owner 31-Dec): field officers check OTHER officers' sites at night (23:00-06:00). The list is made
-- every evening, the operations manager changes and approves it, the officer accepts on the phone at 22:45.
-- Needs 20261231241000 (unit_places, client_meeting_status).
CREATE TABLE IF NOT EXISTS public.night_route_settings (
  branch_id uuid PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  stops_per_officer integer NOT NULL DEFAULT 5 CHECK (stops_per_officer BETWEEN 1 AND 30),
  make_at time NOT NULL DEFAULT '18:00', tell_at time NOT NULL DEFAULT '22:45',
  start_at time NOT NULL DEFAULT '23:00', end_at time NOT NULL DEFAULT '06:00',
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
CREATE TABLE IF NOT EXISTS public.night_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id), route_date date NOT NULL,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  source_id uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','sent','accepted','declined','closed')),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, tell_at timestamptz NOT NULL,
  approved_by uuid, approved_at timestamptz, sent_at timestamptz, rings integer NOT NULL DEFAULT 0, last_ring_at timestamptz,
  answered_at timestamptz, decline_reason text, closed_at timestamptz, unfinished_reason text, reason_needed boolean NOT NULL DEFAULT false,
  last_lat double precision, last_lng double precision, last_accuracy double precision, last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (route_date, candidate_id));
CREATE TABLE IF NOT EXISTS public.night_route_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES public.night_routes(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id), position integer NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','missed')),
  why text, urgent boolean NOT NULL DEFAULT false, urgent_reason text, added_by uuid,
  done_at timestamptz, visit_id uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (route_id, unit_id));
CREATE TABLE IF NOT EXISTS public.night_route_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stop_id uuid NOT NULL REFERENCES public.night_route_stops(id) ON DELETE CASCADE,
  place_id uuid, place_name text, photo_path text NOT NULL, feedback text NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL, accuracy double precision, distance_m double precision,
  done_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS night_route_proofs_once ON public.night_route_proofs(stop_id, coalesce(place_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE TABLE IF NOT EXISTS public.night_route_trail (
  route_id uuid NOT NULL REFERENCES public.night_routes(id) ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now(),
  lat double precision NOT NULL, lng double precision NOT NULL, PRIMARY KEY (route_id, at));
CREATE INDEX IF NOT EXISTS night_route_stops_unit ON public.night_route_stops(unit_id, status);
CREATE INDEX IF NOT EXISTS night_routes_open ON public.night_routes(status, tell_at) WHERE status <> 'closed';
-- Everything goes through the functions below.
ALTER TABLE public.night_route_settings ENABLE ROW LEVEL SECURITY; ALTER TABLE public.night_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.night_route_stops ENABLE ROW LEVEL SECURITY; ALTER TABLE public.night_route_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.night_route_trail ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.night_route_settings, public.night_routes, public.night_route_stops, public.night_route_proofs, public.night_route_trail FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.night_route_can_manage() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND public.guard_absence_access_allowed() AND (public.is_admin_user()
    OR coalesce(public.current_user_role_key(), '') IN ('leadership','admin','super_admin','operations_manager','vp_operations','control_center_head')) $$;

-- Which branch an officer belongs to: where most of their sites are.
CREATE OR REPLACE FUNCTION public._night_officers(_branch uuid) RETURNS TABLE(candidate_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT x.cid FROM (SELECT f.candidate_id cid, mode() WITHIN GROUP (ORDER BY f.branch_id) b FROM public.field_officer_scope f
    JOIN public.candidates c ON c.id = f.candidate_id AND c.role_key = 'field_officer' AND c.status = 'active'
    JOIN public.units u ON u.id = f.unit_id AND u.status = 'active' WHERE f.branch_id IS NOT NULL GROUP BY 1) x WHERE x.b = _branch $$;

-- Sites of one officer in the order they need a check: left over from an earlier night, client meeting due with no visit, fewest visits.
CREATE OR REPLACE FUNCTION public._night_pick(_source uuid, _for uuid, _date date) RETURNS TABLE(unit_id uuid, why text, rank bigint) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH s AS (SELECT DISTINCT f.unit_id FROM public.field_officer_scope f JOIN public.units u ON u.id = f.unit_id AND u.status = 'active' AND coalesce(u.is_billable, true)
              WHERE f.candidate_id = _source AND NOT EXISTS (SELECT 1 FROM public.field_officer_scope o WHERE o.candidate_id = _for AND o.unit_id = f.unit_id)),
  m AS (SELECT * FROM public.client_meeting_status((SELECT array_agg(s.unit_id) FROM s))),
  n AS (SELECT s.unit_id, coalesce(m.meetings_this_week, 0) meets, coalesce(m.visits_30_days, 0) visits,
      (SELECT max(st.done_at) FROM public.night_route_stops st WHERE st.unit_id = s.unit_id AND st.status = 'done') last_night,
      (SELECT st.status = 'missed' FROM public.night_route_stops st JOIN public.night_routes r ON r.id = st.route_id
        WHERE st.unit_id = s.unit_id AND st.status IN ('missed','done') AND r.route_date BETWEEN _date - 7 AND _date - 1 ORDER BY r.route_date DESC, st.status LIMIT 1) left_over
    FROM s LEFT JOIN m ON m.unit_id = s.unit_id)
  SELECT n.unit_id, CASE WHEN n.left_over THEN 'Left over from an earlier night'
      WHEN n.visits = 0 THEN 'No visit in 30 days' WHEN n.meets = 0 THEN 'No client meeting this week' ELSE n.visits || ' visits in 30 days' END,
    row_number() OVER (ORDER BY coalesce(n.left_over, false) DESC, (n.visits > 0), (n.meets > 0), n.visits, n.last_night NULLS FIRST, random())
  FROM n $$;

CREATE OR REPLACE FUNCTION public._night_fill(_route uuid, _count integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _base integer;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route;
  SELECT coalesce(max(position), 0) INTO _base FROM public.night_route_stops WHERE route_id = _route;
  INSERT INTO public.night_route_stops(route_id, unit_id, position, why)
  SELECT _route, p.unit_id, _base + row_number() OVER (ORDER BY p.rank), p.why FROM public._night_pick(r.source_id, r.candidate_id, r.route_date) p
   WHERE NOT EXISTS (SELECT 1 FROM public.night_route_stops s JOIN public.night_routes o ON o.id = s.route_id WHERE o.route_date = r.route_date AND s.unit_id = p.unit_id)
   ORDER BY p.rank LIMIT greatest(_count, 0);
END $$;

CREATE OR REPLACE FUNCTION public._night_make(_branch uuid, _date date) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _s public.night_route_settings; _o uuid[]; _best uuid[]; _score integer; _low integer := NULL; i integer; n integer; _id uuid; _made integer := 0;
BEGIN
  SELECT * INTO _s FROM public.night_route_settings WHERE branch_id = _branch;
  IF _s.branch_id IS NULL THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('night_route'), hashtext(_branch::text || _date));
  IF EXISTS (SELECT 1 FROM public.night_routes WHERE branch_id = _branch AND route_date = _date) THEN RETURN 0; END IF;
  -- A random circle: everyone gets the next person's sites, so nobody gets their own. Of 30 tries keep the one with the fewest pairs of the last 3 nights.
  FOR i IN 1..30 LOOP
    SELECT array_agg(candidate_id ORDER BY random()) INTO _o FROM public._night_officers(_branch);
    n := coalesce(array_length(_o, 1), 0);
    IF n < 2 THEN RETURN 0; END IF;
    SELECT count(*) INTO _score FROM generate_series(1, n) k JOIN public.night_routes r
      ON r.candidate_id = _o[k] AND r.source_id = _o[k % n + 1] AND r.route_date BETWEEN _date - 3 AND _date - 1;
    IF _low IS NULL OR _score < _low THEN _low := _score; _best := _o; END IF;
    EXIT WHEN _low = 0;
  END LOOP;
  FOR i IN 1..n LOOP
    INSERT INTO public.night_routes(branch_id, route_date, candidate_id, source_id, starts_at, ends_at, tell_at)
    VALUES (_branch, _date, _best[i], _best[i % n + 1], (_date + _s.start_at) AT TIME ZONE 'Asia/Kolkata',
      (_date + CASE WHEN _s.end_at <= _s.start_at THEN 1 ELSE 0 END + _s.end_at) AT TIME ZONE 'Asia/Kolkata', (_date + _s.tell_at) AT TIME ZONE 'Asia/Kolkata')
    ON CONFLICT DO NOTHING RETURNING id INTO _id;
    IF _id IS NOT NULL THEN PERFORM public._night_fill(_id, _s.stops_per_officer); _made := _made + 1; END IF;
  END LOOP;
  RETURN _made;
END $$;

-- Operations managers, the officer's own manager and the control room.
CREATE OR REPLACE FUNCTION public._night_tell(_route uuid, _type text, _title text, _msg text, _ring boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; r public.night_routes; _link text;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route;
  _link := '/admin/field-sense/night-route?date=' || r.route_date || '&route=' || _route;
  FOR x IN SELECT DISTINCT public.get_user_id_by_candidate(c.id) uid FROM public.candidates c
      WHERE c.status = 'active' AND (c.role_key IN ('control_center_head','operations_manager') OR c.id = (SELECT reports_to FROM public.candidates WHERE id = r.candidate_id)) LOOP
    PERFORM public.transport_notify(x.uid, _type, _title, _msg, _link, 'night_route', _route::text);
    IF _ring THEN PERFORM public._transport_ring(x.uid, _title, _msg, _link); END IF;
  END LOOP;
EXCEPTION WHEN others THEN RAISE WARNING 'night notice: %', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION public._night_send(_route uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _user uuid; _n integer; _msg text;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.status NOT IN ('approved','sent') THEN RETURN; END IF;
  _user := public.get_user_id_by_candidate(r.candidate_id);
  SELECT count(*) INTO _n FROM public.night_route_stops WHERE route_id = _route;
  _msg := _n || ' sites, ' || to_char(r.starts_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || ' to ' || to_char(r.ends_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '. Please accept.';
  IF r.status = 'approved' THEN
    PERFORM public.transport_notify(_user, 'own_night_route', 'Night route is assigned to you', _msg, '/admin/field-sense/night-route?night=' || _route, 'night_route', _route::text);
  END IF;
  UPDATE public.night_routes SET status = 'sent', sent_at = coalesce(sent_at, now()), rings = rings + 1, last_ring_at = now() WHERE id = _route;
  PERFORM public._transport_ring(_user, 'Night route is assigned to you', _msg, '/admin/field-sense/night-route?night=' || _route);
END $$;

CREATE OR REPLACE FUNCTION public._night_close(_route uuid, _reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _left integer; _done integer; _who text;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.status = 'closed' THEN RETURN; END IF;
  UPDATE public.night_route_stops SET status = 'missed' WHERE route_id = _route AND status = 'pending';
  SELECT count(*) FILTER (WHERE status = 'missed'), count(*) FILTER (WHERE status = 'done') INTO _left, _done FROM public.night_route_stops WHERE route_id = _route;
  UPDATE public.night_routes SET status = 'closed', closed_at = now(), unfinished_reason = nullif(btrim(coalesce(_reason, '')), ''),
    reason_needed = _left > 0 AND r.status = 'accepted' AND nullif(btrim(coalesce(_reason, '')), '') IS NULL WHERE id = _route;
  SELECT full_name INTO _who FROM public.candidates WHERE id = r.candidate_id;
  IF r.status = 'accepted' THEN
    PERFORM public._night_tell(_route, 'night_route:closed', _who || ' finished the night route: ' || _done || ' of ' || (_done + _left) || ' sites',
      CASE WHEN _left = 0 THEN 'All sites checked.' WHEN _reason IS NULL THEN _left || ' sites move to the next night. Reason not given yet.' ELSE _left || ' sites move to the next night. Reason: ' || _reason END);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._night_json(_route uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT to_jsonb(r) - 'approved_by' || jsonb_build_object('officer', c.full_name, 'code', c.employee_code, 'mobile', c.mobile, 'source', s.full_name,
    'trail', coalesce((SELECT jsonb_agg(jsonb_build_array(t.lat, t.lng) ORDER BY t.at) FROM public.night_route_trail t WHERE t.route_id = r.id), '[]'),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'unit_id', st.unit_id, 'position', st.position, 'status', st.status, 'why', st.why, 'urgent', st.urgent, 'urgent_reason', st.urgent_reason, 'mine', st.added_by = auth.uid(),
        'done_at', st.done_at, 'site', public._visit_site(st.unit_id), 'code', u.code, 'address', u.client_address, 'lat', u.latitude, 'lng', u.longitude, 'radius_m', public.site_radius_m(u.id, 300),
        'places', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'lat', p.latitude, 'lng', p.longitude, 'radius_m', coalesce(p.radius_m, public.site_radius_m(u.id, 300))) ORDER BY p.position, p.name)
           FROM public.unit_places p WHERE p.unit_id = u.id AND p.active), '[]'),
        'proofs', coalesce((SELECT jsonb_agg(to_jsonb(q) - 'stop_id' ORDER BY q.done_at) FROM public.night_route_proofs q WHERE q.stop_id = st.id), '[]'))
        ORDER BY (st.status <> 'pending') DESC, CASE WHEN st.status <> 'pending' THEN st.done_at END, st.urgent DESC, st.position)
      FROM public.night_route_stops st JOIN public.units u ON u.id = st.unit_id WHERE st.route_id = r.id), '[]'))
  FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id LEFT JOIN public.candidates s ON s.id = r.source_id WHERE r.id = _route $$;

CREATE OR REPLACE FUNCTION public._night_manage_or_fail() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN IF NOT public.night_route_can_manage() THEN RAISE EXCEPTION 'Only operations and the control room can change night routes.' USING ERRCODE = '42501'; END IF; END $$;

CREATE OR REPLACE FUNCTION public.night_routes_board(_date date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._night_manage_or_fail();
  RETURN jsonb_build_object(
    'settings', (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('branch', b.name) ORDER BY b.name), '[]') FROM public.night_route_settings s JOIN public.branches b ON b.id = s.branch_id),
    'officers', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', c.id, 'name', c.full_name, 'branch_id', s.branch_id)), '[]') FROM public.night_route_settings s CROSS JOIN LATERAL public._night_officers(s.branch_id) o JOIN public.candidates c ON c.id = o.candidate_id),
    'routes', (SELECT coalesce(jsonb_agg(public._night_json(r.id) ORDER BY c.full_name), '[]') FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id WHERE r.route_date = _date));
END $$;

CREATE OR REPLACE FUNCTION public.night_route_settings_save(_branch uuid, _enabled boolean, _stops integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._night_manage_or_fail();
  IF _stops IS NULL OR _stops NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Choose 1 to 30 sites for each officer'; END IF;
  UPDATE public.night_route_settings SET enabled = coalesce(_enabled, enabled), stops_per_officer = _stops, updated_at = now(), updated_by = auth.uid() WHERE branch_id = _branch;
END $$;

-- Make tonight's list now, or make it again (only while nothing is approved).
CREATE OR REPLACE FUNCTION public.night_routes_make(_branch uuid, _date date, _again boolean DEFAULT false) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._night_manage_or_fail();
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 OR _date > (now() AT TIME ZONE 'Asia/Kolkata')::date + 7 THEN RAISE EXCEPTION 'Choose tonight or one of the next 7 nights'; END IF;
  IF _again THEN
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE branch_id = _branch AND route_date = _date AND status <> 'draft') THEN RAISE EXCEPTION 'Some routes are already approved. Change them one by one.'; END IF;
    DELETE FROM public.night_routes WHERE branch_id = _branch AND route_date = _date AND status = 'draft';
  END IF;
  RETURN public._night_make(_branch, _date);
END $$;

-- Change one route: the officer, whose sites, or the exact list in order. Finished sites always stay.
CREATE OR REPLACE FUNCTION public.night_route_change(_route uuid, _candidate uuid DEFAULT NULL, _source uuid DEFAULT NULL, _units uuid[] DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _n integer; _was uuid;
BEGIN
  PERFORM public._night_manage_or_fail();
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.id IS NULL OR r.status = 'closed' THEN RAISE EXCEPTION 'This night route is closed'; END IF;
  IF _candidate IS NOT NULL AND _candidate <> r.candidate_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _candidate AND role_key = 'field_officer' AND status = 'active') THEN RAISE EXCEPTION 'Choose an active field officer'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'This officer already checked a site tonight'; END IF;
    _was := r.candidate_id;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = r.route_date AND candidate_id = _candidate) THEN RAISE EXCEPTION 'This officer already has a night route. Add the sites to that route.'; END IF;
    UPDATE public.night_routes SET candidate_id = _candidate, status = CASE WHEN status = 'draft' THEN 'draft' ELSE 'approved' END, sent_at = NULL, rings = 0, answered_at = NULL, decline_reason = NULL WHERE id = _route;
    IF r.status IN ('sent','accepted') THEN
      PERFORM public.transport_notify(public.get_user_id_by_candidate(_was), 'own_night_route', 'Your night route was given to someone else', 'You do not have to go tonight.', '/admin/field-dashboard', 'night_route', _route::text);
    END IF;
  END IF;
  IF _source IS NOT NULL AND _source IS DISTINCT FROM r.source_id THEN
    IF _source = coalesce(_candidate, r.candidate_id) THEN RAISE EXCEPTION 'Officers check other officers'' sites at night, not their own'; END IF;
    SELECT count(*) INTO _n FROM public.night_route_stops WHERE route_id = _route AND status = 'pending' AND NOT urgent;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND NOT s.urgent AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
    UPDATE public.night_routes SET source_id = _source WHERE id = _route;
    PERFORM public._night_fill(_route, greatest(_n, 1));
  END IF;
  IF _units IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM unnest(_units) x LEFT JOIN public.units u ON u.id = x AND u.status = 'active' WHERE u.id IS NULL) THEN RAISE EXCEPTION 'Choose active client sites'; END IF;
    IF cardinality(_units) = 0 AND NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'Keep at least one site'; END IF;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND s.unit_id <> ALL (_units);
    INSERT INTO public.night_route_stops(route_id, unit_id, position, why, added_by)
    SELECT _route, x.u, x.n, 'Added by the manager', auth.uid() FROM unnest(_units) WITH ORDINALITY x(u, n)
    ON CONFLICT (route_id, unit_id) DO UPDATE SET position = excluded.position WHERE night_route_stops.status = 'pending';
  END IF;
  RETURN public._night_json(_route);
END $$;

CREATE OR REPLACE FUNCTION public.night_routes_approve(_routes uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; n integer := 0;
BEGIN
  PERFORM public._night_manage_or_fail();
  FOR x IN SELECT r.id, r.tell_at, r.ends_at FROM public.night_routes r WHERE r.id = ANY (_routes) AND r.status = 'draft' FOR UPDATE LOOP
    IF x.ends_at <= now() THEN RAISE EXCEPTION 'This night is over'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = x.id) THEN CONTINUE; END IF;
    UPDATE public.night_routes SET status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = x.id;
    IF x.tell_at <= now() THEN PERFORM public._night_send(x.id); END IF; -- approved late: tell the officer at once
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- The officer's own route: the one to answer or do, or a closed one that still needs a reason.
CREATE OR REPLACE FUNCTION public.my_night_route() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public._night_json(r.id) FROM public.night_routes r WHERE r.candidate_id = public.current_user_candidate_id()
    AND ((r.status IN ('sent','accepted') AND r.ends_at > now()) OR (r.reason_needed AND r.closed_at > now() - interval '3 days'))
   ORDER BY r.reason_needed DESC, r.route_date LIMIT 1 $$;

CREATE OR REPLACE FUNCTION public.night_route_history(_candidate uuid DEFAULT NULL, _limit integer DEFAULT 30) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(public._night_json(x.id) ORDER BY x.route_date DESC), '[]') FROM (SELECT r.id, r.route_date FROM public.night_routes r
    WHERE r.status = 'closed' AND r.answered_at IS NOT NULL AND r.candidate_id = coalesce(CASE WHEN public.night_route_can_manage() THEN _candidate END, public.current_user_candidate_id())
    ORDER BY r.route_date DESC LIMIT least(greatest(coalesce(_limit, 30), 1), 60)) x $$;

CREATE OR REPLACE FUNCTION public._night_mine(_route uuid, _status text) RETURNS public.night_routes LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes;
BEGIN
  IF NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Your access is on hold' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.night_routes WHERE id = _route AND candidate_id = public.current_user_candidate_id() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'This is not your night route' USING ERRCODE = '42501'; END IF;
  IF r.status <> _status THEN RAISE EXCEPTION 'This night route was already answered or closed'; END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.night_route_answer(_route uuid, _accept boolean, _reason text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _who text;
BEGIN
  r := public._night_mine(_route, 'sent');
  IF _accept IS NOT TRUE AND nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Tell your manager why you cannot go'; END IF;
  UPDATE public.night_routes SET status = CASE WHEN _accept THEN 'accepted' ELSE 'declined' END, answered_at = now(), decline_reason = CASE WHEN _accept THEN NULL ELSE btrim(_reason) END WHERE id = _route;
  SELECT full_name INTO _who FROM public.candidates WHERE id = r.candidate_id;
  IF _accept THEN PERFORM public._night_tell(_route, 'night_route:accepted', _who || ' accepted the night route', 'Starts at ' || to_char(r.starts_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '.');
  ELSE PERFORM public._night_tell(_route, 'night_route:declined', _who || ' cannot do the night route', 'Reason: ' || btrim(_reason) || '. Call them or give the route to someone else.', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.night_route_ping(_route uuid, _lat double precision, _lng double precision, _accuracy double precision) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes;
BEGIN
  r := public._night_mine(_route, 'accepted');
  IF _lat IS NULL OR _lng IS NULL OR abs(_lat) > 90 OR abs(_lng) > 180 OR now() NOT BETWEEN r.starts_at - interval '15 minutes' AND r.ends_at OR r.last_seen_at > now() - interval '8 seconds' THEN RETURN; END IF;
  UPDATE public.night_routes SET last_lat = _lat, last_lng = _lng, last_accuracy = _accuracy, last_seen_at = now() WHERE id = _route;
  IF coalesce(_accuracy, 0) <= 100 AND (r.last_lat IS NULL OR public.geo_distance_m(r.last_lat, r.last_lng, _lat, _lng) > 25) THEN
    INSERT INTO public.night_route_trail(route_id, lat, lng) VALUES (_route, _lat, _lng) ON CONFLICT DO NOTHING; END IF;
END $$;

-- One photo and feedback at one place of a site. The last place finishes the site and keeps it as a site visit in the history.
CREATE OR REPLACE FUNCTION public.night_stop_proof(_stop uuid, _place uuid, _photo text, _feedback text, _lat double precision, _lng double precision, _accuracy double precision) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s public.night_route_stops; r public.night_routes; u public.units; p public.unit_places; _tla double precision; _tln double precision; _rad integer; _d double precision; _left integer; _visit uuid; _day date; _name text; _first record;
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
  _rad := public.site_radius_m(u.id, 300); _tla := u.latitude; _tln := u.longitude; _name := u.name;
  IF EXISTS (SELECT 1 FROM public.unit_places WHERE unit_id = u.id AND active) THEN
    SELECT * INTO p FROM public.unit_places WHERE id = _place AND unit_id = u.id AND active;
    IF p.id IS NULL THEN RAISE EXCEPTION 'Choose the location at this site'; END IF;
    _tla := p.latitude; _tln := p.longitude; _rad := coalesce(p.radius_m, _rad); _name := p.name;
  ELSE _place := NULL; END IF;
  IF _tla IS NOT NULL AND _tln IS NOT NULL THEN
    _d := public.geo_distance_m(_lat, _lng, _tla, _tln);
    IF _d > _rad + least(greatest(coalesce(_accuracy, 0), 0), 150) THEN RAISE EXCEPTION 'You are % m from %. Go within % m to complete it.', round(_d), _name, _rad; END IF;
  ELSIF coalesce(_accuracy, 0) <= 100 AND _place IS NULL THEN
    PERFORM public.capture_unit_coordinates(u.id, _lat, _lng, 'night_route', auth.uid()); -- first check saves where the site is
  END IF;
  INSERT INTO public.night_route_proofs(stop_id, place_id, place_name, photo_path, feedback, lat, lng, accuracy, distance_m)
  VALUES (_stop, _place, CASE WHEN _place IS NOT NULL THEN _name END, _photo, btrim(_feedback), _lat, _lng, _accuracy, _d) ON CONFLICT DO NOTHING;
  SELECT count(*) INTO _left FROM public.unit_places x WHERE x.unit_id = u.id AND x.active AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs q WHERE q.stop_id = _stop AND q.place_id = x.id);
  IF _left = 0 THEN
    _day := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    SELECT min(q.done_at) t, (array_agg(q.photo_path ORDER BY q.done_at))[1] photo, string_agg(coalesce(q.place_name || ': ', '') || q.feedback, E'\n' ORDER BY q.done_at) notes INTO _first FROM public.night_route_proofs q WHERE q.stop_id = _stop;
    PERFORM set_config('app.night_route', 'on', true);
    INSERT INTO public.field_visits(candidate_id, unit_id, visit_date, visit_seq, purpose, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_out_at, check_out_lat, check_out_lng, check_out_accuracy, visit_notes, client_photo_url)
    VALUES (r.candidate_id, u.id, _day, (SELECT coalesce(max(visit_seq), 0) + 1 FROM public.field_visits WHERE candidate_id = r.candidate_id AND visit_date = _day), 'site_visit',
      _first.t, _lat, _lng, _accuracy, now(), _lat, _lng, _accuracy, 'Night route. ' || _first.notes, _first.photo) RETURNING id INTO _visit;
    PERFORM set_config('app.night_route', '', true);
    UPDATE public.night_route_stops SET status = 'done', done_at = now(), visit_id = _visit WHERE id = _stop;
    PERFORM public._night_tell(r.id, 'night_route:site', (SELECT full_name FROM public.candidates WHERE id = r.candidate_id) || ' checked ' || public._visit_site(u.id), 'Night route: ' ||
      (SELECT count(*) FILTER (WHERE status = 'done') || ' of ' || count(*) FROM public.night_route_stops WHERE route_id = r.id) || ' sites done. ' || btrim(_feedback));
  END IF;
  RETURN jsonb_build_object('left', _left, 'done', _left = 0);
END $$;

-- Urgent: goes to the top. Managers and the control room add it for an officer; the officer can add one after a call.
CREATE OR REPLACE FUNCTION public.night_route_urgent(_route uuid, _unit uuid, _reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _own boolean; _site text; _user uuid; _st text;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  _own := r.candidate_id = public.current_user_candidate_id();
  IF r.id IS NULL OR NOT (coalesce(_own, false) OR public.night_route_can_manage()) THEN RAISE EXCEPTION 'You cannot change this night route' USING ERRCODE = '42501'; END IF;
  IF r.status = 'closed' OR r.status = 'declined' OR (_own AND r.status <> 'accepted') THEN RAISE EXCEPTION 'This night route is not running'; END IF;
  IF nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Add what is urgent'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = _unit AND status = 'active') THEN RAISE EXCEPTION 'Choose an active client site'; END IF;
  SELECT status INTO _st FROM public.night_route_stops WHERE route_id = _route AND unit_id = _unit;
  IF _st = 'done' THEN RAISE EXCEPTION 'This site was already checked tonight'; END IF;
  INSERT INTO public.night_route_stops(route_id, unit_id, position, why, urgent, urgent_reason, added_by) VALUES (_route, _unit, 0, 'Urgent', true, btrim(_reason), auth.uid())
  ON CONFLICT (route_id, unit_id) DO UPDATE SET urgent = true, urgent_reason = excluded.urgent_reason, added_by = excluded.added_by, position = 0;
  _site := public._visit_site(_unit); _user := public.get_user_id_by_candidate(r.candidate_id);
  IF NOT _own AND r.status IN ('sent','accepted') THEN
    PERFORM public.transport_notify(_user, 'own_night_route', 'Urgent: go here first', _site || ' — ' || btrim(_reason), '/admin/field-sense/night-route?night=' || _route, 'night_route', _route::text);
    PERFORM public._transport_ring(_user, 'Urgent: go here first', _site || ' — ' || btrim(_reason), '/admin/field-sense/night-route?night=' || _route);
  END IF;
  PERFORM public._night_tell(_route, 'night_route:urgent', 'Urgent site on ' || (SELECT full_name FROM public.candidates WHERE id = r.candidate_id) || '''s night route', _site || ' — ' || btrim(_reason));
END $$;

CREATE OR REPLACE FUNCTION public.night_route_finish(_route uuid, _reason text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route AND candidate_id = public.current_user_candidate_id() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'This is not your night route' USING ERRCODE = '42501'; END IF;
  IF r.status = 'closed' AND r.reason_needed THEN
    IF _why IS NULL THEN RAISE EXCEPTION 'Tell why some sites were not checked'; END IF;
    UPDATE public.night_routes SET unfinished_reason = _why, reason_needed = false WHERE id = _route;
    PERFORM public._night_tell(_route, 'night_route:closed', (SELECT full_name FROM public.candidates WHERE id = r.candidate_id) || ' gave the reason for the unfinished night route', _why);
    RETURN;
  END IF;
  IF r.status <> 'accepted' THEN RAISE EXCEPTION 'This night route is not running'; END IF;
  IF _why IS NULL AND EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'pending') THEN RAISE EXCEPTION 'Tell why some sites were not checked'; END IF;
  PERFORM public._night_close(_route, _why);
END $$;

-- Every minute: make the list, remind to approve, tell the officers, ring again, close in the morning.
CREATE OR REPLACE FUNCTION public.night_routes_tick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; _now timestamp := now() AT TIME ZONE 'Asia/Kolkata'; _n integer; _any uuid;
BEGIN
  FOR x IN SELECT s.*, b.name FROM public.night_route_settings s JOIN public.branches b ON b.id = s.branch_id WHERE s.enabled AND _now::time >= s.make_at LOOP
    _n := public._night_make(x.branch_id, _now::date);
    IF _n > 0 THEN SELECT id INTO _any FROM public.night_routes WHERE branch_id = x.branch_id AND route_date = _now::date LIMIT 1;
      PERFORM public._night_tell(_any, 'night_route:approve', 'Approve tonight''s night route: ' || initcap(x.name), _n || ' officers. Check the list and approve it before ' || to_char(x.tell_at, 'HH12:MI AM') || '.'); END IF;
    IF date_trunc('minute', _now::time - (x.tell_at - interval '15 minutes')) = interval '0' THEN
      SELECT (array_agg(id))[1], count(*) INTO _any, _n FROM public.night_routes WHERE branch_id = x.branch_id AND route_date = _now::date AND status = 'draft';
      IF _n > 0 THEN PERFORM public._night_tell(_any, 'night_route:approve', 'Night route is not approved yet', _n || ' routes wait for approval. Officers are told at ' || to_char(x.tell_at, 'HH12:MI AM') || '.', true); END IF;
    END IF;
  END LOOP;
  FOR x IN SELECT id FROM public.night_routes WHERE status = 'approved' AND tell_at <= now() AND ends_at > now() LOOP PERFORM public._night_send(x.id); END LOOP;
  FOR x IN SELECT r.id, r.rings, c.full_name FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id WHERE r.status = 'sent' AND r.ends_at > now() AND r.last_ring_at <= now() - interval '5 minutes' AND r.rings <= 4 LOOP
    IF x.rings < 4 THEN PERFORM public._night_send(x.id);
    ELSE UPDATE public.night_routes SET rings = rings + 1 WHERE id = x.id;
      PERFORM public._night_tell(x.id, 'night_route:noanswer', x.full_name || ' did not answer the night route', 'Call them or give the route to someone else.', true); END IF;
  END LOOP;
  FOR x IN SELECT id FROM public.night_routes WHERE status <> 'closed' AND ends_at <= now() LOOP PERFORM public._night_close(x.id, NULL); END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(_night_|night_|my_night_)' LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC, anon, authenticated';
    IF f !~ '^_night_|night_routes_tick' THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO authenticated'; END IF;
  END LOOP; END $$;

-- A finished night check is written as a site visit; the daytime rules (duty started, one open visit) do not apply to it.
DO $$ DECLARE d text := pg_get_functiondef('public.field_visit_proof_rules()'::regprocedure); BEGIN
  IF position('app.night_route' in d) = 0 THEN
    d := regexp_replace(d, '\mBEGIN\M', E'BEGIN\n  IF current_setting(''app.night_route'', true) = ''on'' THEN RETURN NEW; END IF; -- night route: checked in night_stop_proof', '');
    EXECUTE d;
  END IF; END $$;

INSERT INTO public.night_route_settings(branch_id, enabled) SELECT id, true FROM public.branches WHERE upper(btrim(name)) = 'PUNE' ON CONFLICT DO NOTHING;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN PERFORM cron.schedule('night-routes-tick', '* * * * *', 'SELECT public.night_routes_tick()'); END IF; END $$;
NOTIFY pgrst, 'reload schema';
