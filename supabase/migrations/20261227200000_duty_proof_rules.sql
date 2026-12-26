-- Duty proof rules (owner 27-Dec): guards + field officers give a photo and position at start / end of duty,
-- guards are checked at random 3 times a shift, field officers finish each client visit at the site with a
-- photo and rating. Every rule is decided here, never only in the app. Radius can be set per site.
ALTER TABLE public.units ADD COLUMN IF NOT EXISTS geofence_radius_m integer
  CONSTRAINT units_geofence_radius_m_range CHECK (geofence_radius_m IS NULL OR geofence_radius_m BETWEEN 25 AND 5000);
ALTER TABLE public.attendance_location_policies
  ADD COLUMN IF NOT EXISTS visit_photo_required boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS visit_checkout_at_site boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.site_radius_m(_unit uuid, _default integer)
 RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT coalesce((SELECT u.geofence_radius_m FROM public.units u WHERE u.id = _unit), _default, 300) $$;

CREATE OR REPLACE FUNCTION public.attendance_location_rule_for(_candidate_id uuid)
 RETURNS TABLE(mode text, radius_m integer, capture_missing_coords boolean, require_selfie boolean, source text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH c AS (SELECT id, coalesce(nullif(btrim(role_key), ''), 'guard') AS role_key FROM public.candidates WHERE id = _candidate_id),
  p AS (SELECT p.* FROM public.attendance_location_policies p JOIN c ON p.role_key = c.role_key),
  o AS (SELECT o.* FROM public.attendance_location_overrides o WHERE o.candidate_id = _candidate_id)
  SELECT
    coalesce((SELECT o.mode FROM o), (SELECT p.mode FROM p),
      CASE WHEN (SELECT role_key FROM c) = 'field_officer' THEN 'anywhere'
           WHEN (SELECT role_key FROM c) = 'guard' OR (SELECT role_key FROM c) IS NULL THEN 'assigned_unit'
           ELSE 'home_unit' END),
    coalesce((SELECT p.radius_m FROM p), 300),
    coalesce((SELECT p.capture_missing_coords FROM p), true),
    coalesce((SELECT o.require_selfie FROM o), (SELECT p.require_selfie FROM p),
      CASE WHEN (SELECT role_key FROM c) IN ('field_officer', 'guard') OR (SELECT role_key FROM c) IS NULL THEN true ELSE false END),
    CASE WHEN EXISTS (SELECT 1 FROM o) THEN 'person' WHEN EXISTS (SELECT 1 FROM p) THEN 'role' ELSE 'default' END;
$function$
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

  r.radius_m := public.site_radius_m(u.id, r.radius_m);
  _dist := public.geo_distance_m(NEW.check_out_lat, NEW.check_out_lng, u.lat, u.lng);
  IF _dist > r.radius_m THEN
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
       AND public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, x.latitude, x.longitude) <= public.site_radius_m(x.id, r.radius_m)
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

  r.radius_m := public.site_radius_m(u.id, r.radius_m);
  _dist := public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, u.latitude, u.longitude);
  IF _dist > r.radius_m THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION public.my_attendance_location_rule()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cid uuid := public.current_user_candidate_id();
  r record;
BEGIN
  IF _cid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.attendance_location_rule_for(_cid);
  RETURN jsonb_build_object(
    'mode', r.mode, 'radius_m', r.radius_m, 'capture_missing_coords', r.capture_missing_coords,
    'require_selfie', r.require_selfie, 'source', r.source,
    'visit_photo_required', coalesce((SELECT p.visit_photo_required FROM public.attendance_location_policies p JOIN public.candidates c ON coalesce(nullif(btrim(c.role_key), ''), 'guard') = p.role_key WHERE c.id = _cid), true),
    'visit_checkout_at_site', coalesce((SELECT p.visit_checkout_at_site FROM public.attendance_location_policies p JOIN public.candidates c ON coalesce(nullif(btrim(c.role_key), ''), 'guard') = p.role_key WHERE c.id = _cid), true),
    'shift_start', (SELECT to_char(p.shift_start, 'HH24:MI') FROM public.attendance_location_policies p JOIN public.candidates c ON coalesce(nullif(btrim(c.role_key), ''), 'guard') = p.role_key WHERE c.id = _cid),
    'shift_end', (SELECT to_char(p.shift_end, 'HH24:MI') FROM public.attendance_location_policies p JOIN public.candidates c ON coalesce(nullif(btrim(c.role_key), ''), 'guard') = p.role_key WHERE c.id = _cid),
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'latitude', x.latitude,
                        'longitude', x.longitude, 'isPrimary', x.is_primary, 'radiusM', public.site_radius_m(x.id, r.radius_m),
                        'onOfficeNetwork', (public.office_network_person(_cid) AND coalesce(public.ip_on_office_network(public.request_client_ip(), x.id), false))))
                       FROM public.attendance_location_units_for(_cid, r.mode) x), '[]'::jsonb));
END $function$
;
CREATE OR REPLACE FUNCTION public.presence_check_person_applies(_candidate uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.candidates c
    WHERE c.id = _candidate
      AND c.status IN ('active', 'approved') AND c.is_enabled IS TRUE
      AND NOT public.self_attendance_is_office_role(c.role_key)
      AND coalesce((SELECT r.mode FROM public.attendance_location_rule_for(c.id) r LIMIT 1), 'assigned_unit') <> 'anywhere');
$function$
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
  r.radius_m := public.site_radius_m(c.unit_id, r.radius_m);
  IF u.lat IS NOT NULL AND u.lng IS NOT NULL THEN
    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);
    _within := _dist <= r.radius_m;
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

-- 1. Own duty record: server clock, compulsory photo, no edits afterwards.
CREATE OR REPLACE FUNCTION public.own_photo_exists(_bucket text, _path text, _candidate uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT nullif(btrim(coalesce(_path, '')), '') IS NOT NULL
        AND split_part(_path, '/', 1) = _candidate::text
        AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = _bucket AND o.name = _path) $$;

CREATE OR REPLACE FUNCTION public.self_punch_proof_rules()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _photo_needed boolean;
  _start boolean;
  _end boolean;
BEGIN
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
    NEW.punch_date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    -- Starting twice on one day keeps the first record (the app saves with "insert or update").
    IF EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = NEW.candidate_id
                AND p.punch_date = NEW.punch_date AND p.check_in_at IS NOT NULL) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NOT coalesce(_start, false) AND NOT coalesce(_end, false) THEN RETURN NEW; END IF;

  SELECT r.require_selfie INTO _photo_needed FROM public.attendance_location_rule_for(NEW.candidate_id) r;
  IF _start THEN
    NEW.check_in_at := now(); -- the phone's clock is never trusted
    IF coalesce(_photo_needed, true) AND NOT public.own_photo_exists('attendance-selfies', NEW.check_in_photo_path, NEW.candidate_id) THEN
      RAISE EXCEPTION 'A face photo is required to start duty. Take the photo and try again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF _end THEN
    NEW.check_out_at := now();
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
END $$;
DROP TRIGGER IF EXISTS a00_self_punch_proof_rules ON public.self_attendance_punches;
CREATE TRIGGER a00_self_punch_proof_rules BEFORE INSERT OR UPDATE ON public.self_attendance_punches
  FOR EACH ROW EXECUTE FUNCTION public.self_punch_proof_rules();

-- 2. Own client visits: at the site, on duty, server clock, photo + rating to finish, kept as saved.
CREATE OR REPLACE FUNCTION public.field_visit_proof_rules()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _me uuid := public.current_user_candidate_id();
  _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _photo boolean; _at_site boolean; _radius integer; _start boolean; _finish boolean;
  _lat double precision; _lng double precision; _acc double precision; _dist double precision; _limit double precision;
  u record;
BEGIN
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
    NEW.candidate_id := OLD.candidate_id; NEW.unit_id := OLD.unit_id; NEW.visit_date := OLD.visit_date;
    NEW.visit_seq := OLD.visit_seq; NEW.check_in_at := OLD.check_in_at; NEW.check_in_lat := OLD.check_in_lat;
    NEW.check_in_lng := OLD.check_in_lng; NEW.check_in_accuracy := OLD.check_in_accuracy;
    NEW.distance_from_prev_m := OLD.distance_from_prev_m;
    _start := false;
  ELSE
    _start := true;
    NEW.check_out_at := NULL;
  END IF;
  _finish := TG_OP = 'UPDATE' AND NEW.check_out_at IS NOT NULL;
  IF NOT _start AND NOT _finish THEN RETURN NEW; END IF;

  SELECT p.visit_photo_required, p.visit_checkout_at_site, p.radius_m INTO _photo, _at_site, _radius
    FROM public.attendance_location_policies p JOIN public.candidates c
      ON p.role_key = coalesce(nullif(btrim(c.role_key), ''), 'guard') WHERE c.id = _me;
  SELECT x.id, x.name, x.latitude::double precision lat, x.longitude::double precision lng INTO u
    FROM public.units x WHERE x.id = NEW.unit_id;
  _radius := public.site_radius_m(NEW.unit_id, coalesce(_radius, 300));

  IF _start THEN
    NEW.check_in_at := now(); NEW.visit_date := _today;
    IF NOT EXISTS (SELECT 1 FROM public.self_attendance_punches p WHERE p.candidate_id = _me AND p.check_in_at IS NOT NULL
                    AND p.check_out_at IS NULL AND p.punch_date >= _today - 1) THEN
      RAISE EXCEPTION 'Start duty first, then check in at the client.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.field_visits v WHERE v.candidate_id = _me AND v.visit_date = _today AND v.check_out_at IS NULL) THEN
      RAISE EXCEPTION 'Finish your open client visit first.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_in_lat; _lng := NEW.check_in_lng; _acc := NEW.check_in_accuracy;
  ELSE
    NEW.check_out_at := now();
    IF NEW.customer_rating IS NULL OR nullif(btrim(coalesce(NEW.visit_notes, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Add the rating and what happened to finish the visit.' USING ERRCODE = 'P0001';
    END IF;
    IF coalesce(_photo, true) AND NOT public.own_photo_exists('field-visit-proofs', NEW.client_photo_url, _me) THEN
      RAISE EXCEPTION 'A photo at the site is required to finish the visit.' USING ERRCODE = 'P0001';
    END IF;
    _lat := NEW.check_out_lat; _lng := NEW.check_out_lng; _acc := NEW.check_out_accuracy;
  END IF;

  IF _lat IS NULL OR _lng IS NULL THEN
    RAISE EXCEPTION 'Location is required. Turn on GPS and try again.' USING ERRCODE = 'P0001';
  END IF;
  IF u.lat IS NOT NULL AND u.lng IS NOT NULL AND (_start OR coalesce(_at_site, true)) THEN
    _dist := public.geo_distance_m(_lat, _lng, u.lat, u.lng);
    _limit := _radius + least(greatest(coalesce(_acc, 0), 0), 150); -- same allowance the app shows
    IF _dist > _limit THEN
      RAISE EXCEPTION 'You are % m from %. % within % m of the site.', round(_dist), u.name,
        CASE WHEN _start THEN 'Check in' ELSE 'Finish the visit' END, _radius USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE public.field_visits ADD COLUMN IF NOT EXISTS check_out_accuracy numeric;
ALTER TABLE public.field_visits ADD COLUMN IF NOT EXISTS check_out_place text;
DROP TRIGGER IF EXISTS a00_field_visit_proof_rules ON public.field_visits;
CREATE TRIGGER a00_field_visit_proof_rules BEFORE INSERT OR UPDATE OR DELETE ON public.field_visits
  FOR EACH ROW EXECUTE FUNCTION public.field_visit_proof_rules();

-- Sent visit photos are evidence: never replaced, removable only while no visit uses them; Radar viewers may open them.
DROP POLICY IF EXISTS "FO update own visit proofs" ON storage.objects;
DROP POLICY IF EXISTS "FO delete own visit proofs" ON storage.objects;
CREATE POLICY "FO delete own visit proofs" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'field-visit-proofs' AND (storage.foldername(name))[1] = (public.current_user_candidate_id())::text
         AND NOT EXISTS (SELECT 1 FROM public.field_visits v WHERE v.client_photo_url = objects.name OR v.client_signature_url = objects.name));

-- 3. A visit only pins a site that has no location yet when the position is precise.
CREATE OR REPLACE FUNCTION public.capture_unit_coords_from_visit()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.unit_id IS NOT NULL AND NEW.check_in_lat IS NOT NULL AND NEW.check_in_lng IS NOT NULL AND coalesce(NEW.check_in_accuracy, 0) <= 100 THEN
    PERFORM public.capture_unit_coordinates(NEW.unit_id, NEW.check_in_lat, NEW.check_in_lng, 'client_visit', auth.uid());
  END IF;
  RETURN NEW;
END $$;

-- 4. Site locations: one list, one save.
CREATE OR REPLACE FUNCTION public.site_locations_list(_search text DEFAULT '', _filter text DEFAULT 'all', _page integer DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (public.current_user_can_manage_attendance_location_rules() OR public.current_user_can_view_radar()) THEN
    RAISE EXCEPTION 'You do not have access to site locations.' USING ERRCODE = '42501';
  END IF;
  RETURN (WITH s AS MATERIALIZED (
    SELECT u.id, u.code, u.name, u.alias_name, u.latitude::double precision lat, u.longitude::double precision lng,
      u.geofence_radius_m radius_m, u.coordinates_source source, u.coordinates_captured_at captured_at,
      CASE WHEN u.latitude IS NULL OR u.longitude IS NULL THEN 'missing'
           WHEN u.coordinates_source IN ('self_attendance', 'client_visit', 'field_officer_visit', 'alertcheckin_punches') THEN 'auto' ELSE 'set' END state,
      (SELECT count(*) FROM public.candidate_units cu JOIN public.candidates c ON c.id = cu.candidate_id
        WHERE cu.unit_id = u.id AND c.status = 'active' AND c.is_enabled) people
    FROM public.units u WHERE u.status = 'active'),
  f AS MATERIALIZED (SELECT * FROM s WHERE (_filter = 'all' OR state = _filter OR (_filter = 'radius' AND radius_m IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM regexp_split_to_table(btrim(coalesce(_search, '')), '\s+') w
                     WHERE w <> '' AND concat_ws(' ', s.code, s.name, s.alias_name) NOT ILIKE '%' || w || '%')),
  r AS (SELECT * FROM f ORDER BY (lower(code) = lower(btrim(coalesce(_search, '')))) DESC, name, id LIMIT 20 OFFSET greatest(_page, 0) * 20)
  SELECT jsonb_build_object('total', (SELECT count(*) FROM f),
    'counts', (SELECT jsonb_build_object('all', count(*), 'missing', count(*) FILTER (WHERE state = 'missing'),
      'auto', count(*) FILTER (WHERE state = 'auto'), 'set', count(*) FILTER (WHERE state = 'set'), 'radius', count(radius_m)) FROM s),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM r), '[]'::jsonb)));
END $$;

CREATE OR REPLACE FUNCTION public.site_location_save(_unit uuid, _lat double precision, _lng double precision, _radius integer)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_can_manage_attendance_location_rules() THEN
    RAISE EXCEPTION 'You do not have permission to change site locations.' USING ERRCODE = '42501';
  END IF;
  IF (_lat IS NULL) <> (_lng IS NULL) OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Enter both latitude and longitude, or leave both empty.' USING ERRCODE = 'P0001';
  END IF;
  IF _radius IS NOT NULL AND _radius NOT BETWEEN 25 AND 5000 THEN
    RAISE EXCEPTION 'Use a distance from 25 to 5000 m.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.units SET latitude = _lat, longitude = _lng, geofence_radius_m = _radius,
    coordinates_source = CASE WHEN _lat IS NULL THEN NULL ELSE 'set_by_admin' END,
    coordinates_captured_at = CASE WHEN _lat IS NULL THEN NULL ELSE now() END,
    coordinates_captured_by = CASE WHEN _lat IS NULL THEN NULL ELSE auth.uid() END
  WHERE id = _unit;
  IF NOT FOUND THEN RAISE EXCEPTION 'Site not found.' USING ERRCODE = 'P0001'; END IF;
END $$;

-- Radar managers (not field staff themselves) may open everyone's photos.
CREATE OR REPLACE FUNCTION public.current_user_reviews_duty_proofs()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT coalesce(public.is_admin_user() OR (public.current_user_can_view_radar()
     AND coalesce(nullif(btrim(public.current_user_role_key()), ''), 'guard') NOT IN ('guard', 'security_guard', 'field_officer')), false) $$;

CREATE OR REPLACE FUNCTION public.staff_attendance_can_view(_candidate uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (
    SELECT (select auth.uid()) uid, (select public.current_user_candidate_id()) cid, (select public.is_admin_user()) admin,
      -- a guard sees only himself, never colleagues at the same site
      (select public.current_user_is_backoffice()) back,
      ARRAY(SELECT unnest((select public.current_user_unit_ids())) UNION SELECT u.id FROM public.employee_scope_assignments esa
            JOIN public.units u ON u.id::text = esa.scope_id
            WHERE esa.candidate_id = (select public.current_user_candidate_id()) AND esa.scope_type = 'unit' AND u.status = 'active') units,
      (select public.current_user_explicit_permission('attendance', 'all_units', 'view')) all_units,
      (select public.current_user_module_access('dashboard', 'view')) allowed,
      (select public.current_user_explicit_permission('dashboard', 'w_attendance_today', 'view')) widget)
  SELECT EXISTS (
    SELECT 1 FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id CROSS JOIN me
     WHERE c.id = _candidate AND me.uid IS NOT NULL
       AND (c.id = me.cid OR (
         (me.admin OR (me.allowed AND me.back AND me.widget IS DISTINCT FROM false))
         AND (me.admin OR me.all_units IS TRUE OR c.reports_to = me.cid
           OR EXISTS (SELECT 1 FROM public.candidate_reporting_managers r WHERE r.candidate_id = c.id AND r.manager_id = me.cid)
           OR ((c.unit_id = ANY (me.units) OR EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = ANY (me.units)))
               AND u.status = 'active')))));
$function$;

-- 5. One read for everything a person proved on a day: start, random checks, client visits, end.
CREATE OR REPLACE FUNCTION public.day_proofs(_candidate uuid, _date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _own boolean := _candidate IN (SELECT public.current_user_candidate_ids()); _rad integer;
BEGIN
  IF auth.uid() IS NULL OR NOT (_own OR public.staff_attendance_can_view(_candidate) OR public.current_user_reviews_duty_proofs()) THEN
    RAISE EXCEPTION 'You cannot view this person''s day.' USING ERRCODE = '42501';
  END IF;
  SELECT r.radius_m INTO _rad FROM public.attendance_location_rule_for(_candidate) r;
  RETURN (WITH x AS (
    SELECT 'start' kind, p.id, p.check_in_at at, 'attendance-selfies' bucket, p.check_in_photo_path photo, NULL::text signature, p.check_in_place place,
      p.check_in_lat::float8 lat, p.check_in_lng::float8 lng, p.check_in_accuracy::float8 accuracy, p.unit_id, coalesce(p.check_in_via_network, false) via_network,
      p.check_in_face_verified face, NULL::text status, NULL::jsonb visit
      FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = _date AND p.check_in_at IS NOT NULL
    UNION ALL
    SELECT 'end', p.id, p.check_out_at, 'attendance-selfies', p.check_out_photo_path, NULL, p.check_out_place, p.check_out_lat::float8, p.check_out_lng::float8,
      p.check_out_accuracy::float8, p.unit_id, coalesce(p.check_out_via_network, false), p.check_out_face_verified, NULL, NULL
      FROM public.self_attendance_punches p WHERE p.candidate_id = _candidate AND p.punch_date = _date AND p.check_out_at IS NOT NULL
    UNION ALL
    SELECT 'check', k.id, coalesce(k.responded_at, k.sent_at, k.due_at), 'attendance-selfies', k.selfie_path, NULL, k.place, k.lat::float8, k.lng::float8,
      k.accuracy::float8, k.unit_id, false, NULL, k.status, NULL
      FROM public.presence_checks k WHERE k.candidate_id = _candidate AND k.check_date = _date AND k.status IN ('pending', 'passed', 'outside', 'missed')
    UNION ALL
    SELECT 'visit', v.id, coalesce(v.check_out_at, v.check_in_at), 'field-visit-proofs', v.client_photo_url, v.client_signature_url, v.check_out_place,
      coalesce(v.check_out_lat, v.check_in_lat)::float8, coalesce(v.check_out_lng, v.check_in_lng)::float8, coalesce(v.check_out_accuracy, CASE WHEN v.check_out_at IS NULL THEN v.check_in_accuracy END)::float8,
      v.unit_id, false, NULL, CASE WHEN v.check_out_at IS NULL THEN 'open' ELSE 'done' END,
      jsonb_build_object('in', v.check_in_at, 'out', v.check_out_at, 'purpose', v.purpose, 'outcome', v.outcome, 'rating', v.customer_rating,
        'met', v.client_name, 'notes', v.visit_notes, 'next_step', v.next_step)
      FROM public.field_visits v WHERE v.candidate_id = _candidate AND v.visit_date = _date)
  SELECT jsonb_build_object(
    'person', (SELECT jsonb_build_object('name', c.full_name, 'code', c.employee_code) FROM public.candidates c WHERE c.id = _candidate),
    'items', coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'at', x.at, 'bucket', x.bucket, 'photo', x.photo, 'signature', x.signature,
      'place', x.place, 'lat', x.lat, 'lng', x.lng, 'accuracy', x.accuracy, 'site', u.name, 'site_code', u.code, 'via_network', x.via_network, 'face', x.face,
      'status', x.status, 'visit', x.visit,
      'distance_m', CASE WHEN x.lat IS NOT NULL AND u.latitude IS NOT NULL THEN round(public.geo_distance_m(x.lat, x.lng, u.latitude::float8, u.longitude::float8)) END,
      'radius_m', public.site_radius_m(x.unit_id, _rad)) ORDER BY x.at), '[]'::jsonb))
    FROM x LEFT JOIN public.units u ON u.id = x.unit_id);
END $$;

DROP POLICY IF EXISTS "Radar viewers read visit proofs" ON storage.objects;
CREATE POLICY "Radar viewers read visit proofs" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'field-visit-proofs' AND (SELECT public.current_user_reviews_duty_proofs()));
REVOKE ALL ON FUNCTION public.current_user_reviews_duty_proofs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_reviews_duty_proofs() TO authenticated;

REVOKE ALL ON FUNCTION public.site_radius_m(uuid, integer), public.own_photo_exists(text, text, uuid), public.self_punch_proof_rules(), public.field_visit_proof_rules() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.site_locations_list(text, text, integer), public.site_location_save(uuid, double precision, double precision, integer), public.day_proofs(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_locations_list(text, text, integer), public.site_location_save(uuid, double precision, double precision, integer), public.day_proofs(uuid, date) TO authenticated;
NOTIFY pgrst, 'reload schema';
