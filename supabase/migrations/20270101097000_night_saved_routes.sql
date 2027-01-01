-- Night routes made by the control room (owner 1-Jan-2027).
--  * Saved routes (Route 1, 2, 3 ...): a name and client sites in order. Only the control room (Client requests = Edit) and admins change them.
--  * Automatic: every officer of the branch gets random nights each week, each night another saved route (few of their own sites, longest not checked first).
--  * An urgent visit sent while the officer is on the night route goes on top of it; the other sites move below.
--  * Sites not checked go to the same officer's next night, on top (urgent ones first).
ALTER TABLE public.night_route_settings ADD COLUMN IF NOT EXISTS nights_per_week integer NOT NULL DEFAULT 2 CHECK (nights_per_week BETWEEN 1 AND 7),
  ADD COLUMN IF NOT EXISTS approve_first boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.night_saved_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES public.branches(id), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  active boolean NOT NULL DEFAULT true, created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS night_saved_routes_name ON public.night_saved_routes(branch_id, lower(btrim(name))) WHERE active;
CREATE TABLE IF NOT EXISTS public.night_saved_route_sites (
  saved_id uuid NOT NULL REFERENCES public.night_saved_routes(id) ON DELETE CASCADE, unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  position integer NOT NULL, PRIMARY KEY (saved_id, unit_id));
CREATE TABLE IF NOT EXISTS public.night_weeks_made (branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE, week date NOT NULL, made_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (branch_id, week));
ALTER TABLE public.night_saved_routes ENABLE ROW LEVEL SECURITY; ALTER TABLE public.night_saved_route_sites ENABLE ROW LEVEL SECURITY; ALTER TABLE public.night_weeks_made ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.night_saved_routes, public.night_saved_route_sites, public.night_weeks_made FROM anon, authenticated;
DROP TRIGGER IF EXISTS zz_audit ON public.night_saved_routes;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.night_saved_routes FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Night routes');
ALTER TABLE public.night_routes ADD COLUMN IF NOT EXISTS saved_id uuid REFERENCES public.night_saved_routes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS edited boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS early_notice_at timestamptz;
ALTER TABLE public.night_route_stops ADD COLUMN IF NOT EXISTS request_id uuid REFERENCES public.field_visit_requests(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS carried_from date;
-- A site checked tonight can be needed again the same night (urgent call).
ALTER TABLE public.night_route_stops DROP CONSTRAINT IF EXISTS night_route_stops_route_id_unit_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS night_route_stops_open_once ON public.night_route_stops(route_id, unit_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS night_route_stops_request ON public.night_route_stops(request_id) WHERE request_id IS NOT NULL;

-- Who changes night routes: the control room. Operations managers and leadership see them.
CREATE OR REPLACE FUNCTION public.night_route_can_manage() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$ SELECT coalesce(public.deployment_can('edit'), false) $$;
CREATE OR REPLACE FUNCTION public.night_route_can_view() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(public.deployment_can('view'), false) OR (auth.uid() IS NOT NULL AND public.guard_absence_access_allowed() AND (public.is_admin_user()
    OR coalesce(public.current_user_role_key(), '') IN ('leadership','admin','super_admin','operations_manager','vp_operations','control_center_head'))) $$;
CREATE OR REPLACE FUNCTION public._night_manage_or_fail() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN IF NOT public.night_route_can_manage() THEN RAISE EXCEPTION 'Only the control room can change night routes.' USING ERRCODE = '42501'; END IF; END $$;
CREATE OR REPLACE FUNCTION public._night_view_or_fail() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN IF NOT public.night_route_can_view() THEN RAISE EXCEPTION 'You cannot see the night routes.' USING ERRCODE = '42501'; END IF; END $$;

-- The old nightly random circle is replaced by saved routes.
DROP FUNCTION IF EXISTS public.night_routes_make(uuid, date, boolean);
DROP FUNCTION IF EXISTS public._night_make(uuid, date);
DROP FUNCTION IF EXISTS public.night_route_change(uuid, uuid, uuid, uuid[]);
DROP FUNCTION IF EXISTS public._night_fill(uuid, integer);
DROP FUNCTION IF EXISTS public._night_pick(uuid, uuid, date);
DROP FUNCTION IF EXISTS public.night_route_settings_save(uuid, boolean, integer);
DROP FUNCTION IF EXISTS public.night_stop_proof(uuid, uuid, text, text, double precision, double precision, double precision);

-- Puts a saved route's sites under what is already on the night, up to the most sites for one night.
CREATE OR REPLACE FUNCTION public._night_add_saved(_route uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _base integer; _room integer;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route;
  SELECT greatest(coalesce(max(position), 0), 0), count(*) INTO _base, _room FROM public.night_route_stops WHERE route_id = _route;
  SELECT coalesce((SELECT stops_per_officer FROM public.night_route_settings WHERE branch_id = r.branch_id), 20) - _room INTO _room;
  INSERT INTO public.night_route_stops(route_id, unit_id, position)
  SELECT _route, x.unit_id, _base + row_number() OVER (ORDER BY x.position, x.unit_id) FROM public.night_saved_route_sites x JOIN public.units u ON u.id = x.unit_id AND u.status = 'active'
   WHERE x.saved_id = r.saved_id AND NOT EXISTS (SELECT 1 FROM public.night_route_stops s WHERE s.route_id = _route AND s.unit_id = x.unit_id)
   ORDER BY x.position, x.unit_id LIMIT greatest(_room, 0);
END $$;

-- One officer, one night, one saved route. A night that only holds left-over sites takes the route under them.
CREATE OR REPLACE FUNCTION public._night_assign(_saved uuid, _candidate uuid, _date date, _auto boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v public.night_saved_routes; _s public.night_route_settings; r public.night_routes; _id uuid; _who text;
BEGIN
  SELECT * INTO v FROM public.night_saved_routes WHERE id = _saved AND active;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Choose a night route'; END IF;
  SELECT * INTO _s FROM public.night_route_settings WHERE branch_id = v.branch_id;
  PERFORM pg_advisory_xact_lock(hashtext('night_route'), hashtext(v.branch_id::text || _date));
  SELECT full_name INTO _who FROM public.candidates WHERE id = _candidate AND role_key = 'field_officer' AND status = 'active';
  IF _who IS NULL THEN RAISE EXCEPTION 'Choose an active field officer'; END IF;
  IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = _date AND saved_id = _saved AND candidate_id <> _candidate) THEN
    RAISE EXCEPTION '% already goes to someone else on %', v.name, to_char(_date, 'DD Mon'); END IF;
  SELECT * INTO r FROM public.night_routes WHERE route_date = _date AND candidate_id = _candidate FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF r.saved_id IS NOT NULL OR r.status NOT IN ('draft','approved') THEN RAISE EXCEPTION '% already has a night route on %', _who, to_char(_date, 'DD Mon'); END IF;
    UPDATE public.night_routes SET saved_id = _saved, auto = _auto WHERE id = r.id;
    _id := r.id;
  ELSE
    INSERT INTO public.night_routes(branch_id, route_date, candidate_id, saved_id, auto, status, approved_at, approved_by, starts_at, ends_at, tell_at)
    VALUES (v.branch_id, _date, _candidate, _saved, _auto, CASE WHEN _auto AND _s.approve_first THEN 'draft' ELSE 'approved' END, CASE WHEN _auto AND _s.approve_first THEN NULL ELSE now() END, auth.uid(),
      (_date + _s.start_at) AT TIME ZONE 'Asia/Kolkata', (_date + CASE WHEN _s.end_at <= _s.start_at THEN 1 ELSE 0 END + _s.end_at) AT TIME ZONE 'Asia/Kolkata', (_date + _s.tell_at) AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO _id;
  END IF;
  PERFORM public._night_add_saved(_id);
  RETURN _id;
END $$;

-- Random nights of one week (Monday) for every officer of the branch, from tomorrow on. Never touches a night that is already there.
CREATE OR REPLACE FUNCTION public._night_plan_week(_branch uuid, _week date) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _s public.night_route_settings; _from date := greatest(_week, (now() AT TIME ZONE 'Asia/Kolkata')::date + 1); _to date := _week + 6; _share numeric; _due uuid[]; x record; _night date; _pick uuid; n integer := 0; k integer;
BEGIN
  SELECT * INTO _s FROM public.night_route_settings WHERE branch_id = _branch;
  IF _s.branch_id IS NULL OR _from > _to THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('night_week'), hashtext(_branch::text));
  -- A part of a week gets its share: with 2 nights a week, one day left means about 2 in 7 officers, not everybody.
  _share := _s.nights_per_week * (_to - _from + 1) / 7.0;
  FOR k IN 1 .. ceil(_share)::integer LOOP
    SELECT array_agg(o.candidate_id) INTO _due FROM (SELECT candidate_id FROM public._night_officers(_branch) ORDER BY random()
      LIMIT CASE WHEN k <= floor(_share) THEN NULL ELSE ceil((_share - floor(_share)) * (SELECT count(*) FROM public._night_officers(_branch))) END) o;
    FOR x IN SELECT d.cid FROM unnest(_due) d(cid) ORDER BY random() LOOP
      CONTINUE WHEN (SELECT count(*) FROM public.night_routes WHERE candidate_id = x.cid AND route_date BETWEEN _from AND _to AND saved_id IS NOT NULL) >= k;
      -- The night with the fewest officers, if possible not next to another night of the same officer.
      SELECT g::date INTO _night FROM generate_series(_from, _to, interval '1 day') g
       WHERE NOT EXISTS (SELECT 1 FROM public.night_routes r WHERE r.candidate_id = x.cid AND r.route_date = g::date AND (r.saved_id IS NOT NULL OR r.status NOT IN ('draft','approved')))
         AND EXISTS (SELECT 1 FROM public.night_saved_routes v JOIN public.night_saved_route_sites p ON p.saved_id = v.id WHERE v.branch_id = _branch AND v.active AND NOT EXISTS (SELECT 1 FROM public.night_routes r WHERE r.route_date = g::date AND r.saved_id = v.id))
       ORDER BY EXISTS (SELECT 1 FROM public.night_routes r WHERE r.candidate_id = x.cid AND r.route_date IN (g::date - 1, g::date + 1) AND (r.saved_id IS NOT NULL OR r.status NOT IN ('draft','approved'))),
         (SELECT count(*) FROM public.night_routes r WHERE r.branch_id = _branch AND r.route_date = g::date AND r.saved_id IS NOT NULL), random() LIMIT 1;
      CONTINUE WHEN _night IS NULL;
      SELECT v.id INTO _pick FROM public.night_saved_routes v
        CROSS JOIN LATERAL (SELECT count(*) all_sites, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.field_officer_scope f WHERE f.candidate_id = x.cid AND f.unit_id = p.unit_id)) own
          FROM public.night_saved_route_sites p JOIN public.units u ON u.id = p.unit_id AND u.status = 'active' WHERE p.saved_id = v.id) c
        LEFT JOIN LATERAL (SELECT max(r.route_date) d FROM public.night_routes r WHERE r.saved_id = v.id) l ON true
       WHERE v.branch_id = _branch AND v.active AND c.all_sites > 0 AND NOT EXISTS (SELECT 1 FROM public.night_routes r WHERE r.route_date = _night AND r.saved_id = v.id)
       ORDER BY (l.d IS NOT NULL AND l.d > _night - 7), c.own * 2 > c.all_sites, l.d NULLS FIRST, random() LIMIT 1;
      CONTINUE WHEN _pick IS NULL;
      PERFORM public._night_assign(_pick, x.cid, _night, true);
      n := n + 1;
    END LOOP;
  END LOOP;
  INSERT INTO public.night_weeks_made(branch_id, week) VALUES (_branch, _week) ON CONFLICT DO NOTHING;
  RETURN n;
END $$;

-- Sites not checked go to the same officer's next night, on top; urgent ones first.
CREATE OR REPLACE FUNCTION public._night_carry(_route uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _s public.night_route_settings; _next date; _id uuid; _n integer; _max integer;
BEGIN
  SELECT * INTO r FROM public.night_routes WHERE id = _route;
  CREATE TEMP TABLE IF NOT EXISTS _night_left(unit_id uuid, n integer, why text, urgent boolean, urgent_reason text, added_by uuid, request_id uuid, carried_from date) ON COMMIT DROP;
  DELETE FROM _night_left WHERE true;
  INSERT INTO _night_left SELECT s.unit_id, row_number() OVER (ORDER BY s.urgent DESC, s.carried_from NULLS LAST, s.position), s.why, s.urgent, s.urgent_reason, s.added_by, s.request_id, coalesce(s.carried_from, r.route_date)
    FROM public.night_route_stops s JOIN public.units u ON u.id = s.unit_id AND u.status = 'active'
   WHERE s.route_id = _route AND s.status = 'missed' AND NOT EXISTS (SELECT 1 FROM public.night_route_stops o JOIN public.night_routes q ON q.id = o.route_id WHERE q.route_date = r.route_date AND o.unit_id = s.unit_id AND o.status = 'done');
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = r.candidate_id AND role_key = 'field_officer' AND status = 'active') THEN
    PERFORM public._night_tell(_route, 'night_route:noanswer', _n || ' sites of a night route have no officer', 'The officer is no longer active. Give these sites to someone else.'); RETURN 0; END IF;
  SELECT * INTO _s FROM public.night_route_settings WHERE branch_id = r.branch_id;
  _next := greatest(r.route_date + 1, ((now() - interval '7 hours') AT TIME ZONE 'Asia/Kolkata')::date);
  SELECT id INTO _id FROM public.night_routes WHERE candidate_id = r.candidate_id AND route_date = _next AND status <> 'closed' FOR UPDATE;
  IF _id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE candidate_id = r.candidate_id AND route_date = _next) THEN _next := _next + 1; END IF;
    INSERT INTO public.night_routes(branch_id, route_date, candidate_id, status, auto, approved_at, starts_at, ends_at, tell_at)
    VALUES (r.branch_id, _next, r.candidate_id, CASE WHEN _s.approve_first THEN 'draft' ELSE 'approved' END, true, CASE WHEN _s.approve_first THEN NULL ELSE now() END,
      (_next + _s.start_at) AT TIME ZONE 'Asia/Kolkata', (_next + CASE WHEN _s.end_at <= _s.start_at THEN 1 ELSE 0 END + _s.end_at) AT TIME ZONE 'Asia/Kolkata', (_next + _s.tell_at) AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO _id;
  END IF;
  UPDATE public.night_route_stops SET position = position + _n WHERE route_id = _id AND status = 'pending';
  INSERT INTO public.night_route_stops(route_id, unit_id, position, why, urgent, urgent_reason, added_by, request_id, carried_from)
  SELECT _id, l.unit_id, l.n, l.why, l.urgent, l.urgent_reason, l.added_by, l.request_id, l.carried_from FROM _night_left l
  ON CONFLICT (route_id, unit_id) WHERE status = 'pending' DO UPDATE SET position = excluded.position, carried_from = excluded.carried_from, urgent = night_route_stops.urgent OR excluded.urgent,
    urgent_reason = coalesce(night_route_stops.urgent_reason, excluded.urgent_reason), request_id = coalesce(night_route_stops.request_id, excluded.request_id);
  -- Never more than one night can hold: new sites wait in their saved route, left-over ones stay.
  SELECT count(*) - _s.stops_per_officer INTO _max FROM public.night_route_stops WHERE route_id = _id AND status = 'pending';
  DELETE FROM public.night_route_stops WHERE id IN (SELECT id FROM public.night_route_stops WHERE route_id = _id AND status = 'pending' AND carried_from IS NULL AND NOT urgent ORDER BY position DESC LIMIT greatest(_max, 0));
  RETURN _n;
END $$;

-- What an officer's phone and the boards show.
DO $$ DECLARE f text; i integer; edits text[][] := ARRAY[
  ARRAY['_night_json', '''source'', s.full_name,', '''source'', s.full_name, ''route_name'', (SELECT v.name FROM public.night_saved_routes v WHERE v.id = r.saved_id),'],
  ARRAY['_night_json', '''mine'', st.added_by = auth.uid(),', '''mine'', st.added_by = auth.uid(), ''request_id'', st.request_id, ''carried_from'', st.carried_from,'],
  ARRAY['_night_close', '  SELECT full_name INTO _who FROM public.candidates WHERE id = r.candidate_id;', '  IF r.status IN (''sent'',''accepted'',''declined'') THEN PERFORM public._night_carry(_route); END IF;
  SELECT full_name INTO _who FROM public.candidates WHERE id = r.candidate_id;'],
  ARRAY['_night_send', 'NOT IN (''approved'',''sent'') THEN RETURN; END IF;', 'NOT IN (''approved'',''sent'') OR NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route) THEN RETURN; END IF;'],
  -- Tonight's route before the question about last night.
  ARRAY['my_night_route', 'ORDER BY r.reason_needed DESC, r.route_date LIMIT 1', 'ORDER BY r.reason_needed, r.route_date LIMIT 1'],
  ARRAY['night_route_history', 'WHEN public.night_route_can_manage() THEN', 'WHEN public.night_route_can_view() THEN'],
  ARRAY['night_route_urgent', 'OR public.night_route_can_manage())', 'OR public.night_route_can_view())'],
  ARRAY['night_route_urgent', '  SELECT status INTO _st FROM public.night_route_stops WHERE route_id = _route AND unit_id = _unit;
  IF _st = ''done'' THEN RAISE EXCEPTION ''This site was already checked tonight''; END IF;
', '  -- A site checked tonight can be needed again the same night.
'],
  ARRAY['night_route_urgent', 'VALUES (_route, _unit, 0, ''Urgent''', 'VALUES (_route, _unit, (SELECT least(0, min(position)) - 1 FROM public.night_route_stops WHERE route_id = _route), ''Urgent'''],
  ARRAY['night_route_urgent', 'ON CONFLICT (route_id, unit_id) DO UPDATE SET urgent = true, urgent_reason = excluded.urgent_reason, added_by = excluded.added_by, position = 0', 'ON CONFLICT (route_id, unit_id) WHERE status = ''pending'' DO UPDATE SET urgent = true, urgent_reason = excluded.urgent_reason, added_by = excluded.added_by, position = excluded.position'],
  ARRAY['visit_request_send', '  PERFORM set_config(''app.crm_deal'', '''', true);
', '  PERFORM set_config(''app.crm_deal'', '''', true);
  PERFORM public._night_take_request(_row); -- on the night route: this site goes on top of it
'],
  ARRAY['visit_request_answer', '  SELECT * INTO _v FROM public.field_visits WHERE candidate_id = _me', '  SELECT s.route_id INTO _new FROM public.night_route_stops s JOIN public.night_routes n ON n.id = s.route_id WHERE s.request_id = _id AND s.status = ''pending'' AND n.status = ''accepted'' LIMIT 1;
  IF _new IS NOT NULL THEN -- on the night route: no day plan, the site is first on the night list
    UPDATE public.field_visit_requests SET status = ''acknowledged'', acknowledged_at = now() WHERE id = _id;
    PERFORM public._visit_tell(_me, _q.unit_id, _id, ''field_visit:accepted'', coalesce(_name, ''Officer'') || '' accepted the visit to '' || public._visit_site(_q.unit_id), ''They are on the night route and go there first.'');
    RETURN jsonb_build_object(''plan_id'', NULL, ''waiting'', false, ''held'', NULL, ''night'', _new);
  END IF;

  SELECT * INTO _v FROM public.field_visits WHERE candidate_id = _me']];
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT pg_get_functiondef(p.oid) INTO STRICT f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = edits[i][1];
    CONTINUE WHEN position(edits[i][3] IN f) > 0;
    IF length(f) - length(replace(f, edits[i][2], '')) <> length(edits[i][2]) THEN RAISE EXCEPTION 'Text not found once in %: %', edits[i][1], edits[i][2]; END IF;
    EXECUTE replace(f, edits[i][2], edits[i][3]);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public._night_take_request(_q public.field_visit_requests) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _route uuid;
BEGIN
  IF _q.priority NOT IN ('emergency','high') THEN RETURN; END IF;
  SELECT id INTO _route FROM public.night_routes WHERE candidate_id = _q.candidate_id AND status = 'accepted' AND now() BETWEEN starts_at - interval '1 hour' AND ends_at ORDER BY route_date DESC LIMIT 1 FOR UPDATE;
  IF _route IS NULL THEN RETURN; END IF;
  INSERT INTO public.night_route_stops(route_id, unit_id, position, why, urgent, urgent_reason, added_by, request_id)
  VALUES (_route, _q.unit_id, (SELECT least(0, min(position)) - 1 FROM public.night_route_stops WHERE route_id = _route), 'Urgent', true, _q.reason, auth.uid(), _q.id)
  ON CONFLICT (route_id, unit_id) WHERE status = 'pending' DO UPDATE SET urgent = true, urgent_reason = excluded.urgent_reason, added_by = excluded.added_by, position = excluded.position, request_id = excluded.request_id;
END $$;
-- Declined or cancelled: off the top again. A site that was on the route anyway stays as the next one.
CREATE OR REPLACE FUNCTION public._night_drop_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  DELETE FROM public.night_route_stops s WHERE s.request_id = NEW.id AND s.status = 'pending' AND s.why = 'Urgent' AND s.carried_from IS NULL AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
  UPDATE public.night_route_stops SET urgent = false, urgent_reason = NULL, request_id = NULL WHERE request_id = NEW.id AND status = 'pending';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zy_night_drop_request ON public.field_visit_requests;
CREATE TRIGGER zy_night_drop_request AFTER UPDATE OF status ON public.field_visit_requests FOR EACH ROW WHEN (NEW.status IN ('declined','cancelled') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public._night_drop_request();

CREATE OR REPLACE FUNCTION public.night_stop_proof(_stop uuid, _place uuid, _photo text, _feedback text, _lat double precision, _lng double precision, _accuracy double precision, _sign text DEFAULT NULL, _met text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
  -- An urgent visit asked by the control room: first of all, and it needs the sign of the person met.
  IF s.request_id IS NULL AND EXISTS (SELECT 1 FROM public.night_route_stops x WHERE x.route_id = r.id AND x.status = 'pending' AND x.urgent AND x.request_id IS NOT NULL) THEN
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
END $$;

-- Change one night: the officer, the saved route, or the exact list in order. Checked sites always stay.
CREATE OR REPLACE FUNCTION public.night_route_change(_route uuid, _candidate uuid DEFAULT NULL, _saved uuid DEFAULT NULL, _units uuid[] DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes; _told boolean;
BEGIN
  PERFORM public._night_manage_or_fail();
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.id IS NULL OR r.status = 'closed' THEN RAISE EXCEPTION 'This night route is closed'; END IF;
  _told := r.status IN ('sent','accepted');
  IF _candidate IS NOT NULL AND _candidate <> r.candidate_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _candidate AND role_key = 'field_officer' AND status = 'active') THEN RAISE EXCEPTION 'Choose an active field officer'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'This officer already checked a site tonight'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = r.route_date AND candidate_id = _candidate) THEN RAISE EXCEPTION 'This officer already has a night route on that night'; END IF;
    UPDATE public.night_routes SET candidate_id = _candidate, auto = false, early_notice_at = NULL, status = CASE WHEN status = 'draft' THEN 'draft' ELSE 'approved' END, sent_at = NULL, rings = 0, answered_at = NULL, decline_reason = NULL WHERE id = _route;
    IF _told THEN PERFORM public.transport_notify(public.get_user_id_by_candidate(r.candidate_id), 'own_night_route', 'Your night route was given to someone else', 'You do not have to go tonight.', '/admin/field-dashboard', 'night_route', _route::text); END IF;
  END IF;
  IF _saved IS NOT NULL AND _saved IS DISTINCT FROM r.saved_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.night_saved_routes WHERE id = _saved AND active) THEN RAISE EXCEPTION 'Choose a night route'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = r.route_date AND saved_id = _saved AND id <> _route) THEN RAISE EXCEPTION 'This route already goes to someone else on that night'; END IF;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND NOT s.urgent AND s.carried_from IS NULL AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
    UPDATE public.night_routes SET saved_id = _saved, auto = false, edited = false WHERE id = _route;
    PERFORM public._night_add_saved(_route);
  END IF;
  IF _units IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM unnest(_units) x LEFT JOIN public.units u ON u.id = x AND u.status = 'active' WHERE u.id IS NULL) THEN RAISE EXCEPTION 'Choose active client sites'; END IF;
    IF cardinality(_units) = 0 AND NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'Keep at least one site'; END IF;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND s.unit_id <> ALL (_units);
    INSERT INTO public.night_route_stops(route_id, unit_id, position, why, added_by)
    SELECT _route, x.u, min(x.n), 'Added by the control room', auth.uid() FROM unnest(_units) WITH ORDINALITY x(u, n) GROUP BY x.u
    ON CONFLICT (route_id, unit_id) WHERE status = 'pending' DO UPDATE SET position = excluded.position;
    UPDATE public.night_routes SET edited = true, auto = false WHERE id = _route;
  END IF;
  -- Given late, or answered with no: the phone rings now.
  IF (SELECT status = 'approved' AND tell_at <= now() AND ends_at > now() FROM public.night_routes WHERE id = _route) THEN PERFORM public._night_send(_route); END IF;
  RETURN public._night_json(_route);
END $$;

CREATE OR REPLACE FUNCTION public.night_route_assign(_saved uuid, _candidate uuid, _dates date[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d date; _id uuid; n integer := 0; _tonight date := ((now() - interval '7 hours') AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM public._night_manage_or_fail();
  IF coalesce(cardinality(_dates), 0) = 0 THEN RAISE EXCEPTION 'Choose at least one night'; END IF;
  FOR d IN SELECT DISTINCT x FROM unnest(_dates) x ORDER BY 1 LOOP
    IF d < _tonight OR d > _tonight + 31 THEN RAISE EXCEPTION 'Choose tonight or one of the next 31 nights'; END IF;
    _id := public._night_assign(_saved, _candidate, d, false);
    IF NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _id) THEN RAISE EXCEPTION 'This route has no active client site. Add a site first.'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE id = _id AND ends_at <= now()) THEN RAISE EXCEPTION 'This night is over'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE id = _id AND status = 'approved' AND tell_at <= now()) THEN PERFORM public._night_send(_id); END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Takes a night away. Left-over and urgent sites stay with the officer.
CREATE OR REPLACE FUNCTION public.night_route_remove(_route uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.night_routes;
BEGIN
  PERFORM public._night_manage_or_fail();
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.id IS NULL OR r.status = 'closed' THEN RAISE EXCEPTION 'This night route is closed'; END IF;
  IF EXISTS (SELECT 1 FROM public.night_route_stops s WHERE s.route_id = _route AND (s.status = 'done' OR EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id))) THEN RAISE EXCEPTION 'This officer already checked a site tonight'; END IF;
  IF EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'pending' AND request_id IS NOT NULL) THEN RAISE EXCEPTION 'An urgent visit is on this route. Cancel the urgent visit first, or give the route to someone else.'; END IF;
  IF r.status IN ('sent','accepted') OR r.early_notice_at IS NOT NULL THEN PERFORM public.transport_notify(public.get_user_id_by_candidate(r.candidate_id), 'own_night_route', 'Your night route is cancelled', 'You do not have to go on ' || to_char(r.route_date, 'DD Mon') || '.', '/admin/field-dashboard', 'night_route', _route::text); END IF;
  DELETE FROM public.night_routes WHERE id = _route;
END $$;

-- New random nights for this and next week, from tomorrow. Nights set or changed by hand, and left-over sites, stay.
CREATE OR REPLACE FUNCTION public.night_weeks_shuffle(_branch uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; _week date := date_trunc('week', _today::timestamp)::date; n integer;
BEGIN
  PERFORM public._night_manage_or_fail();
  IF NOT EXISTS (SELECT 1 FROM public.night_saved_routes WHERE branch_id = _branch AND active) THEN RAISE EXCEPTION 'Make a night route first'; END IF;
  DELETE FROM public.night_route_stops s USING public.night_routes r WHERE r.id = s.route_id AND r.branch_id = _branch AND r.route_date > _today AND r.auto AND r.status IN ('draft','approved') AND s.carried_from IS NULL AND NOT s.urgent;
  DELETE FROM public.night_routes r WHERE r.branch_id = _branch AND r.route_date > _today AND r.auto AND r.status IN ('draft','approved') AND NOT EXISTS (SELECT 1 FROM public.night_route_stops s WHERE s.route_id = r.id);
  UPDATE public.night_routes r SET saved_id = NULL WHERE r.branch_id = _branch AND r.route_date > _today AND r.auto AND r.status IN ('draft','approved');
  n := public._night_plan_week(_branch, _week);
  RETURN n + public._night_plan_week(_branch, _week + 7);
END $$;

-- Make or change a saved route. Coming nights that were not told or changed by hand follow it.
CREATE OR REPLACE FUNCTION public.night_saved_route_save(_id uuid, _branch uuid, _name text, _units uuid[], _active boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _new uuid := _id; x record; _n text := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
BEGIN
  PERFORM public._night_manage_or_fail();
  IF length(_n) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'Give the route a name'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.night_route_settings WHERE branch_id = _branch) THEN RAISE EXCEPTION 'Night routes are not open for this branch'; END IF;
  IF EXISTS (SELECT 1 FROM public.night_saved_routes WHERE branch_id = _branch AND active AND coalesce(_active, true) AND lower(btrim(name)) = lower(_n) AND id IS DISTINCT FROM _id) THEN RAISE EXCEPTION 'There is already a route with this name'; END IF;
  IF coalesce(_active, true) AND coalesce(cardinality(_units), 0) = 0 THEN RAISE EXCEPTION 'Add at least one client site'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(_units) y LEFT JOIN public.units u ON u.id = y WHERE u.id IS NULL) THEN RAISE EXCEPTION 'Choose active client sites'; END IF;
  IF _id IS NULL THEN INSERT INTO public.night_saved_routes(branch_id, name, created_by, updated_by) VALUES (_branch, _n, auth.uid(), auth.uid()) RETURNING id INTO _new;
  ELSE UPDATE public.night_saved_routes SET name = _n, active = coalesce(_active, true), updated_by = auth.uid(), updated_at = now() WHERE id = _id AND branch_id = _branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Night route not found'; END IF; END IF;
  IF _units IS NOT NULL THEN
    DELETE FROM public.night_saved_route_sites WHERE saved_id = _new;
    INSERT INTO public.night_saved_route_sites(saved_id, unit_id, position) SELECT _new, y.u, min(y.n) FROM unnest(_units) WITH ORDINALITY y(u, n) GROUP BY y.u;
  END IF;
  FOR x IN SELECT id FROM public.night_routes WHERE saved_id = _new AND status IN ('draft','approved') AND NOT edited AND ends_at > now() LOOP
    DELETE FROM public.night_route_stops WHERE route_id = x.id AND status = 'pending' AND carried_from IS NULL AND NOT urgent;
    IF coalesce(_active, true) THEN PERFORM public._night_add_saved(x.id);
    ELSE UPDATE public.night_routes SET saved_id = NULL WHERE id = x.id; DELETE FROM public.night_routes r WHERE r.id = x.id AND NOT EXISTS (SELECT 1 FROM public.night_route_stops s WHERE s.route_id = r.id); END IF;
  END LOOP;
  RETURN _new;
END $$;

CREATE OR REPLACE FUNCTION public.night_route_settings_save(_branch uuid, _enabled boolean, _stops integer, _nights integer DEFAULT NULL, _approve boolean DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._night_manage_or_fail();
  IF _stops IS NULL OR _stops NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Choose 1 to 30 sites for one night'; END IF;
  IF _nights IS NOT NULL AND _nights NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'Choose 1 to 7 nights a week'; END IF;
  UPDATE public.night_route_settings SET enabled = coalesce(_enabled, enabled), stops_per_officer = _stops, nights_per_week = coalesce(_nights, nights_per_week), approve_first = coalesce(_approve, approve_first), updated_at = now(), updated_by = auth.uid() WHERE branch_id = _branch;
END $$;

-- One night with every site, photo and the live place.
CREATE OR REPLACE FUNCTION public.night_routes_board(_date date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._night_view_or_fail();
  RETURN jsonb_build_object('can_edit', public.night_route_can_manage(),
    'settings', (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('branch', b.name) ORDER BY b.name), '[]') FROM public.night_route_settings s JOIN public.branches b ON b.id = s.branch_id),
    'officers', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', c.id, 'name', c.full_name, 'branch_id', s.branch_id)), '[]') FROM public.night_route_settings s CROSS JOIN LATERAL public._night_officers(s.branch_id) o JOIN public.candidates c ON c.id = o.candidate_id),
    'saved', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'branch_id', v.branch_id) ORDER BY v.name), '[]') FROM public.night_saved_routes v WHERE v.active),
    'routes', (SELECT coalesce(jsonb_agg(public._night_json(r.id) ORDER BY c.full_name), '[]') FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id WHERE r.route_date = _date));
END $$;

-- Saved routes, the sites on no route, and the coming two weeks.
CREATE OR REPLACE FUNCTION public.night_plan_board() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _t date := ((now() - interval '7 hours') AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM public._night_view_or_fail();
  RETURN jsonb_build_object('can_edit', public.night_route_can_manage(), 'tonight', _t,
    'settings', (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('branch', b.name) ORDER BY b.name), '[]') FROM public.night_route_settings s JOIN public.branches b ON b.id = s.branch_id),
    'officers', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', c.id, 'name', c.full_name, 'code', c.employee_code, 'branch_id', s.branch_id)), '[]') FROM public.night_route_settings s CROSS JOIN LATERAL public._night_officers(s.branch_id) o JOIN public.candidates c ON c.id = o.candidate_id),
    'saved', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'branch_id', v.branch_id,
        'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'site', public._visit_site(u.id), 'code', u.code, 'active', u.status = 'active', 'pin', u.latitude IS NOT NULL OR EXISTS (SELECT 1 FROM public.unit_places p WHERE p.unit_id = u.id AND p.active)) ORDER BY x.position) FROM public.night_saved_route_sites x JOIN public.units u ON u.id = x.unit_id WHERE x.saved_id = v.id), '[]'),
        'last', (SELECT jsonb_build_object('date', r.route_date, 'officer', c.full_name, 'done', (SELECT count(*) FROM public.night_route_stops s WHERE s.route_id = r.id AND s.status = 'done'), 'all', (SELECT count(*) FROM public.night_route_stops s WHERE s.route_id = r.id))
           FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id WHERE r.saved_id = v.id AND r.status = 'closed' ORDER BY r.route_date DESC LIMIT 1))), '[]') FROM public.night_saved_routes v WHERE v.active),
    'loose', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'site', public._visit_site(u.id), 'code', u.code, 'address', u.client_address, 'branch_id', u.branch_id) ORDER BY u.name), '[]') FROM public.units u JOIN public.night_route_settings s ON s.branch_id = u.branch_id
       WHERE u.status = 'active' AND NOT coalesce(u.is_temporary, false) AND public.is_active_client_site(u.id) AND NOT EXISTS (SELECT 1 FROM public.night_saved_route_sites x JOIN public.night_saved_routes v ON v.id = x.saved_id AND v.active WHERE x.unit_id = u.id)),
    'nights', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'date', r.route_date, 'branch_id', r.branch_id, 'candidate_id', r.candidate_id, 'officer', c.full_name, 'saved_id', r.saved_id, 'route', v.name, 'status', r.status, 'auto', r.auto,
        'sites', (SELECT count(*) FROM public.night_route_stops s WHERE s.route_id = r.id), 'left_over', (SELECT count(*) FROM public.night_route_stops s WHERE s.route_id = r.id AND s.carried_from IS NOT NULL)) ORDER BY r.route_date, c.full_name), '[]')
       FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id LEFT JOIN public.night_saved_routes v ON v.id = r.saved_id WHERE r.route_date BETWEEN _t AND _t + 13));
END $$;

-- Every minute: plan the weeks, tell in the evening, ring at night, ring again, close in the morning.
CREATE OR REPLACE FUNCTION public.night_routes_tick() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; _now timestamp := now() AT TIME ZONE 'Asia/Kolkata'; _n integer; _any uuid; _w date;
BEGIN
  FOR x IN SELECT s.*, b.name FROM public.night_route_settings s JOIN public.branches b ON b.id = s.branch_id WHERE _now::time >= s.make_at LOOP
    IF x.enabled THEN
      FOR _w IN SELECT date_trunc('week', _now)::date + k FROM unnest(ARRAY[0, 7]) k WHERE EXISTS (SELECT 1 FROM public.night_saved_routes v WHERE v.branch_id = x.branch_id AND v.active)
          AND NOT EXISTS (SELECT 1 FROM public.night_weeks_made m WHERE m.branch_id = x.branch_id AND m.week = date_trunc('week', _now)::date + k) LOOP
        _n := public._night_plan_week(x.branch_id, _w);
        INSERT INTO public.night_weeks_made(branch_id, week) VALUES (x.branch_id, _w) ON CONFLICT DO NOTHING;
        SELECT id INTO _any FROM public.night_routes WHERE branch_id = x.branch_id AND route_date BETWEEN _w AND _w + 6 AND auto ORDER BY route_date LIMIT 1;
        IF _n > 0 THEN PERFORM public._night_tell(_any, 'night_route:approve', 'Night routes are ready: ' || initcap(x.name), _n || ' nights for the week of ' || to_char(_w, 'DD Mon') || CASE WHEN x.approve_first THEN '. Check and approve them.' ELSE '. You can change them before the night.' END); END IF;
      END LOOP;
    END IF;
    -- In the evening, without ringing: who goes tonight.
    FOR _any IN SELECT r.id FROM public.night_routes r WHERE r.branch_id = x.branch_id AND r.status = 'approved' AND r.early_notice_at IS NULL AND r.route_date = _now::date AND r.tell_at > now() LOOP
      UPDATE public.night_routes SET early_notice_at = now() WHERE id = _any;
      PERFORM public.transport_notify(public.get_user_id_by_candidate(r.candidate_id), 'own_night_route', 'You have a night route tonight',
          concat_ws(' · ', (SELECT v.name FROM public.night_saved_routes v WHERE v.id = r.saved_id), (SELECT count(*) || ' sites' FROM public.night_route_stops s WHERE s.route_id = r.id), to_char(r.starts_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || ' to ' || to_char(r.ends_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')),
          '/admin/field-sense/night-route?night=' || _any, 'night_route', _any::text) FROM public.night_routes r WHERE r.id = _any;
    END LOOP;
    IF date_trunc('minute', _now::time - (x.tell_at - interval '15 minutes')) = interval '0' THEN
      SELECT (array_agg(id))[1], count(*) INTO _any, _n FROM public.night_routes WHERE branch_id = x.branch_id AND route_date = _now::date AND status = 'draft';
      IF _n > 0 THEN PERFORM public._night_tell(_any, 'night_route:approve', 'Night route is not approved yet', _n || ' routes wait for approval. Officers are told at ' || to_char(x.tell_at, 'HH12:MI AM') || '.', true); END IF;
    END IF;
  END LOOP;
  FOR x IN SELECT id FROM public.night_routes WHERE status = 'approved' AND tell_at <= now() AND ends_at > now() LOOP PERFORM public._night_send(x.id); END LOOP;
  FOR x IN SELECT r.id, r.rings, c.full_name FROM public.night_routes r JOIN public.candidates c ON c.id = r.candidate_id WHERE r.status = 'sent' AND r.ends_at > now() AND r.last_ring_at <= now() - interval '5 minutes' AND r.rings <= 4 LOOP
    IF x.rings < 4 THEN PERFORM public._night_send(x.id);
    ELSE UPDATE public.night_routes SET rings = rings + 1 WHERE id = x.id;
      PERFORM public._night_tell(x.id, 'night_route:noanswer', x.full_name || ' did not answer the night route', 'Call them or give the route to someone else. Sites not checked move to their next night.', true); END IF;
  END LOOP;
  FOR x IN SELECT id FROM public.night_routes WHERE status <> 'closed' AND ends_at <= now() LOOP PERFORM public._night_close(x.id, NULL); END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname ~ '^(_night_|night_|my_night_)' LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC, anon, authenticated';
    IF f !~ '^_night_|night_routes_tick' THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO authenticated'; END IF;
  END LOOP; END $$;
NOTIFY pgrst, 'reload schema';
