-- Trusted office networks (owner 15-Dec): staff whose desktop/laptop cannot locate itself (old machines,
-- wired PCs) may log in / log out when they are on their site's registered office internet connection.
-- The caller's address comes only from cf-connecting-ip (set by the Cloudflare edge in front of the API,
-- never taken from the caller); networks are edited on Attendance Location Rules by the same people who
-- manage those rules. Every punch records whether it was accepted by network and from which address.

CREATE TABLE IF NOT EXISTS public.attendance_office_networks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  network cidr NOT NULL,
  label text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (unit_id, network)
);
ALTER TABLE public.attendance_office_networks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Managers read office networks" ON public.attendance_office_networks;
CREATE POLICY "Managers read office networks" ON public.attendance_office_networks FOR SELECT TO authenticated
  USING ((SELECT public.current_user_can_manage_attendance_location_rules()));
DROP POLICY IF EXISTS "Managers write office networks" ON public.attendance_office_networks;
CREATE POLICY "Managers write office networks" ON public.attendance_office_networks FOR ALL TO authenticated
  USING ((SELECT public.current_user_can_manage_attendance_location_rules()))
  WITH CHECK ((SELECT public.current_user_can_manage_attendance_location_rules()));
REVOKE ALL ON public.attendance_office_networks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_office_networks TO authenticated;
DROP TRIGGER IF EXISTS zz_audit ON public.attendance_office_networks;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.attendance_office_networks
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Attendance Location Rules');
DROP TRIGGER IF EXISTS set_updated_at ON public.attendance_office_networks;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attendance_office_networks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.self_attendance_punches
  ADD COLUMN IF NOT EXISTS check_in_via_network boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS check_out_via_network boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS check_in_ip text,
  ADD COLUMN IF NOT EXISTS check_out_ip text;

-- The caller's public address as seen by the Cloudflare edge (cf-connecting-ip only; NULL outside API requests).
CREATE OR REPLACE FUNCTION public.request_client_ip() RETURNS inet
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE _v text;
BEGIN
  _v := nullif(trim(coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'cf-connecting-ip'), '');
  IF _v IS NULL THEN RETURN NULL; END IF;
  RETURN _v::inet;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.ip_on_office_network(_ip inet, _unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _ip IS NOT NULL AND _unit IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.attendance_office_networks n
     WHERE n.unit_id = _unit AND n.is_active AND _ip <<= n.network)
$$;
REVOKE ALL ON FUNCTION public.ip_on_office_network(inet, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ip_on_office_network(inet, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.request_client_ip() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_client_ip() TO authenticated;

-- "Use my current network" on the rules page: the manager's own address, nothing else.
CREATE OR REPLACE FUNCTION public.my_request_ip() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN public.current_user_can_manage_attendance_location_rules() THEN host(public.request_client_ip()) END
$$;
REVOKE ALL ON FUNCTION public.my_request_ip() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_request_ip() TO authenticated;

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
    IF NEW.unit_id IS NOT NULL AND r.capture_missing_coords THEN
      PERFORM public.capture_unit_coordinates(NEW.unit_id, NEW.check_in_lat, NEW.check_in_lng, 'self_attendance', auth.uid());
    END IF;
    RETURN NEW;
  END IF;

  -- Trusted office network (owner 15-Dec): a punch from the internet connection registered for the
  -- person's site is accepted without a location fix — old desktops/laptops cannot locate themselves.
  _ip := public.request_client_ip();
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
       AND public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, x.latitude, x.longitude) <= r.radius_m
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
      PERFORM public.capture_unit_coordinates(u.id, NEW.check_in_lat, NEW.check_in_lng, 'self_attendance', auth.uid());
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name USING ERRCODE = 'P0001';
  END IF;

  _dist := public.geo_distance_m(NEW.check_in_lat, NEW.check_in_lng, u.latitude, u.longitude);
  IF _dist > r.radius_m THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m and try again.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;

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
  _ip := public.request_client_ip();
  IF _ip IS NOT NULL AND _unit IS NOT NULL AND public.ip_on_office_network(_ip, _unit) THEN
    NEW.check_out_via_network := true;
    NEW.check_out_ip := host(_ip);
    RETURN NEW;
  END IF;
  NEW.check_out_via_network := false;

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
      PERFORM public.capture_unit_coordinates(u.id, NEW.check_out_lat, NEW.check_out_lng, 'self_attendance', auth.uid());
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% has no location set yet. Ask your admin to set it.', u.name USING ERRCODE = 'P0001';
  END IF;

  _dist := public.geo_distance_m(NEW.check_out_lat, NEW.check_out_lng, u.lat, u.lng);
  IF _dist > r.radius_m THEN
    RAISE EXCEPTION 'You are % m from %. Move within % m of the site to log out.', round(_dist), u.name, r.radius_m
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;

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
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'latitude', x.latitude,
                        'longitude', x.longitude, 'isPrimary', x.is_primary,
                        'onOfficeNetwork', coalesce(public.ip_on_office_network(public.request_client_ip(), x.id), false)))
                       FROM public.attendance_location_units_for(_cid, r.mode) x), '[]'::jsonb));
END $function$;

-- Pune HO office internet (seen for 13 HO staff in the last 30 days of sign-ins).
INSERT INTO public.attendance_office_networks (unit_id, network, label, created_by)
SELECT u.id, '122.170.1.203/32', 'Pune HO office internet', NULL FROM public.units u WHERE u.code = 'UN1'
ON CONFLICT (unit_id, network) DO NOTHING;
