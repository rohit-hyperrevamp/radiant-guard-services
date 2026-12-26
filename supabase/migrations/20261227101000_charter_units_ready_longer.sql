-- The site list of the registers stays ready for an hour instead of 3 minutes (speed, 27-Dec-2026).
-- Any change that shows in the list moves charter_units_gen_seq and drops the ready copy at once. The one gap:
-- the number moves before the writer commits, so a copy built in that moment could hold the old values.
-- So a copy lives 3 minutes first; only a second build at the same number ("settled") is kept for an hour.
create or replace trigger zz_charter_units_gen after insert or delete or update of code, name, alias_name, location, branch_id, customer_id,
  billing_state, billing_city, client_state, client_city, is_billable, status, hr_executive_id or truncate
  on public.units for each statement execute function public.bump_charter_units_gen();
create or replace trigger zz_charter_units_gen after insert or delete or update of status, unit_id, contract_code, start_date, end_date, expiry_date, record_type or truncate
  on public.client_contracts for each statement execute function public.bump_charter_units_gen();
create or replace trigger zz_charter_units_gen after insert or delete or update of name, code, is_own_company or truncate
  on public.customers for each statement execute function public.bump_charter_units_gen();

create or replace function public.get_attendance_charter_units(p_lite boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE
  _role text;
  _cand uuid;
  _scope text;
  _gen bigint;
  _key text;
  _old jsonb;
  _at timestamptz;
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

  SELECT payload, computed_at INTO _old, _at FROM public.rpc_cache
  WHERE key = _key AND computed_at > now() - interval '1 day' AND (payload->>'gen')::bigint = _gen;
  IF _old IS NOT NULL AND (_at > now() - interval '3 minutes'
      OR ((_old->>'settled')::boolean AND _at > now() - interval '60 minutes')) THEN
    RETURN _old->'data';
  END IF;

  _data := public._attendance_charter_units_compute(coalesce(p_lite, false), _role, _cand);
  INSERT INTO public.rpc_cache(key, payload, computed_at)
  VALUES (_key, jsonb_build_object('gen', _gen, 'settled', _old IS NOT NULL, 'data', _data), now())
  ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;
  RETURN _data;
END
$function$;
