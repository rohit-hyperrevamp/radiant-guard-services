/* Control room requests (owner 1-Jan-2027).
   Search a client -> see its officers, managers and guards -> raise a request: an urgent visit, or a temporary deployment
   (roles and numbers from the client's contract, days, duty times, the client's own site or a new place).
   Accepting a deployment opens a separate TEMPORARY client with the same rates: its own sheet and its own invoice, never the regular one.
   A temporary guard is approved by Recruitment first and then by the HR head (Workflow Manager can change both). */
SET LOCAL lock_timeout = '4s';

ALTER TABLE public.deployment_alerts ADD COLUMN IF NOT EXISTS lines jsonb, ADD COLUMN IF NOT EXISTS end_time time, ADD COLUMN IF NOT EXISTS place_name text, ADD COLUMN IF NOT EXISTS place_address text,
  ADD COLUMN IF NOT EXISTS lat double precision, ADD COLUMN IF NOT EXISTS lng double precision, ADD COLUMN IF NOT EXISTS temp_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS deployment_alerts_temp_unit ON public.deployment_alerts(temp_unit_id) WHERE temp_unit_id IS NOT NULL;
ALTER TABLE public.units ADD COLUMN IF NOT EXISTS temporary_of uuid REFERENCES public.units(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.units.temporary_of IS 'The regular client this temporary client was opened for (control room deployment).';
ALTER TABLE public.field_visit_requests ADD COLUMN IF NOT EXISTS rings int NOT NULL DEFAULT 1, ADD COLUMN IF NOT EXISTS last_ring_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS no_answer_at timestamptz;

-- The guard, the sheet and the invoice belong to the temporary client once there is one.
CREATE OR REPLACE FUNCTION public._deployment_work_unit(d public.deployment_alerts) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$ SELECT coalesce(d.temp_unit_id, d.unit_id) $$;

-- "2 Security Guard, 1 Lady Guard"
CREATE OR REPLACE FUNCTION public._deployment_roles(d public.deployment_alerts) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT string_agg((l ->> 'qty') || ' ' || (l ->> 'role'), ', ' ORDER BY o) FROM jsonb_array_elements(d.lines) WITH ORDINALITY x(l, o)),
    d.people_needed || CASE WHEN d.people_needed = 1 THEN ' guard' ELSE ' guards' END) $$;

CREATE OR REPLACE FUNCTION public._deployment_line(d public.deployment_alerts) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public._visit_site(d.unit_id) || coalesce(' · at ' || d.place_name, '') || ' · ' || public._deployment_roles(d) || ' · ' || to_char(d.start_date, 'FMDD Mon')
    || CASE WHEN d.end_date > d.start_date THEN ' to ' || to_char(d.end_date, 'FMDD Mon') ELSE '' END
    || coalesce(', ' || to_char(d.start_time, 'FMHH12:MI am') || coalesce(' to ' || to_char(d.end_time, 'FMHH12:MI am'), ''), '') $$;

CREATE OR REPLACE FUNCTION public._deployment_people(d public.deployment_alerts) RETURNS TABLE(name text, code text, how text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.full_name::text, nullif(c.employee_code, '')::text, 'temporary', CASE WHEN c.status IN ('active', 'approved') THEN 'ready' WHEN c.status = 'pending' THEN 'waiting' ELSE 'sent_back' END
    FROM public.candidates c WHERE d.status IN ('accepted', 'done', 'cancelled') AND d.responded_at IS NOT NULL AND c.unit_id = public._deployment_work_unit(d) AND c.created_by = public.get_user_id_by_candidate(d.candidate_id)
     AND c.onboarding_details ->> 'hire_kind' = 'temporary' AND c.created_at BETWEEN d.responded_at AND coalesce(d.done_at, d.cancelled_at, now())
  UNION ALL
  SELECT c.full_name::text, nullif(c.employee_code, '')::text, 'duty', CASE a.status WHEN 'pending' THEN 'waiting' ELSE 'ready' END
    FROM public.duty_assignments a JOIN public.candidates c ON c.id = a.candidate_id
   WHERE d.status IN ('accepted', 'done', 'cancelled') AND d.responded_at IS NOT NULL AND a.assigned_by = d.candidate_id AND a.unit_id = public._deployment_work_unit(d) AND a.status IN ('pending', 'accepted', 'completed')
     AND a.created_at BETWEEN d.responded_at AND coalesce(d.done_at, d.cancelled_at, now()) $$;

CREATE OR REPLACE FUNCTION public._deployment_json(d public.deployment_alerts, _mobile boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('id', d.id, 'status', d.status, 'candidate_id', c.id, 'name', c.full_name, 'code', c.employee_code, 'role_key', coalesce(nullif(c.role_key, ''), 'guard'), 'role', g.name,
    'mobile', CASE WHEN _mobile THEN nullif(c.mobile, '') END, 'unit_id', u.id, 'unit_code', u.code, 'site', public._visit_site(u.id),
    'address', CASE WHEN d.place_name IS NULL THEN nullif(btrim(u.client_address), '') ELSE d.place_address END, 'lat', CASE WHEN d.place_name IS NULL THEN u.latitude ELSE d.lat END, 'lng', CASE WHEN d.place_name IS NULL THEN u.longitude ELSE d.lng END,
    'place', d.place_name, 'lines', d.lines, 'end_time', to_char(d.end_time, 'HH24:MI'),
    'work_unit_id', public._deployment_work_unit(d), 'temp_code', (SELECT w.code FROM public.units w WHERE w.id = d.temp_unit_id),
    'state', a.state, 'district', a.district, 'people_needed', d.people_needed, 'start_date', d.start_date, 'end_date', d.end_date, 'start_time', to_char(d.start_time, 'HH24:MI'), 'asked_by', d.asked_by,
    'message', d.message, 'sent_by', coalesce(b.full_name, 'Control room'), 'sent_by_mobile', CASE WHEN NOT _mobile THEN nullif(b.mobile, '') END, 'created_at', d.created_at, 'reply', d.reply, 'responded_at', d.responded_at, 'no_answer_at', d.no_answer_at,
    'placed', d.placed, 'done_note', d.done_note, 'done_at', d.done_at, 'cancelled_at', d.cancelled_at, 'rings', d.rings,
    'people', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(p)) ORDER BY p.name) FROM public._deployment_people(d) p), '[]'::jsonb),
    'sent_again', CASE WHEN EXISTS (SELECT 1 FROM public.deployment_alerts n WHERE n.replaces_id = d.id) THEN true END))
  FROM public.candidates c CROSS JOIN public.units u CROSS JOIN LATERAL public._unit_area(u.id) a
  LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.candidates b ON b.id = d.sent_by
  WHERE c.id = d.candidate_id AND u.id = d.unit_id $$;

-- The client's live contract: the one a temporary deployment copies its rates from.
CREATE OR REPLACE FUNCTION public._deployment_contract(_unit uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id FROM public.client_contracts c WHERE c.unit_id = _unit AND c.status = 'active' AND coalesce(c.record_type, 'client') = 'client' ORDER BY c.start_date DESC NULLS LAST, c.created_at DESC LIMIT 1 $$;

/* Opens the temporary client of a deployment: the client's own record under a TEMP number, the place, and a contract with the same
   roles, rates and rate changes. Its dates cover the whole billing period(s), so the sheet and the invoice of those periods open. */
CREATE OR REPLACE FUNCTION public._deployment_temp_client(d public.deployment_alerts) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE src public.units; k public.client_contracts; nu uuid := gen_random_uuid(); nk uuid := gen_random_uuid(); nr uuid; l jsonb; r public.contract_resources; v public.contract_rate_revisions;
        code text; s date; e date; i int := 0; was text := coalesce(current_setting('app.crm_deal', true), '');
BEGIN
  SELECT * INTO src FROM public.units WHERE id = d.unit_id;
  SELECT * INTO k FROM public.client_contracts WHERE id = public._deployment_contract(d.unit_id);
  IF k.id IS NULL THEN RAISE EXCEPTION 'This client has no active contract. Ask the contracts team.'; END IF;
  SELECT b.ps INTO s FROM (SELECT 1) z LEFT JOIN public.payroll_windows w ON w.id = k.payroll_window_id CROSS JOIN LATERAL public.attendance_period_bounds(w.window_start_day, w.window_end_day, d.start_date) b;
  SELECT b.pe INTO e FROM (SELECT 1) z LEFT JOIN public.payroll_windows w ON w.id = k.payroll_window_id CROSS JOIN LATERAL public.attendance_period_bounds(w.window_start_day, w.window_end_day, d.end_date) b;
  PERFORM set_config('app.crm_deal', 'on', true); -- checked above: this function is called only by the accepted request
  code := public.crm_next_code('units', 'TEMP', 0);
  INSERT INTO public.units SELECT (jsonb_populate_record(NULL::public.units, to_jsonb(src) || jsonb_build_object('id', nu, 'code', code,
      'name', btrim(src.name) || coalesce(' - ' || btrim(d.place_name), '') || ' (TEMPORARY)', 'alias_name', NULL, 'status', 'active', 'is_temporary', true, 'temporary_of', src.id,
      'client_address', coalesce(CASE WHEN d.place_name IS NOT NULL THEN coalesce(d.place_address, d.place_name) END, src.client_address),
      'latitude', CASE WHEN d.place_name IS NULL THEN src.latitude ELSE d.lat END, 'longitude', CASE WHEN d.place_name IS NULL THEN src.longitude ELSE d.lng END,
      'coordinates_source', CASE WHEN d.place_name IS NULL THEN src.coordinates_source WHEN d.lat IS NOT NULL THEN 'control_room' END, 'coordinates_captured_at', now(), 'coordinates_captured_by', NULL, 'coordinates_accuracy_m', NULL,
      'description', 'Temporary deployment of ' || src.code, 'onboarding_date', d.start_date, 'closing_date', NULL, 'contract_start_date', NULL, 'contract_end_date', NULL,
      'created_at', now(), 'updated_at', now()))).*;
  IF d.place_name IS NULL THEN
    INSERT INTO public.unit_places(unit_id, name, latitude, longitude, radius_m, position, active)
      SELECT nu, p.name, p.latitude, p.longitude, p.radius_m, p.position, true FROM public.unit_places p WHERE p.unit_id = src.id AND p.active;
  END IF;
  INSERT INTO public.client_contracts SELECT (jsonb_populate_record(NULL::public.client_contracts, to_jsonb(k) || jsonb_build_object('id', nk, 'unit_id', nu, 'contract_code', public.crm_next_code('contract', 'CON'),
      'start_date', s, 'end_date', e, 'expiry_date', e, 'original_start_date', s, 'renewal_count', 0, 'description', 'Temporary deployment, rates of ' || coalesce(k.contract_code, src.code),
      'prospect_code', NULL, 'signed_at', NULL, 'signed_pdf_url', '', 'company_signature_data', '', 'created_by', d.sent_by_user,
      'salary_guard_count_from', NULL, 'invoice_ot_invoice_from', NULL, 'created_at', now(), 'updated_at', now()))).*;
  FOR l IN SELECT * FROM jsonb_array_elements(d.lines) LOOP
    SELECT * INTO r FROM public.contract_resources x WHERE x.contract_id = k.id AND x.designation_id = (l ->> 'designation_id')::uuid AND coalesce(x.shift_hours, 8) = (l ->> 'hours')::int
     ORDER BY x.sort_order NULLS LAST, x.created_at LIMIT 1;
    IF r.id IS NULL THEN RAISE EXCEPTION '% is no longer on the client''s contract. Ask the control room to send the request again.', l ->> 'role'; END IF;
    nr := gen_random_uuid(); i := i + 1;
    INSERT INTO public.contract_resources SELECT (jsonb_populate_record(NULL::public.contract_resources, to_jsonb(r) || jsonb_build_object('id', nr, 'contract_id', nk, 'quantity', (l ->> 'qty')::int, 'sort_order', i, 'created_at', now(), 'updated_at', now()))).*;
    -- The rate in force on the first day, and every approved change until the end.
    FOR v IN SELECT * FROM public.contract_rate_revisions x WHERE x.resource_id = r.id AND x.status IN ('approved', 'expired') AND x.effective_from <= e
        AND x.effective_from >= coalesce((SELECT max(y.effective_from) FROM public.contract_rate_revisions y WHERE y.resource_id = r.id AND y.status IN ('approved', 'expired') AND y.effective_from <= s), x.effective_from) ORDER BY x.effective_from LOOP
      INSERT INTO public.contract_rate_revisions SELECT (jsonb_populate_record(NULL::public.contract_rate_revisions, to_jsonb(v) || jsonb_build_object('id', gen_random_uuid(), 'contract_id', nk, 'resource_id', nr))).*;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.crm_deal', was, true);
  -- Whoever accepted keeps the sheet of this client, also after the deployment is done.
  INSERT INTO public.employee_scope_assignments(candidate_id, scope_type, scope_id) VALUES (d.candidate_id, 'unit', nu::text) ON CONFLICT DO NOTHING;
  UPDATE public.deployment_alerts SET temp_unit_id = nu WHERE id = d.id;
  RETURN nu;
END $$;

-- Raise a temporary deployment: roles with numbers, days, duty times, own site or a new place.
CREATE OR REPLACE FUNCTION public.deployment_request(_p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; u uuid; k uuid; l jsonb; out_lines jsonb := '[]'; n int := 0; q int; nm text;
  _cand uuid := (_p ->> 'candidate')::uuid; _unit uuid := (_p ->> 'unit')::uuid; _from date := (_p ->> 'from')::date; _to date := coalesce((_p ->> 'to')::date, (_p ->> 'from')::date); _key uuid := (_p ->> 'request_key')::uuid;
  _rep uuid := (_p ->> 'replaces')::uuid; _msg text := btrim(coalesce(_p ->> 'message', '')); _place text := nullif(btrim(coalesce(_p -> 'place' ->> 'name', '')), ''); _lat float8 := (_p -> 'place' ->> 'lat')::float8; _lng float8 := (_p -> 'place' ->> 'lng')::float8;
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot send a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF _key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('deployment:' || _key, 0));
    SELECT * INTO d FROM public.deployment_alerts WHERE request_key = _key AND sent_by_user = auth.uid();
    IF FOUND THEN RETURN jsonb_build_object('id', d.id, 'has_app', true); END IF;
  END IF;
  IF _cand = me THEN RAISE EXCEPTION 'Choose somebody else, not yourself'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public._control_room_scope() s WHERE s.id = _cand AND s.kind IN ('field_officer', 'ops')) THEN RAISE EXCEPTION 'Choose an active field officer or operations manager'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units x WHERE x.id = _unit AND x.status = 'active') THEN RAISE EXCEPTION 'Choose an active client'; END IF;
  k := public._deployment_contract(_unit);
  IF k IS NULL THEN RAISE EXCEPTION 'This client has no active contract, so there is no rate to bill. Ask the contracts team.'; END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(_p -> 'lines', '[]')) LOOP
    q := (l ->> 'qty')::int;
    IF q IS NULL OR q NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Enter how many people are needed, 1 to 50'; END IF;
    SELECT g.name INTO nm FROM public.contract_resources r JOIN public.designations g ON g.id = r.designation_id
     WHERE r.contract_id = k AND r.designation_id = (l ->> 'designation_id')::uuid AND coalesce(r.shift_hours, 8) = (l ->> 'hours')::int LIMIT 1;
    IF nm IS NULL THEN RAISE EXCEPTION 'Choose a role from this client''s contract'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(out_lines) z WHERE z ->> 'designation_id' = l ->> 'designation_id' AND z ->> 'hours' = l ->> 'hours') THEN RAISE EXCEPTION '% is in the list twice', nm; END IF;
    out_lines := out_lines || jsonb_build_object('designation_id', l ->> 'designation_id', 'role', nm, 'hours', (l ->> 'hours')::int, 'qty', q); n := n + q;
  END LOOP;
  IF n NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Enter how many people are needed, 1 to 50'; END IF;
  IF _from IS NULL OR _from < today THEN RAISE EXCEPTION 'The first day can be today or later'; END IF;
  IF _to < _from OR _to > _from + 91 THEN RAISE EXCEPTION 'Check the last day (at most 3 months)'; END IF;
  IF nullif(_p ->> 'start', '') IS NULL OR nullif(_p ->> 'end', '') IS NULL THEN RAISE EXCEPTION 'Enter the duty time, from and to'; END IF;
  IF length(_msg) < 3 THEN RAISE EXCEPTION 'Write a short message'; END IF;
  IF _place IS NOT NULL AND (_lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN 6 AND 38 OR _lng NOT BETWEEN 68 AND 98) THEN RAISE EXCEPTION 'The new place needs its map location in India. Paste the map link or type latitude and longitude.'; END IF;
  IF EXISTS (SELECT 1 FROM public.deployment_alerts x WHERE x.candidate_id = _cand AND x.unit_id = _unit AND x.status IN ('sent', 'accepted') AND x.place_name IS NOT DISTINCT FROM _place
      AND x.start_date <= _to AND x.end_date >= _from) THEN RAISE EXCEPTION 'This person already has an open request for this place on these days'; END IF;
  IF _rep IS NOT NULL THEN UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now() WHERE id = _rep AND status = 'sent'; END IF;
  INSERT INTO public.deployment_alerts(candidate_id, unit_id, people_needed, start_date, end_date, start_time, end_time, asked_by, message, sent_by, sent_by_user, replaces_id, request_key, lines, place_name, place_address, lat, lng)
  VALUES (_cand, _unit, n, _from, _to, (_p ->> 'start')::time, (_p ->> 'end')::time, coalesce(_p ->> 'asked_by', 'call'), left(_msg, 500), me, auth.uid(), _rep, _key, out_lines,
    left(_place, 120), CASE WHEN _place IS NOT NULL THEN left(nullif(btrim(coalesce(_p -> 'place' ->> 'address', '')), ''), 300) END, CASE WHEN _place IS NOT NULL THEN _lat END, CASE WHEN _place IS NOT NULL THEN _lng END) RETURNING * INTO d;
  u := public.get_user_id_by_candidate(_cand);
  PERFORM public.transport_notify(u, 'own_deployment', 'Control Room Alert: temporary deployment', public._deployment_line(d) || ' · ' || d.message, '/admin/deployment?duty=' || d.id, 'deployment', d.id::text);
  PERFORM public._deployment_ring(d);
  RETURN jsonb_build_object('id', d.id, 'has_app', EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = u));
END $$;

CREATE OR REPLACE FUNCTION public.deployment_answer(_id uuid, _accept boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; me uuid := public.current_user_candidate_id(); who text; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  SELECT * INTO d FROM public.deployment_alerts WHERE id = _id FOR UPDATE;
  IF d.id IS NULL OR me IS NULL OR d.candidate_id <> me OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'This alert is not yours' USING ERRCODE = '42501'; END IF;
  IF d.status NOT IN ('sent', 'accepted') OR (d.status = 'accepted' AND _accept) THEN RAISE EXCEPTION 'This alert was already answered or cancelled'; END IF;
  IF NOT coalesce(_accept, false) AND why IS NULL THEN RAISE EXCEPTION 'Tell the control room why you cannot do it'; END IF;
  UPDATE public.deployment_alerts SET status = CASE WHEN _accept THEN 'accepted' ELSE 'declined' END, reply = left(why, 500), responded_at = now() WHERE id = _id RETURNING * INTO d;
  IF _accept AND d.lines IS NOT NULL AND d.temp_unit_id IS NULL THEN
    PERFORM public._deployment_temp_client(d);
    SELECT * INTO d FROM public.deployment_alerts WHERE id = _id;
  END IF;
  IF NOT coalesce(_accept, false) THEN PERFORM public._deployment_close_unused(d); END IF;
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public._deployment_tell(d, CASE WHEN _accept THEN 'deployment:accepted' ELSE 'deployment:declined' END, who || CASE WHEN _accept THEN ' accepted the deployment' ELSE ' cannot do the deployment' END,
    public._deployment_line(d) || coalesce(' · ' || CASE WHEN _accept THEN '' ELSE 'Reason: ' END || d.reply, ''));
  RETURN public._deployment_json(d, false);
END $$;

-- A refused or cancelled request leaves no empty temporary client behind: switched off (never deleted) when nobody was ever put there.
CREATE OR REPLACE FUNCTION public._deployment_close_unused(d public.deployment_alerts) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE was text := coalesce(current_setting('app.crm_deal', true), '');
BEGIN
  IF d.temp_unit_id IS NULL OR EXISTS (SELECT 1 FROM public.attendance_entries a WHERE a.unit_id = d.temp_unit_id) OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.unit_id = d.temp_unit_id)
     OR EXISTS (SELECT 1 FROM public.duty_assignments a WHERE a.unit_id = d.temp_unit_id AND a.status IN ('pending', 'accepted', 'completed')) THEN RETURN; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  UPDATE public.client_contracts SET status = 'inactive' WHERE unit_id = d.temp_unit_id;
  UPDATE public.units SET status = 'inactive' WHERE id = d.temp_unit_id;
  PERFORM set_config('app.crm_deal', was, true);
END $$;

CREATE OR REPLACE FUNCTION public.deployment_cancel(_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot cancel a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'Write why it is cancelled'; END IF;
  UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now(), done_note = left(why, 500) WHERE id = _id AND status IN ('sent', 'accepted') RETURNING * INTO d;
  IF d.id IS NULL THEN RAISE EXCEPTION 'This alert is already closed'; END IF;
  PERFORM public._deployment_close_unused(d);
  PERFORM public.transport_notify(public.get_user_id_by_candidate(d.candidate_id), 'own_deployment_cancelled', 'Deployment cancelled by the control room', public._deployment_line(d) || ' · ' || why, '/admin/deployment', 'deployment', d.id::text);
END $$;

CREATE OR REPLACE FUNCTION public._deployment_opens_unit(_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.deployment_alerts d WHERE public._deployment_work_unit(d) = _unit AND d.candidate_id = public.current_user_candidate_id() AND d.status = 'accepted') $$;

/* Who can go: guards of the officer's own sites with today's state, and guards without any client. _show: available (not on duty, not absent,
   no other duty on these days), finished (came today and went home), all. */
CREATE OR REPLACE FUNCTION public.deployment_available(_id uuid, _show text DEFAULT 'available', _search text DEFAULT '', _page int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; me uuid := public.current_user_candidate_id(); q text := btrim(coalesce(_search, '')); w uuid; mine uuid[]; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT * INTO d FROM public.deployment_alerts WHERE id = _id;
  IF d.id IS NULL OR me IS NULL OR d.candidate_id <> me OR d.status <> 'accepted' OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'This alert is not yours' USING ERRCODE = '42501'; END IF;
  w := public._deployment_work_unit(d);
  mine := ARRAY(SELECT unnest(public.current_user_unit_ids()) UNION SELECT unit_id FROM public._visit_units(me) UNION SELECT d.unit_id);
  -- The officer's own people, so today's state is read here and not through the control room's list.
  RETURN (WITH g0 AS MATERIALIZED (SELECT c.id FROM public.candidates c WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true) AND coalesce(nullif(btrim(c.role_key), ''), 'guard') IN ('guard', 'security_guard')
        AND NOT coalesce(c.non_billable, false) AND (c.unit_id = ANY (mine) OR c.unit_id IS NULL OR c.reports_to = me) AND c.unit_id IS DISTINCT FROM w AND coalesce(c.employee_code, '') !~ '^TEMP'),
    e AS MATERIALIZED (SELECT a.candidate_id, bool_or(a.code IN ('P', 'HD', 'PH') OR coalesce(a.ot_hours, 0) > 0) came, bool_or(a.code = 'A') away, bool_or(coalesce(a.code, '') NOT IN ('', 'A', 'P', 'HD', 'PH')) off
        FROM public.attendance_entries a JOIN g0 ON g0.id = a.candidate_id WHERE a.entry_date = today GROUP BY 1),
    u0 AS MATERIALIZED (SELECT x.candidate_id, x.on_duty, x.duty_date FROM public._control_room_duties() x JOIN g0 ON g0.id = x.candidate_id),
    t AS MATERIALIZED (SELECT g0.id, CASE WHEN u0.on_duty THEN 'live' WHEN u0.duty_date = today OR e.came THEN 'present' WHEN e.off THEN 'leave'
          WHEN e.away OR EXISTS (SELECT 1 FROM public.shift_absence_notices n WHERE n.candidate_id = g0.id AND n.notice_date = today) THEN 'absent' ELSE 'unmarked' END AS state
        FROM g0 LEFT JOIN e ON e.candidate_id = g0.id LEFT JOIN u0 ON u0.candidate_id = g0.id),
    r AS MATERIALIZED (SELECT c.id, c.full_name::text AS name, nullif(c.employee_code, '')::text AS code, g.name::text AS role, u.name::text AS site, u.code AS site_code, t.state, c.unit_id = d.unit_id AS same_client, c.unit_id IS NULL AS no_site,
        EXISTS (SELECT 1 FROM public.duty_assignments a WHERE a.candidate_id = c.id AND a.status IN ('pending', 'accepted') AND a.duty_date <= d.end_date AND a.end_date >= d.start_date) AS busy,
        EXISTS (SELECT 1 FROM public.duty_assignments a WHERE a.candidate_id = c.id AND a.status IN ('pending', 'accepted') AND a.unit_id = w) AS added
      FROM t JOIN public.candidates c ON c.id = t.id LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.designations g ON g.id = c.designation_id
     WHERE (q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') z WHERE concat_ws(' ', c.employee_code, c.full_name, u.code, u.name) NOT ILIKE '%' || z || '%'))),
    f AS (SELECT r.* FROM r WHERE CASE _show WHEN 'available' THEN r.state IN ('unmarked', 'present', 'leave') AND NOT r.busy WHEN 'finished' THEN r.state = 'present' AND NOT r.busy WHEN 'absent' THEN r.state = 'absent' ELSE true END),
    p AS (SELECT f.*, row_number() OVER (ORDER BY f.same_client DESC NULLS LAST, (f.state = 'present') DESC, f.no_site DESC, f.name, f.id) rn FROM f ORDER BY rn LIMIT 30 OFFSET 30 * (greatest(coalesce(_page, 1), 1) - 1))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM f), 'counts', (SELECT jsonb_build_object('available', count(*) FILTER (WHERE state IN ('unmarked', 'present', 'leave') AND NOT busy), 'finished', count(*) FILTER (WHERE state = 'present' AND NOT busy), 'absent', count(*) FILTER (WHERE state = 'absent'), 'all', count(*)) FROM r),
      'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(p) - 'rn') ORDER BY p.rn) FROM p), '[]'::jsonb)));
END $$;

-- One client for the control room: who looks after it, its guards today, the roles on its contract, its open requests.
CREATE OR REPLACE FUNCTION public.control_room_client(_unit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE u public.units; k uuid;
BEGIN
  IF NOT public.deployment_can('view') THEN RAISE EXCEPTION 'You cannot see the control room clients.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO u FROM public.units WHERE id = _unit; IF u.id IS NULL THEN RAISE EXCEPTION 'Client not found'; END IF;
  k := public._deployment_contract(_unit);
  RETURN (WITH t AS MATERIALIZED (SELECT * FROM public._control_room_today()),
    fo AS (SELECT DISTINCT c.id FROM public.field_officer_scope s JOIN public.candidates c ON c.id = s.candidate_id WHERE s.unit_id = _unit AND c.role_key = 'field_officer'),
    om AS (SELECT u.operations_manager_id AS id WHERE u.operations_manager_id IS NOT NULL UNION SELECT c.reports_to FROM fo JOIN public.candidates c ON c.id = fo.id JOIN public.candidates b ON b.id = c.reports_to WHERE b.role_key IN ('operations_manager', 'vp_operations')),
    gd AS (SELECT c.id FROM public.candidates c WHERE c.unit_id = _unit UNION SELECT cu.candidate_id FROM public.candidate_units cu WHERE cu.unit_id = _unit),
    pp AS (SELECT c.id, CASE WHEN fo.id IS NOT NULL THEN 'officer' WHEN om.id IS NOT NULL THEN 'manager' ELSE 'guard' END AS grp, jsonb_strip_nulls(jsonb_build_object('id', c.id, 'name', c.full_name, 'code', nullif(c.employee_code, ''), 'role', g.name, 'role_key', c.role_key,
          'mobile', CASE WHEN t.show_mobile OR fo.id IS NOT NULL OR om.id IS NOT NULL THEN nullif(c.mobile, '') END, 'state', t.state, 'in_at', t.in_at, 'home', c.unit_id = _unit,
          'has_app', CASE WHEN fo.id IS NOT NULL OR om.id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.device_push_tokens z WHERE z.user_id = public.get_user_id_by_candidate(c.id)) END)) AS j, c.full_name, t.state
        FROM t JOIN public.candidates c ON c.id = t.id LEFT JOIN fo ON fo.id = c.id LEFT JOIN om ON om.id = c.id LEFT JOIN gd ON gd.id = c.id LEFT JOIN public.designations g ON g.id = c.designation_id
       WHERE fo.id IS NOT NULL OR om.id IS NOT NULL OR (gd.id IS NOT NULL AND t.kind = 'guard'))
    SELECT jsonb_build_object('id', u.id, 'code', u.code, 'name', public._visit_site(u.id), 'address', coalesce(nullif(btrim(u.client_address), ''), nullif(concat_ws(', ', nullif(u.billing_address1, ''), nullif(u.billing_city, '')), '')),
      'lat', u.latitude, 'lng', u.longitude, 'state', a.state, 'district', a.district, 'temporary', u.is_temporary, 'customer_id', u.customer_id,
      'officers', coalesce((SELECT jsonb_agg(pp.j ORDER BY pp.full_name) FROM pp WHERE pp.grp = 'officer'), '[]'::jsonb), 'managers', coalesce((SELECT jsonb_agg(pp.j ORDER BY pp.full_name) FROM pp WHERE pp.grp = 'manager'), '[]'::jsonb),
      'guards', coalesce((SELECT jsonb_agg(pp.j ORDER BY (pp.state = 'live') DESC, pp.full_name) FROM pp WHERE pp.grp = 'guard'), '[]'::jsonb),
      'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('designation_id', x.designation_id, 'role', x.name, 'hours', x.h, 'qty', x.q) ORDER BY x.so, x.name) FROM (SELECT r.designation_id, g.name, coalesce(r.shift_hours, 8) h, sum(coalesce(r.quantity, 0)) q, min(coalesce(r.sort_order, 999)) so
          FROM public.contract_resources r JOIN public.designations g ON g.id = r.designation_id WHERE r.contract_id = k GROUP BY 1, 2, 3) x), '[]'::jsonb),
      'places', coalesce((SELECT jsonb_agg(p.name ORDER BY p.position) FROM public.unit_places p WHERE p.unit_id = _unit AND p.active), '[]'::jsonb),
      'open', (SELECT count(*) FROM public.deployment_alerts o WHERE o.unit_id = _unit AND o.status IN ('sent', 'accepted')) + (SELECT count(*) FROM public.field_visit_requests o WHERE o.unit_id = _unit AND o.status IN ('pending', 'acknowledged', 'in_progress') AND o.created_at > now() - interval '2 days'))
    FROM public._unit_area(_unit) a);
END $$;

-- 2. Urgent visits: the control room may ask field officers and operations managers (the change itself is in part 4).
CREATE OR REPLACE FUNCTION public._user_full_name(_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.full_name::text FROM auth.users a JOIN public.candidates c ON c.mobile = substring(a.email FROM '^phone-([0-9]+)@') WHERE a.id = _user
   ORDER BY (c.status = 'active') DESC, coalesce(c.is_enabled, true) DESC, c.created_at DESC LIMIT 1 $$;

-- The requests the control room follows, with who answered and the finished visit.
CREATE OR REPLACE FUNCTION public.control_room_visit_requests(_show text DEFAULT 'open', _search text DEFAULT '', _page int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q text := btrim(coalesce(_search, ''));
BEGIN
  IF NOT public.deployment_can('view') THEN RAISE EXCEPTION 'You cannot see the visit requests.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH r AS MATERIALIZED (SELECT x.*, c.full_name, c.employee_code, c.mobile AS phone, u.code AS unit_code, v.check_in_at AS reached_at, v.check_out_at AS left_at, v.cancelled_at AS visit_cancelled,
        CASE WHEN x.status = 'declined' THEN 'refused' WHEN x.status = 'cancelled' OR v.cancelled_at IS NOT NULL THEN 'cancelled' WHEN x.status = 'completed' OR v.check_out_at IS NOT NULL THEN 'done' ELSE 'open' END AS grp
      FROM public.field_visit_requests x JOIN public.candidates c ON c.id = x.candidate_id JOIN public.units u ON u.id = x.unit_id LEFT JOIN public.field_visits v ON v.id = x.visit_id
     WHERE q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') z WHERE concat_ws(' ', c.full_name, c.employee_code, u.code, u.name) NOT ILIKE '%' || z || '%')),
    p AS (SELECT * FROM r WHERE _show = 'all' OR r.grp = _show ORDER BY r.created_at DESC, r.id LIMIT 25 OFFSET 25 * (greatest(coalesce(_page, 1), 1) - 1))
    SELECT jsonb_build_object('counts', jsonb_build_object('all', (SELECT count(*) FROM r), 'open', (SELECT count(*) FROM r WHERE grp = 'open'), 'done', (SELECT count(*) FROM r WHERE grp = 'done'), 'refused', (SELECT count(*) FROM r WHERE grp = 'refused'), 'cancelled', (SELECT count(*) FROM r WHERE grp = 'cancelled')),
      'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p.id, 'unit_id', p.unit_id, 'unit_code', p.unit_code, 'site', public._visit_site(p.unit_id), 'candidate_id', p.candidate_id, 'name', p.full_name, 'code', p.employee_code, 'mobile', nullif(p.phone, ''), 'priority', p.priority,
        'purpose', p.purpose, 'reason', p.reason, 'status', p.status, 'grp', p.grp, 'created_at', p.created_at, 'answered_at', p.acknowledged_at, 'reached_at', p.reached_at, 'done_at', p.left_at, 'decline_reason', p.decline_reason, 'no_answer_at', p.no_answer_at,
        'asked_by', public._user_full_name(p.requested_by))) ORDER BY p.created_at DESC, p.id) FROM p), '[]'::jsonb)));
END $$;

/* No answer: a deployment and an urgent visit ring again after 5, 10 and 15 minutes, then the sender is told to call. */
CREATE OR REPLACE FUNCTION public.deployment_alerts_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; v public.field_visit_requests; n int := 0;
BEGIN
  FOR d IN SELECT * FROM public.deployment_alerts WHERE status = 'sent' AND no_answer_at IS NULL AND last_ring_at <= now() - interval '5 minutes' FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF d.rings < 4 THEN
      UPDATE public.deployment_alerts SET rings = rings + 1, last_ring_at = now() WHERE id = d.id;
      PERFORM public._deployment_ring(d);
    ELSE
      UPDATE public.deployment_alerts SET no_answer_at = now() WHERE id = d.id;
      PERFORM public._deployment_tell(d, 'deployment:noanswer', 'No answer to the deployment alert', (SELECT full_name FROM public.candidates WHERE id = d.candidate_id) || ' did not answer. Please call. ' || public._deployment_line(d));
    END IF;
  END LOOP;
  FOR v IN SELECT * FROM public.field_visit_requests WHERE status = 'pending' AND priority = 'emergency' AND no_answer_at IS NULL AND last_ring_at <= now() - interval '5 minutes' AND created_at > now() - interval '1 day' FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF v.rings < 4 THEN
      UPDATE public.field_visit_requests SET rings = rings + 1, last_ring_at = now() WHERE id = v.id;
      PERFORM public._transport_ring(public.get_user_id_by_candidate(v.candidate_id), 'URGENT visit: please answer', public._visit_site(v.unit_id) || ' · ' || v.reason, '/admin/field-sense?visit=' || v.id);
    ELSE
      UPDATE public.field_visit_requests SET no_answer_at = now() WHERE id = v.id;
      PERFORM public._visit_tell(v.candidate_id, v.unit_id, v.id, 'field_visit:noanswer', 'No answer to the urgent visit', (SELECT full_name FROM public.candidates WHERE id = v.candidate_id) || ' did not answer. Please call. ' || public._visit_site(v.unit_id));
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- 3. The temporary guard's own page: where, when, and the way there.
CREATE OR REPLACE FUNCTION public.my_temporary_duty() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('employee_code', c.employee_code, 'full_name', c.full_name, 'starts_on', t.starts_on, 'ends_on', t.ends_on,
      'state', CASE WHEN NOT public.temporary_access_open(c.id) OR c.status NOT IN ('active', 'approved') OR NOT coalesce(c.is_enabled, true) THEN 'ended'
        WHEN (now() AT TIME ZONE 'Asia/Kolkata')::date < t.starts_on THEN 'upcoming'
        WHEN (now() AT TIME ZONE 'Asia/Kolkata')::date > t.ends_on THEN 'last_night' ELSE 'on' END,
      'days_left', greatest(t.ends_on - (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, 0),
      'site', u.name, 'address', coalesce(nullif(u.client_address, ''), nullif(concat_ws(', ', nullif(u.billing_address1, ''), nullif(u.billing_address2, '')), '')), 'role', d.name,
      'lat', u.latitude, 'lng', u.longitude, 'start_time', to_char(k.start_time, 'HH24:MI'), 'end_time', to_char(k.end_time, 'HH24:MI'),
      'shift_hours', coalesce((SELECT cu.shift_hours FROM public.candidate_units cu WHERE cu.candidate_id = c.id AND cu.unit_id = c.unit_id ORDER BY cu.is_primary DESC LIMIT 1),
        -- the contract's duty length, when the role has only one
        (SELECT CASE WHEN count(DISTINCT cr.shift_hours) = 1 THEN min(cr.shift_hours) END FROM public.client_contracts cc JOIN public.contract_resources cr ON cr.contract_id = cc.id
          WHERE cc.unit_id = c.unit_id AND cc.status = 'active' AND cr.designation_id = c.designation_id)),
      'officer', (SELECT jsonb_build_object('name', o.full_name, 'mobile', o.mobile) FROM public.candidates o WHERE o.status IN ('active', 'approved') AND o.id = coalesce(c.reports_to, k.candidate_id)))
    FROM public.candidates c LEFT JOIN public.temporary_access t ON t.candidate_id = c.id
    LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.designations d ON d.id = c.designation_id
    LEFT JOIN LATERAL (SELECT a.* FROM public.deployment_alerts a WHERE a.temp_unit_id = c.unit_id ORDER BY a.created_at DESC LIMIT 1) k ON true
   WHERE c.id = public.current_user_candidate_id() AND coalesce(c.employee_code, '') ~ '^TEMP[0-9]+$' $$;

-- 4. Small changes inside long functions; each one stops the release if the text is not there exactly once.
DO $$
DECLARE f text; fn oid;
  edits text[][] := ARRAY[
    ARRAY['visit_request_send', 'AND role_key = ''field_officer'' AND status', 'AND role_key IN (''field_officer'', ''operations_manager'') AND status'],
    ARRAY['visit_request_send', 'RAISE EXCEPTION ''Choose an active field officer'';', 'RAISE EXCEPTION ''Choose an active field officer or operations manager'';'],
    ARRAY['visit_request_send', 'public.is_admin_user() OR coalesce(public.current_user_role_key()', 'public.is_admin_user() OR public.deployment_can(''edit'') OR coalesce(public.current_user_role_key()'],
    -- Who may send is checked at the top of this function; the control room has no edit right on visits themselves.
    ARRAY['visit_request_send', '-- Sending again replaces the one that was not answered yet.', 'PERFORM set_config(''app.crm_deal'', ''on'', true);
  -- Sending again replaces the one that was not answered yet.'],
    ARRAY['visit_request_send', '_user := public.get_user_id_by_candidate(_candidate);', 'PERFORM set_config(''app.crm_deal'', '''', true);
  _user := public.get_user_id_by_candidate(_candidate);'],
    -- The request keeps the sender's login, so the name was never found.
    ARRAY['control_room_client_history', 'SELECT a.full_name FROM public.field_visit_requests q JOIN public.candidates a ON a.id = q.requested_by WHERE q.visit_id = p.id LIMIT 1', 'SELECT public._user_full_name(q.requested_by) FROM public.field_visit_requests q WHERE q.visit_id = p.id LIMIT 1'],
    ARRAY['enforce_salary_structure_permission', 'IF auth.uid() IS NULL THEN RETURN NEW; END IF;', 'IF auth.uid() IS NULL OR coalesce(current_setting(''app.crm_deal'', true), '''') = ''on'' THEN RETURN NEW; END IF;'],
    ARRAY['enforce_salary_weekly_off_permission', 'if auth.uid() is null or new.salary_wo_paid is null then return new; end if;', 'if auth.uid() is null or new.salary_wo_paid is null or coalesce(current_setting(''app.crm_deal'', true), '''') = ''on'' then return new; end if;'],
    -- Whoever accepted a deployment may send temporary guards for it, also an operations manager.
    ARRAY['create_temporary_employee', 'if auth.uid() is null or not public.current_user_can_submit_onboarding() then', 'if auth.uid() is null or not (public.current_user_can_submit_onboarding() or (not _from_attendance and public._deployment_opens_unit(_unit_id))) then'],
    ARRAY['create_temporary_employee', 'elsif not coalesce(public.current_user_can_onboard_unit(_unit_id), false) then', 'elsif not (coalesce(public.current_user_can_onboard_unit(_unit_id), false) or public._deployment_opens_unit(_unit_id)) then'],
    ARRAY['person_check', 'if auth.uid() is null or not public.current_user_can_submit_onboarding() then', 'if auth.uid() is null or not (public.current_user_can_submit_onboarding() or exists (select 1 from public.deployment_alerts d where d.candidate_id = public.current_user_candidate_id() and d.status = ''accepted'' and d.lines is not null)) then'],
    -- A posting that names its hours keeps them on the day it logs in: otherwise the sheet shows the guard on two lines.
    ARRAY['sync_self_punch_to_attendance_entry', 'HAVING count(DISTINCT r.shift_hours) > 1 AND bool_or(r.shift_hours = _line_shift)) THEN', 'HAVING bool_or(r.shift_hours = _line_shift) AND (count(DISTINCT r.shift_hours) > 1 OR EXISTS (SELECT 1 FROM public.candidate_units p WHERE p.candidate_id = NEW.candidate_id AND p.unit_id = NEW.unit_id AND p.designation_id = _designation_id AND p.shift_hours = _line_shift))) THEN'],
    -- Two approvals: an approver of the first step who adds a guard passes that step only; the last approver needs nobody.
    ARRAY['create_temporary_employee', 'if mine then
      update', 'if mine and not public.is_admin_user() and not exists (select 1 from public.workflow_steps st join public.workflow_definitions w on w.id = st.workflow_id
          where w.key = ''temporary_joining'' and st.is_active and public.workflow_step_matches(st.id, public.current_user_candidate_id(), ''billable'')
            and not exists (select 1 from public.workflow_steps z where z.workflow_id = st.workflow_id and z.is_active and z.step_order > st.step_order)) then
      perform public._temporary_joining_next(nid);
    elsif mine then
      update']];
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT p.oid INTO STRICT fn FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = edits[i][1];
    f := pg_get_functiondef(fn);
    CONTINUE WHEN position(edits[i][3] IN f) > 0; -- already in place
    IF (length(f) - length(replace(f, edits[i][2], ''))) <> length(edits[i][2]) THEN RAISE EXCEPTION 'Text not found once in %: %', edits[i][1], edits[i][2]; END IF;
    EXECUTE replace(f, edits[i][2], edits[i][3]);
  END LOOP;
  -- The last approver adding a guard: also counted when they are not on the first step.
  f := pg_get_functiondef('public.create_temporary_employee'::regproc);
  IF position('mine := public.is_admin_user() or exists (' IN f) > 0 THEN RETURN; END IF;
  IF position('mine := public.is_admin_user() or coalesce(public.workflow_step_matches(first_step, public.current_user_candidate_id(), ''billable''), false);' IN f) = 0 THEN RAISE EXCEPTION 'create_temporary_employee changed'; END IF;
  EXECUTE replace(f, 'mine := public.is_admin_user() or coalesce(public.workflow_step_matches(first_step, public.current_user_candidate_id(), ''billable''), false);',
    'mine := public.is_admin_user() or exists (select 1 from public.workflow_steps st join public.workflow_definitions w on w.id = st.workflow_id
       where w.key = ''temporary_joining'' and st.is_active and public.workflow_step_matches(st.id, public.current_user_candidate_id(), ''billable'')
         and (st.id = first_step or not exists (select 1 from public.workflow_steps z where z.workflow_id = st.workflow_id and z.is_active and z.step_order > st.step_order)));');
END $$;

-- Recruitment added the guard: their own step is done, the next approver is asked.
CREATE OR REPLACE FUNCTION public._temporary_joining_next(_candidate uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.approval_requests; nxt int; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO r FROM public.approval_requests WHERE entity_id = _candidate AND workflow_key = 'temporary_joining' AND status = 'pending' FOR UPDATE;
  IF r.id IS NULL THEN RETURN; END IF;
  SELECT min(s.step_order) INTO nxt FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id WHERE d.key = 'temporary_joining' AND s.is_active AND s.step_order > r.current_step;
  IF nxt IS NULL THEN RETURN; END IF;
  INSERT INTO public.approval_request_events(request_id, actor_id, step_order, action, note) VALUES (r.id, me, r.current_step, 'approved', 'Added by Recruitment');
  UPDATE public.approval_requests SET current_step = nxt, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  PERFORM public.approval_notify_step(r);
END $$;

-- 5. Recruitment first, then the HR head. Only when Workflow Manager still has the one old step.
INSERT INTO public.workflow_steps(workflow_id, key, name, description, step_order, is_active, action_label, approver_role_key, approver_role_keys, approver_department_id, approver_designation_ids)
SELECT w.id, 'hr_head', 'HR head approval', 'The HR head gives the final yes; then the guard gets the app for the chosen days', s.n + 1, true, 'Approve', 'hr', ARRAY['hr'], dp.id, ARRAY[dg.id]
  FROM public.workflow_definitions w
  CROSS JOIN LATERAL (SELECT max(step_order) n, count(*) c FROM public.workflow_steps x WHERE x.workflow_id = w.id AND x.is_active) s
  CROSS JOIN LATERAL (SELECT c.department_id, c.designation_id FROM public.candidates c JOIN public.departments d ON d.id = c.department_id JOIN public.designations g ON g.id = c.designation_id
     WHERE upper(btrim(d.name)) = 'HR' AND lower(btrim(g.name)) = 'head' AND c.status = 'active' AND coalesce(c.is_enabled, true) LIMIT 1) h
  JOIN public.departments dp ON dp.id = h.department_id JOIN public.designations dg ON dg.id = h.designation_id
 WHERE w.key = 'temporary_joining' AND s.c = 1 AND NOT EXISTS (SELECT 1 FROM public.workflow_steps x WHERE x.workflow_id = w.id AND x.key = 'hr_head');

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('_deployment_work_unit', '_deployment_roles', '_deployment_line', '_deployment_people', '_deployment_json', '_deployment_contract', '_deployment_temp_client', '_deployment_close_unused', '_deployment_opens_unit', '_temporary_joining_next', '_user_full_name', 'deployment_alerts_tick') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f); END LOOP;
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('deployment_request', 'deployment_available', 'control_room_client', 'control_room_visit_requests') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f); END LOOP;
END $$;

-- A temporary client is the result of a request, never the start of one.
DO $$ DECLARE f text := pg_get_functiondef('public.deployment_sites(text)'::regprocedure); BEGIN
  IF position('coalesce(u.is_temporary, false)' IN f) > 0 THEN RETURN; END IF;
  IF position('WHERE u.status = ''active'' AND NOT coalesce(k.is_own_company, false)' IN f) = 0 THEN RAISE EXCEPTION 'deployment_sites changed'; END IF;
  EXECUTE replace(f, 'WHERE u.status = ''active'' AND NOT coalesce(k.is_own_company, false)', 'WHERE u.status = ''active'' AND NOT coalesce(u.is_temporary, false) AND NOT coalesce(k.is_own_company, false)');
END $$;
