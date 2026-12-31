-- Visit rules (owner 31-Dec): "Site visit" / "Client meeting", several places on one site, one client meeting per
-- site a week (operations managers: one in 2 weeks), guards posted to a place. Test: db/tests/visit-rules.test.py

-- ---------------------------------------------------------------- places of a site ("Gate 2")
-- A site without active rows keeps using its own pin (units.latitude / longitude, site_location_save).
CREATE TABLE IF NOT EXISTS public.unit_places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius_m integer CHECK (radius_m BETWEEN 25 AND 5000), -- empty = the site's distance
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE INDEX IF NOT EXISTS unit_places_unit_idx ON public.unit_places(unit_id) WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS unit_places_name_key ON public.unit_places(unit_id, lower(btrim(name))) WHERE active;
ALTER TABLE public.unit_places ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Signed in people read places" ON public.unit_places;
CREATE POLICY "Signed in people read places" ON public.unit_places FOR SELECT TO authenticated USING (public.guard_absence_access_allowed());
REVOKE ALL ON public.unit_places FROM anon, authenticated;
GRANT SELECT ON public.unit_places TO authenticated;

-- Where one person stands on a site. No row = anywhere on the site, as before.
CREATE TABLE IF NOT EXISTS public.person_site_places (
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  place_id uuid NOT NULL REFERENCES public.unit_places(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  PRIMARY KEY (candidate_id, unit_id)
);
ALTER TABLE public.person_site_places ENABLE ROW LEVEL SECURITY; -- only through the functions below
REVOKE ALL ON public.person_site_places FROM anon, authenticated;
ALTER TABLE public.duty_assignments ADD COLUMN IF NOT EXISTS place_id uuid REFERENCES public.unit_places(id) ON DELETE SET NULL;

-- The place this person must be at today: the accepted duty's place, else the standing one.
CREATE OR REPLACE FUNCTION public._person_place(_candidate uuid, _unit uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT x.id FROM public.unit_places x WHERE x.active AND x.unit_id = _unit AND x.id = coalesce(
    (SELECT d.place_id FROM public.duty_assignments d WHERE d.candidate_id = _candidate AND d.unit_id = _unit AND d.status = 'accepted' AND d.place_id IS NOT NULL
      AND (now() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN d.duty_date AND d.end_date ORDER BY d.duty_date DESC LIMIT 1),
    (SELECT s.place_id FROM public.person_site_places s WHERE s.candidate_id = _candidate AND s.unit_id = _unit))
$$;

-- The point to measure from: the given place, else the best of the site's places, else the site's own pin.
-- Empty when the site has no location at all.
CREATE OR REPLACE FUNCTION public._site_point(_unit uuid, _lat double precision, _lng double precision, _default integer, _place uuid DEFAULT NULL)
RETURNS TABLE(place_id uuid, name text, lat double precision, lng double precision, radius_m integer, dist double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH p AS (SELECT * FROM public.unit_places x WHERE x.unit_id = _unit AND x.active AND (_place IS NULL OR x.id = _place)),
  c AS (
    SELECT p.id, u.name || ' - ' || p.name AS name, p.latitude AS lat, p.longitude AS lng, coalesce(p.radius_m, public.site_radius_m(_unit, _default)) AS radius_m
      FROM p JOIN public.units u ON u.id = p.unit_id
    UNION ALL
    SELECT NULL, u.name, u.latitude::float8, u.longitude::float8, public.site_radius_m(_unit, _default)
      FROM public.units u WHERE u.id = _unit AND u.latitude IS NOT NULL AND u.longitude IS NOT NULL AND NOT EXISTS (SELECT 1 FROM p))
  SELECT c.*, public.geo_distance_m(_lat, _lng, c.lat, c.lng) FROM c
   ORDER BY public.geo_distance_m(_lat, _lng, c.lat, c.lng) - c.radius_m LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public._can_manage_places(_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(public.current_user_can_manage_attendance_location_rules(), false)
      OR (coalesce(public.current_user_role_key(), '') IN ('operations_manager','field_officer') AND coalesce(public.duty_can_assign_unit(_unit), false))
$$;
CREATE OR REPLACE FUNCTION public.can_manage_unit_places(_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$ SELECT auth.uid() IS NOT NULL AND public._can_manage_places(_unit) $$;

CREATE OR REPLACE FUNCTION public.unit_place_save(_unit uuid, _id uuid, _name text, _lat double precision, _lng double precision, _radius integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _r uuid; _u record;
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_places(_unit) THEN RAISE EXCEPTION 'You cannot change the locations of this site.' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(coalesce(_name, '')), '') IS NULL THEN RAISE EXCEPTION 'Give the location a name, for example Gate 2'; END IF;
  IF _lat IS NULL OR _lng IS NULL THEN RAISE EXCEPTION 'Mark the location on the map'; END IF;
  IF _id IS NULL THEN
    SELECT latitude, longitude INTO _u FROM public.units WHERE id = _unit;
    IF _u.latitude IS NULL OR _u.longitude IS NULL THEN
      UPDATE public.units SET latitude = _lat, longitude = _lng, coordinates_source = 'set_by_admin', coordinates_captured_at = now(), coordinates_captured_by = auth.uid() WHERE id = _unit;
    ELSIF lower(btrim(_name)) <> 'main location' AND NOT EXISTS (SELECT 1 FROM public.unit_places WHERE unit_id = _unit AND active)
       AND public.geo_distance_m(_lat, _lng, _u.latitude::float8, _u.longitude::float8) > 15 THEN
      -- The first extra location keeps the pin the site already had as its own location.
      INSERT INTO public.unit_places(unit_id, name, latitude, longitude, updated_by) VALUES (_unit, 'Main location', _u.latitude, _u.longitude, auth.uid());
    END IF;
    INSERT INTO public.unit_places(unit_id, name, latitude, longitude, radius_m, position, updated_by)
    VALUES (_unit, btrim(_name), _lat, _lng, _radius, (SELECT coalesce(max(p.position), 0) + 1 FROM public.unit_places p WHERE p.unit_id = _unit), auth.uid()) RETURNING id INTO _r;
  ELSE
    UPDATE public.unit_places SET name = btrim(_name), latitude = _lat, longitude = _lng, radius_m = _radius, updated_by = auth.uid()
     WHERE id = _id AND unit_id = _unit AND active RETURNING id INTO _r;
    IF _r IS NULL THEN RAISE EXCEPTION 'This location was removed'; END IF;
  END IF;
  RETURN _r;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'This site already has a location with that name';
END $$;

CREATE OR REPLACE FUNCTION public.unit_place_remove(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _unit uuid := (SELECT unit_id FROM public.unit_places WHERE id = _id);
BEGIN
  IF auth.uid() IS NULL OR _unit IS NULL OR NOT public._can_manage_places(_unit) THEN RAISE EXCEPTION 'You cannot change the locations of this site.' USING ERRCODE = '42501'; END IF;
  UPDATE public.unit_places SET active = false, updated_by = auth.uid() WHERE id = _id; -- kept: old visits show it
  DELETE FROM public.person_site_places WHERE place_id = _id;
END $$;

CREATE OR REPLACE FUNCTION public.site_people_places(_unit uuid)
RETURNS TABLE(candidate_id uuid, name text, code text, role text, place_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_places(_unit) THEN RAISE EXCEPTION 'You cannot see the people of this site.' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT c.id, c.full_name::text, c.employee_code::text, g.name::text, s.place_id
    FROM public.candidates c LEFT JOIN public.designations g ON g.id = c.designation_id
    LEFT JOIN public.person_site_places s ON s.candidate_id = c.id AND s.unit_id = _unit
   WHERE c.status = 'active' AND coalesce(c.is_enabled, true)
     AND (c.unit_id = _unit OR EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = _unit))
     AND coalesce(nullif(btrim(c.role_key), ''), 'guard') NOT IN ('field_officer','operations_manager')
   ORDER BY c.full_name LIMIT 500;
END $$;

CREATE OR REPLACE FUNCTION public.person_place_set(_candidate uuid, _unit uuid, _place uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public._can_manage_places(_unit) THEN RAISE EXCEPTION 'You cannot change where people stand on this site.' USING ERRCODE = '42501'; END IF;
  IF _place IS NULL THEN DELETE FROM public.person_site_places WHERE candidate_id = _candidate AND unit_id = _unit; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.unit_places WHERE id = _place AND unit_id = _unit AND active) THEN RAISE EXCEPTION 'Choose a location of this site'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND (c.unit_id = _unit OR EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = _unit))) THEN
    RAISE EXCEPTION 'This person is not posted to this site'; END IF;
  INSERT INTO public.person_site_places(candidate_id, unit_id, place_id, updated_by) VALUES (_candidate, _unit, _place, auth.uid())
  ON CONFLICT (candidate_id, unit_id) DO UPDATE SET place_id = excluded.place_id, updated_by = excluded.updated_by, updated_at = now();
END $$;

-- "Gate 2" on a duty that was just sent; the notice says it too.
CREATE OR REPLACE FUNCTION public.duty_assignment_set_place(_id uuid, _place uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d record; _name text;
BEGIN
  SELECT * INTO d FROM public.duty_assignments WHERE id = _id;
  IF d.id IS NULL OR auth.uid() IS NULL OR NOT coalesce(public.duty_can_assign_unit(d.unit_id), false) THEN RAISE EXCEPTION 'This duty is not yours to change.' USING ERRCODE = '42501'; END IF;
  SELECT name INTO _name FROM public.unit_places WHERE id = _place AND unit_id = d.unit_id AND active;
  IF _name IS NULL THEN RAISE EXCEPTION 'Choose a location of this site'; END IF;
  UPDATE public.duty_assignments SET place_id = _place WHERE id = _id;
  UPDATE public.notifications SET message = message || ' · ' || _name WHERE entity_type = 'duty_assignment' AND entity_id = _id::text AND type = 'duty_assigned';
END $$;

CREATE OR REPLACE FUNCTION public._my_places(_candidate uuid, _unit uuid, _default integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'latitude', p.latitude, 'longitude', p.longitude, 'radiusM', coalesce(p.radius_m, public.site_radius_m(_unit, _default))) ORDER BY p.position), '[]'::jsonb)
    FROM public.unit_places p WHERE p.unit_id = _unit AND p.active AND p.id = coalesce(public._person_place(_candidate, _unit), p.id)
$$;

-- ---------------------------------------------------------------- distance checks use the places
-- The current functions are changed in place, line by line, so other changes to them stay; stops if a line moved.
DO $patch$
DECLARE f text; o text; n text; d text; k integer; x jsonb;
BEGIN
  FOR x IN SELECT * FROM jsonb_array_elements($j$[
   {"f":"enforce_attendance_location_rule","r":[
     ["AND public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, x.latitude, x.longitude) <= public.site_radius_m(x.id, r.radius_m)",
      "AND EXISTS (SELECT 1 FROM public._site_point(x.id, NEW.check_in_lat, NEW.check_in_lng, r.radius_m, public._person_place(NEW.candidate_id, x.id)) sp WHERE sp.dist <= sp.radius_m)"],
     ["r.radius_m := public.site_radius_m(u.id, r.radius_m);\n  _dist := public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, u.latitude, u.longitude);",
      "SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(u.id, NEW.check_in_lat, NEW.check_in_lng, r.radius_m, public._person_place(NEW.candidate_id, u.id)) sp;"]]},
   {"f":"enforce_attendance_checkout_location_rule","r":[
     ["r.radius_m := public.site_radius_m(u.id, r.radius_m);\n  _dist := public.geo_distance_m(NEW.check_out_lat, NEW.check_out_lng, u.lat, u.lng);",
      "SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(u.id, NEW.check_out_lat, NEW.check_out_lng, r.radius_m, public._person_place(NEW.candidate_id, u.id)) sp;"]]},
   {"f":"_ot_duty_check_place","r":[
     ["lim := public.site_radius_m(_unit, r.radius_m);\n  m := public.geo_distance_m(_lat, _lng, u.latitude, u.longitude);",
      "SELECT sp.radius_m, sp.dist, sp.name INTO lim, m, u.name FROM public._site_point(_unit, _lat, _lng, r.radius_m, public._person_place(_me, _unit)) sp;"]]},
   {"f":"presence_check_respond","r":[
     ["r.radius_m := public.site_radius_m(c.unit_id, r.radius_m);\n  IF u.lat IS NOT NULL AND u.lng IS NOT NULL THEN\n    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);",
      "IF u.lat IS NULL OR u.lng IS NULL THEN r.radius_m := public.site_radius_m(c.unit_id, r.radius_m);\n  ELSE\n    SELECT sp.radius_m, sp.dist, sp.name INTO r.radius_m, _dist, u.name FROM public._site_point(c.unit_id, _lat, _lng, r.radius_m, public._person_place(c.candidate_id, c.unit_id)) sp;"]]},
   {"f":"_guards_moved_away","r":[
     ["AND public.geo_distance_m(p.last_lat::float8, p.last_lng::float8, u.latitude::float8, u.longitude::float8) > 100",
      "AND (SELECT sp.dist FROM public._site_point(p.unit_id, p.last_lat::float8, p.last_lng::float8, 300, public._person_place(p.candidate_id, p.unit_id)) sp) > 100"],
     ["SELECT k.recorded_at, d.dist, d.dist > _rad + least", "SELECT k.recorded_at, d.dist, d.dist > d.radius_m + least"],
     ["CROSS JOIN LATERAL (SELECT public.geo_distance_m(k.lat::float8, k.lng::float8, g.lat, g.lng) AS dist) d",
      "CROSS JOIN LATERAL public._site_point(g.unit_id, k.lat::float8, k.lng::float8, _rad, public._person_place(g.candidate_id, g.unit_id)) d"]]},
   {"f":"day_proofs","r":[
     ["'met', v.client_name, 'notes', v.visit_notes, 'next_step', v.next_step)",
      "'met', v.client_name, 'notes', v.visit_notes, 'next_step', v.next_step, 'reason', v.visit_reason, 'points', public._visit_points(v.id))"],
     ["'distance_m', CASE WHEN x.lat IS NOT NULL AND u.latitude IS NOT NULL THEN round(public.geo_distance_m(x.lat, x.lng, u.latitude::float8, u.longitude::float8)) END,\n      'radius_m', public.site_radius_m(x.unit_id, _rad)) ORDER BY x.at)",
      "'distance_m', round(sp.dist), 'radius_m', coalesce(sp.radius_m, public.site_radius_m(x.unit_id, _rad)),\n      'at_place', CASE WHEN sp.place_id IS NOT NULL THEN sp.name END) ORDER BY x.at)"],
     ["FROM x LEFT JOIN public.units u ON u.id = x.unit_id);",
      "FROM x LEFT JOIN public.units u ON u.id = x.unit_id\n      LEFT JOIN LATERAL public._site_point(x.unit_id, x.lat, x.lng, _rad, CASE WHEN x.kind <> 'visit' THEN public._person_place(_candidate, x.unit_id) END) sp ON x.lat IS NOT NULL);"]]},
   {"f":"my_attendance_location_rule","r":[
     ["'radiusM', public.site_radius_m(x.id, r.radius_m),",
      "'radiusM', public.site_radius_m(x.id, r.radius_m), 'places', public._my_places(_cid, x.id, r.radius_m),"]]}
  ]$j$::jsonb) LOOP
    f := x->>'f';
    IF to_regproc('public.' || f) IS NULL THEN RAISE WARNING 'visit rules: % is not here', f; CONTINUE; END IF;
    d := pg_get_functiondef(('public.' || f)::regproc);
    IF position('_site_point' in d) > 0 OR position('_my_places' in d) > 0 THEN CONTINUE; END IF; -- already done
    FOR k IN 0..jsonb_array_length(x->'r') - 1 LOOP
      o := x->'r'->k->>0; n := x->'r'->k->>1;
      IF (length(d) - length(replace(d, o, ''))) <> length(o) THEN RAISE EXCEPTION 'visit rules: % changed, cannot find: %', f, left(o, 80); END IF;
      d := replace(d, o, n);
    END LOOP;
    EXECUTE d;
  END LOOP;
END $patch$;

-- ---------------------------------------------------------------- one photo and review for every place
ALTER TABLE public.field_visits ADD COLUMN IF NOT EXISTS visit_reason text;
CREATE TABLE IF NOT EXISTS public.field_visit_points (
  visit_id uuid NOT NULL REFERENCES public.field_visits(id) ON DELETE CASCADE,
  place_id uuid NOT NULL REFERENCES public.unit_places(id),
  photo_path text NOT NULL, review text NOT NULL,
  lat double precision, lng double precision, accuracy double precision, distance_m integer,
  done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (visit_id, place_id)
);
ALTER TABLE public.field_visit_points ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read with the visit" ON public.field_visit_points;
CREATE POLICY "Read with the visit" ON public.field_visit_points FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.field_visits v WHERE v.id = visit_id)); -- the visit's own rules decide
REVOKE ALL ON public.field_visit_points FROM anon, authenticated;
GRANT SELECT ON public.field_visit_points TO authenticated;

CREATE OR REPLACE FUNCTION public._visit_points(_visit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('place', p.name, 'photo', x.photo_path, 'review', x.review, 'at', x.done_at, 'distance_m', x.distance_m) ORDER BY x.done_at), '[]'::jsonb)
    FROM public.field_visit_points x JOIN public.unit_places p ON p.id = x.place_id WHERE x.visit_id = _visit
$$;

CREATE OR REPLACE FUNCTION public.visit_point_done(_visit uuid, _place uuid, _photo text, _review text, _lat numeric, _lng numeric, _accuracy numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
  IF p.dist > p.radius_m + least(greatest(coalesce(_accuracy, 0), 0), 150) THEN
    RAISE EXCEPTION 'You are % m from %. Go within % m of it.', round(p.dist), p.name, p.radius_m; END IF;
  INSERT INTO public.field_visit_points(visit_id, place_id, photo_path, review, lat, lng, accuracy, distance_m)
  VALUES (_visit, _place, _photo, btrim(_review), _lat, _lng, _accuracy, round(p.dist))
  ON CONFLICT (visit_id, place_id) DO UPDATE SET photo_path = excluded.photo_path, review = excluded.review, lat = excluded.lat, lng = excluded.lng,
    accuracy = excluded.accuracy, distance_m = excluded.distance_m, done_at = now();
  RETURN jsonb_build_object('done', (SELECT count(*) FROM public.field_visit_points x JOIN public.unit_places u ON u.id = x.place_id AND u.active WHERE x.visit_id = _visit),
    'total', (SELECT count(*) FROM public.unit_places WHERE unit_id = v.unit_id AND active));
END $$;

DO $patch$
DECLARE d text := pg_get_functiondef('public.field_visit_proof_rules'::regproc); x text[];
BEGIN
  IF position('_site_point' in d) > 0 THEN RETURN; END IF;
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['    NEW.check_out_at := now();
', '    NEW.check_out_at := now();
    -- Several places on this site: each one needs its own photo and review (visit_point_done).
    IF (SELECT count(*) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active) > 1 THEN
      IF EXISTS (SELECT 1 FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active
                  AND NOT EXISTS (SELECT 1 FROM public.field_visit_points k WHERE k.visit_id = NEW.id AND k.place_id = p.id)) THEN
        RAISE EXCEPTION ''This site has % locations. Still to do: %.'', (SELECT count(*) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active),
          (SELECT string_agg(p.name, '', '' ORDER BY p.position) FROM public.unit_places p WHERE p.unit_id = NEW.unit_id AND p.active
            AND NOT EXISTS (SELECT 1 FROM public.field_visit_points k WHERE k.visit_id = NEW.id AND k.place_id = p.id)) USING ERRCODE = ''P0001'';
      END IF;
      NEW.client_photo_url := coalesce(NEW.client_photo_url, (SELECT k.photo_path FROM public.field_visit_points k WHERE k.visit_id = NEW.id ORDER BY k.done_at LIMIT 1));
      NEW.visit_notes := coalesce(nullif(btrim(NEW.visit_notes), ''''), (SELECT string_agg(p.name || '': '' || k.review, E''\n'' ORDER BY p.position)
        FROM public.field_visit_points k JOIN public.unit_places p ON p.id = k.place_id WHERE k.visit_id = NEW.id));
    END IF;
'],
    ['    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);
', '    SELECT sp.dist, sp.radius_m, sp.name INTO _dist, _radius, u.name FROM public._site_point(NEW.unit_id, _lat, _lng, _radius) sp;
']] LOOP
    IF (length(d) - length(replace(d, x[1], ''))) <> length(x[1]) THEN RAISE EXCEPTION 'visit rules: field_visit_proof_rules changed'; END IF;
    d := replace(d, x[1], x[2]);
  END LOOP;
  EXECUTE d;
END $patch$;

-- ---------------------------------------------------------------- client meetings that are due
-- Weeks are Monday to Sunday, India time. The night route puts sites that are due first.
-- An operations manager's own meetings do not stand in for the field officer's weekly one.
CREATE OR REPLACE FUNCTION public.client_meeting_status(_units uuid[])
RETURNS TABLE(unit_id uuid, last_meeting_at timestamptz, meetings_this_week integer, meetings_14_days integer, visits_30_days integer, due boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH w AS (SELECT date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS start_at),
  u AS (SELECT DISTINCT x AS id FROM unnest(_units) x
         WHERE auth.uid() IS NULL OR coalesce(public.current_user_can_view_radar(), false) OR coalesce(public.current_user_is_backoffice(), false)),
  v AS (SELECT f.unit_id, f.check_out_at, f.purpose, coalesce(c.role_key, '') = 'operations_manager' AS om
          FROM public.field_visits f JOIN u ON u.id = f.unit_id JOIN public.candidates c ON c.id = f.candidate_id
         WHERE f.check_out_at IS NOT NULL AND f.cancelled_at IS NULL)
  SELECT u.id, max(v.check_out_at) FILTER (WHERE v.purpose = 'client_meeting'),
    count(*) FILTER (WHERE v.purpose = 'client_meeting' AND NOT v.om AND v.check_out_at >= w.start_at)::int,
    count(*) FILTER (WHERE v.purpose = 'client_meeting' AND v.check_out_at > now() - interval '14 days')::int,
    count(*) FILTER (WHERE v.check_out_at > now() - interval '30 days')::int,
    count(*) FILTER (WHERE v.purpose = 'client_meeting' AND NOT v.om AND v.check_out_at >= w.start_at) = 0
    FROM u CROSS JOIN w LEFT JOIN v ON v.unit_id = u.id GROUP BY u.id, w.start_at
$$;

-- The sites one person looks after. Operations manager: own sites plus those of the officers who report to them.
CREATE OR REPLACE FUNCTION public._visit_units(_candidate uuid) RETURNS TABLE(unit_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT u.id FROM public.units u WHERE u.status = 'active' AND coalesce(u.is_billable, true) AND u.id IN (
    SELECT s.unit_id FROM public.field_officer_scope s WHERE s.candidate_id = _candidate
    UNION SELECT x.id FROM public.units x WHERE x.operations_manager_id = _candidate
    UNION SELECT s.unit_id FROM public.field_officer_scope s JOIN public.candidates c ON c.id = s.candidate_id
           WHERE c.reports_to = _candidate AND c.role_key = 'field_officer' AND c.status = 'active'
             AND (SELECT z.role_key FROM public.candidates z WHERE z.id = _candidate) = 'operations_manager')
$$;

-- One person's sites with their client meeting state; the ones that are due come first.
CREATE OR REPLACE FUNCTION public.my_client_meetings(_candidate uuid)
RETURNS TABLE(unit_id uuid, unit_name text, unit_code text, customer_name text, branch_name text, address text, latitude numeric, longitude numeric,
  last_meeting_at timestamptz, meetings integer, due boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _om boolean := coalesce((SELECT c.role_key FROM public.candidates c WHERE c.id = _candidate) = 'operations_manager', false);
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(_candidate = public.current_user_candidate_id() OR public.current_user_can_view_radar(), false) THEN
    RAISE EXCEPTION 'You cannot see this list.' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH m AS (SELECT f.unit_id AS uid, max(f.check_out_at) AS last_at,
      count(*) FILTER (WHERE f.check_out_at >= CASE WHEN _om THEN now() - interval '14 days' ELSE date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' END)::int AS n
      FROM public.field_visits f JOIN public.candidates c ON c.id = f.candidate_id
     WHERE f.purpose = 'client_meeting' AND f.check_out_at IS NOT NULL AND f.cancelled_at IS NULL
       AND CASE WHEN _om THEN f.candidate_id = _candidate ELSE coalesce(c.role_key, '') <> 'operations_manager' END GROUP BY 1)
  SELECT u.id, u.name::text, u.code::text, k.name::text, NULL::text, u.client_address::text, u.latitude::numeric, u.longitude::numeric, m.last_at, coalesce(m.n, 0), coalesce(m.n, 0) = 0
    FROM public._visit_units(_candidate) x JOIN public.units u ON u.id = x.unit_id LEFT JOIN public.customers k ON k.id = u.customer_id LEFT JOIN m ON m.uid = u.id
   ORDER BY coalesce(m.n, 0) = 0 DESC, m.last_at NULLS FIRST, u.name;
END $$;

-- Who has not met which clients (managers, leadership, control room).
CREATE OR REPLACE FUNCTION public._client_meetings_due(_from timestamptz, _to timestamptz)
RETURNS TABLE(candidate_id uuid, name text, code text, role_key text, mobile text, reports_to uuid, sites integer, due integer, due_sites jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH p AS (SELECT c.* FROM public.candidates c WHERE c.role_key IN ('field_officer','operations_manager') AND c.status = 'active' AND coalesce(c.is_enabled, true)),
  m AS MATERIALIZED (SELECT f.unit_id, f.candidate_id, f.check_out_at, coalesce(c.role_key, '') = 'operations_manager' AS om
          FROM public.field_visits f JOIN public.candidates c ON c.id = f.candidate_id
         WHERE f.purpose = 'client_meeting' AND f.check_out_at IS NOT NULL AND f.cancelled_at IS NULL),
  s AS (SELECT p.id, x.unit_id, max(m.check_out_at) AS last_at,
          coalesce(bool_or(m.check_out_at < _to AND m.check_out_at >= CASE WHEN p.role_key = 'operations_manager' THEN _to - interval '14 days' ELSE _from END), false) AS done
          FROM p CROSS JOIN LATERAL public._visit_units(p.id) x
          LEFT JOIN m ON m.unit_id = x.unit_id AND CASE WHEN p.role_key = 'operations_manager' THEN m.candidate_id = p.id ELSE NOT m.om END
         GROUP BY p.id, x.unit_id)
  SELECT p.id, p.full_name::text, p.employee_code::text, p.role_key::text, p.mobile::text, p.reports_to, count(*)::int, count(*) FILTER (WHERE NOT s.done)::int,
    coalesce(jsonb_agg(jsonb_build_object('unit_id', u.id, 'name', concat_ws(' - ', k.name, u.name), 'code', u.code, 'last', s.last_at) ORDER BY s.last_at NULLS FIRST, u.name) FILTER (WHERE NOT s.done), '[]'::jsonb)
    FROM s JOIN p ON p.id = s.id JOIN public.units u ON u.id = s.unit_id LEFT JOIN public.customers k ON k.id = u.customer_id
   GROUP BY p.id, p.full_name, p.employee_code, p.role_key, p.mobile, p.reports_to
$$;

CREATE OR REPLACE FUNCTION public.client_meetings_due_list()
RETURNS TABLE(candidate_id uuid, name text, code text, role_key text, mobile text, sites integer, due integer, due_sites jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _me uuid := public.current_user_candidate_id(); _own boolean := coalesce(public.current_user_role_key(), '') = 'operations_manager' AND NOT coalesce(public.is_admin_user(), false);
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.current_user_can_view_radar(), false) OR coalesce(public.current_user_role_key(), '') = 'field_officer' THEN
    RAISE EXCEPTION 'You cannot see this list.' USING ERRCODE = '42501'; END IF;
  -- An operations manager with officers sees those; one without sees everybody, as on Radar.
  _own := _own AND EXISTS (SELECT 1 FROM public.candidates c WHERE c.reports_to = _me AND c.role_key = 'field_officer' AND c.status = 'active');
  RETURN QUERY SELECT d.candidate_id, d.name, d.code, d.role_key, d.mobile, d.sites, d.due, d.due_sites
    FROM public._client_meetings_due(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata', now()) d
   WHERE d.due > 0 AND (NOT _own OR d.reports_to = _me) ORDER BY d.due DESC, d.name;
END $$;

-- One notice a day per person. Monday tells about the week that just ended.
CREATE OR REPLACE FUNCTION public.send_client_meeting_summary() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; _mon boolean := extract(isodow FROM (now() AT TIME ZONE 'Asia/Kolkata')::date) = 1;
  _start timestamptz; _end timestamptz; r record; _n integer := 0; _sites integer; _people integer; _top text; _uid uuid;
BEGIN
  _start := date_trunc('week', (_today - CASE WHEN _mon THEN 1 ELSE 0 END)::timestamp) AT TIME ZONE 'Asia/Kolkata';
  _end := CASE WHEN _mon THEN _start + interval '7 days' ELSE now() END;
  FOR r IN SELECT c.id, c.role_key FROM public.candidates c WHERE c.role_key IN ('operations_manager','leadership','control_center_head') AND c.status = 'active' AND coalesce(c.is_enabled, true) LOOP
    _uid := public.get_user_id_by_candidate(r.id);
    CONTINUE WHEN _uid IS NULL OR EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = _uid AND n.type = 'client_meeting:due' AND n.created_at > now() - interval '18 hours');
    SELECT sum(d.due), count(*), string_agg(d.name || ' (' || d.due || ')', ', ' ORDER BY d.k) FILTER (WHERE d.k <= 3) INTO _sites, _people, _top
      FROM (SELECT x.*, row_number() OVER (ORDER BY x.due DESC, x.name) k FROM public._client_meetings_due(_start, _end) x
             WHERE x.due > 0 AND x.role_key = 'field_officer' AND (r.role_key <> 'operations_manager' OR x.reports_to = r.id)) d;
    CONTINUE WHEN coalesce(_sites, 0) = 0;
    PERFORM public.transport_notify(_uid, 'client_meeting:due',
      _sites || CASE WHEN _sites = 1 THEN ' client' ELSE ' clients' END || ' had no client meeting ' || CASE WHEN _mon THEN 'last week' ELSE 'this week' END,
      _people || CASE WHEN _people = 1 THEN ' field officer: ' ELSE ' field officers: ' END || _top || CASE WHEN _people > 3 THEN ' and others' ELSE '' END,
      '/admin/field-sense', 'client_meeting', _today::text);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

REVOKE ALL ON FUNCTION public._person_place(uuid,uuid), public._site_point(uuid,double precision,double precision,integer,uuid), public._can_manage_places(uuid), public._my_places(uuid,uuid,integer),
  public._visit_points(uuid), public._visit_units(uuid), public._client_meetings_due(timestamptz,timestamptz), public.send_client_meeting_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_manage_unit_places(uuid), public.unit_place_save(uuid,uuid,text,double precision,double precision,integer), public.unit_place_remove(uuid), public.site_people_places(uuid), public.person_place_set(uuid,uuid,uuid),
  public.duty_assignment_set_place(uuid,uuid), public.visit_point_done(uuid,uuid,text,text,numeric,numeric,numeric), public.client_meeting_status(uuid[]), public.my_client_meetings(uuid), public.client_meetings_due_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_unit_places(uuid), public.unit_place_save(uuid,uuid,text,double precision,double precision,integer), public.unit_place_remove(uuid), public.site_people_places(uuid), public.person_place_set(uuid,uuid,uuid),
  public.duty_assignment_set_place(uuid,uuid), public.visit_point_done(uuid,uuid,text,text,numeric,numeric,numeric), public.client_meeting_status(uuid[]), public.my_client_meetings(uuid), public.client_meetings_due_list() TO authenticated;

-- ================= DATA CHANGE: operations managers start and end duty from anywhere (owner 31-Dec) =================
UPDATE public.attendance_location_policies SET mode = 'anywhere', updated_at = now() WHERE role_key = 'operations_manager' AND mode <> 'anywhere';
-- ================= CRON: daily client meeting summary, 10:00 India time =================
DO $cron$ BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('client-meeting-summary', '30 4 * * *', 'SELECT public.send_client_meeting_summary()');
  END IF;
END $cron$;
NOTIFY pgrst, 'reload schema';
