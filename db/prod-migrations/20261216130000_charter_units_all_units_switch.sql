-- get_attendance_charter_units: HR executives with attendance::all_units see every client (owner 16-Dec).
CREATE OR REPLACE FUNCTION public.get_attendance_charter_units(p_lite boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _role text;
  _cand uuid;
  _scope text;
  _gen bigint;
  _key text;
  _hit jsonb;
  _data jsonb;
BEGIN
  -- Permission gate BEFORE any cache read.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  -- Signed-in users without attendance/payroll/invoice/dashboard access (e.g.
  -- console users, who must still land on their dashboard) get an empty roster
  -- instead of an error — and never another unit's data.
  IF NOT public._charter_units_allowed() THEN
    RETURN jsonb_build_object('units', '[]'::jsonb, 'active_employees', 0);
  END IF;
  _role := public.current_user_role_key();
  _cand := public.current_user_candidate_id();
  -- Unit reach is data-driven (owner 16-Dec): an HR executive with attendance::all_units works across
  -- every client, like HR — only executives without that switch stay on their assigned sites.
  IF _role = 'hr_executive' AND coalesce(public.current_user_explicit_permission('attendance', 'all_units', 'view'), false) THEN
    _role := 'hr';
  END IF;
  _scope := CASE WHEN coalesce(_role, '') IN ('field_officer', 'hr_executive')
    THEN _role || ':' || coalesce(_cand::text, '-') ELSE 'all' END;
  _key := 'charter_units|v1|' || CASE WHEN coalesce(p_lite, false) THEN 'lite' ELSE 'full' END || '|' || _scope;
  SELECT last_value INTO _gen FROM public.charter_units_gen_seq;

  SELECT payload INTO _hit FROM public.rpc_cache
  WHERE key = _key AND computed_at > now() - interval '3 minutes' AND (payload->>'gen')::bigint = _gen;
  IF _hit IS NOT NULL THEN RETURN _hit->'data'; END IF;

  _data := public._attendance_charter_units_compute(coalesce(p_lite, false), _role, _cand);
  INSERT INTO public.rpc_cache(key, payload, computed_at)
  VALUES (_key, jsonb_build_object('gen', _gen, 'data', _data), now())
  ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;
  RETURN _data;
END
$function$;
