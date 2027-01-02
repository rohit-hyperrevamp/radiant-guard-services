-- Round 10 review (2-Jan-2027): a cancelled or refused deployment calls its people back and closes the temporary client;
-- one request is never live with two officers; details of an offer waiting for approval cannot change; loan and duty races.

-- Everybody asked for this temporary client is told and taken off: duties still to be done, and new people waiting for approval.
CREATE OR REPLACE FUNCTION public._deployment_call_off(d public.deployment_alerts, _why text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE a public.duty_assignments; n int := 0; was text := coalesce(current_setting('app.approval_engine', true), 'off'); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF d.temp_unit_id IS NULL THEN RETURN 0; END IF;
  FOR a IN UPDATE public.duty_assignments x SET status = 'cancelled', followed_up_at = coalesce(x.followed_up_at, now())
            WHERE x.unit_id = d.temp_unit_id AND x.status IN ('pending', 'accepted') AND x.end_date >= today RETURNING x.* LOOP
    n := n + 1;
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(a.candidate_id), 'duty_cancelled', 'Duty cancelled', public._duty_text(a) || coalesce(' · ' || _why, ''), '/admin/employee-dashboard', 'duty_assignment', a.id::text);
  END LOOP;
  PERFORM set_config('app.approval_engine', 'on', true);
  UPDATE public.candidates SET status = 'rejected', rejection_reason = left('The deployment was cancelled' || coalesce(': ' || _why, ''), 500) WHERE unit_id = d.temp_unit_id AND status = 'pending';
  PERFORM set_config('app.approval_engine', was, true);
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public._deployment_call_off(public.deployment_alerts, text) FROM public, anon, authenticated;


CREATE OR REPLACE FUNCTION public._deployment_close_unused(d deployment_alerts)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE was text := coalesce(current_setting('app.crm_deal', true), '');
BEGIN
  IF d.temp_unit_id IS NULL OR EXISTS (SELECT 1 FROM public.attendance_entries a WHERE a.unit_id = d.temp_unit_id) OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.unit_id = d.temp_unit_id AND c.status NOT IN ('rejected', 'draft'))
     OR EXISTS (SELECT 1 FROM public.duty_assignments a WHERE a.unit_id = d.temp_unit_id AND a.status IN ('pending', 'accepted', 'completed')) THEN RETURN; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  UPDATE public.client_contracts SET status = 'inactive' WHERE unit_id = d.temp_unit_id;
  UPDATE public.units SET status = 'inactive' WHERE id = d.temp_unit_id;
  PERFORM set_config('app.crm_deal', was, true);
END $function$;

CREATE OR REPLACE FUNCTION public.deployment_cancel(_id uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d public.deployment_alerts; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot cancel a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'Write why it is cancelled'; END IF;
  UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now(), done_note = left(why, 500) WHERE id = _id AND status IN ('sent', 'accepted') RETURNING * INTO d;
  IF d.id IS NULL THEN RAISE EXCEPTION 'This alert is already closed'; END IF;
  PERFORM public._deployment_call_off(d, left(why, 300));
  PERFORM public._deployment_close_unused(d);
  PERFORM public.transport_notify(public.get_user_id_by_candidate(d.candidate_id), 'own_deployment_cancelled', 'Deployment cancelled by the control room', public._deployment_line(d) || ' · ' || why, '/admin/deployment', 'deployment', d.id::text);
END $function$;

CREATE OR REPLACE FUNCTION public.deployment_answer(_id uuid, _accept boolean, _reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  IF NOT coalesce(_accept, false) THEN PERFORM public._deployment_call_off(d, left(why, 300)); PERFORM public._deployment_close_unused(d); END IF;
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public._deployment_tell(d, CASE WHEN _accept THEN 'deployment:accepted' ELSE 'deployment:declined' END, who || CASE WHEN _accept THEN ' accepted the deployment' ELSE ' cannot do the deployment' END,
    public._deployment_line(d) || coalesce(' · ' || CASE WHEN _accept THEN '' ELSE 'Reason: ' END || d.reply, ''));
  RETURN public._deployment_json(d, false);
END $function$;

CREATE OR REPLACE FUNCTION public.deployment_request(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  IF _from = today AND (_p ->> 'end')::time > (_p ->> 'start')::time AND (_p ->> 'end')::time <= (now() AT TIME ZONE 'Asia/Kolkata')::time THEN RAISE EXCEPTION 'This duty time is already over today. Change the first day or the time.'; END IF;
  IF length(_msg) < 3 THEN RAISE EXCEPTION 'Write a short message'; END IF;
  IF _place IS NOT NULL AND (_lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN 6 AND 38 OR _lng NOT BETWEEN 68 AND 98) THEN RAISE EXCEPTION 'The new place needs its map location in India. Paste the map link or type latitude and longitude.'; END IF;
  IF EXISTS (SELECT 1 FROM public.deployment_alerts x WHERE x.candidate_id = _cand AND x.unit_id = _unit AND x.status IN ('sent', 'accepted') AND x.place_name IS NOT DISTINCT FROM _place
      AND x.start_date <= _to AND x.end_date >= _from) THEN RAISE EXCEPTION 'This person already has an open request for this place on these days'; END IF;
  IF _rep IS NOT NULL THEN
    -- The first person may have accepted while this form was open.
    PERFORM 1 FROM public.deployment_alerts WHERE id = _rep FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.deployment_alerts WHERE id = _rep AND status IN ('accepted', 'done')) THEN RAISE EXCEPTION 'The first person has accepted meanwhile. Close this and look at the request again.'; END IF;
    UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now() WHERE id = _rep AND status = 'sent'; END IF;
  INSERT INTO public.deployment_alerts(candidate_id, unit_id, people_needed, start_date, end_date, start_time, end_time, asked_by, message, sent_by, sent_by_user, replaces_id, request_key, lines, place_name, place_address, lat, lng)
  VALUES (_cand, _unit, n, _from, _to, (_p ->> 'start')::time, (_p ->> 'end')::time, coalesce(_p ->> 'asked_by', 'call'), left(_msg, 500), me, auth.uid(), _rep, _key, out_lines,
    left(_place, 120), CASE WHEN _place IS NOT NULL THEN left(nullif(btrim(coalesce(_p -> 'place' ->> 'address', '')), ''), 300) END, CASE WHEN _place IS NOT NULL THEN _lat END, CASE WHEN _place IS NOT NULL THEN _lng END) RETURNING * INTO d;
  u := public.get_user_id_by_candidate(_cand);
  PERFORM public.transport_notify(u, 'own_deployment', 'Control Room Alert: temporary deployment', public._deployment_line(d) || ' · ' || d.message, '/admin/deployment?duty=' || d.id, 'deployment', d.id::text);
  PERFORM public._deployment_ring(d);
  RETURN jsonb_build_object('id', d.id, 'has_app', EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = u));
END $function$;

CREATE OR REPLACE FUNCTION public.deployment_send(_candidate uuid, _unit uuid, _people integer, _from date, _to date, _time time without time zone, _asked_by text, _message text, _replaces uuid DEFAULT NULL::uuid, _request_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d public.deployment_alerts; me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; u uuid;
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot send a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF _request_key IS NOT NULL THEN -- the same tap sent twice is one alert
    PERFORM pg_advisory_xact_lock(hashtextextended('deployment:' || _request_key, 0));
    SELECT * INTO d FROM public.deployment_alerts WHERE request_key = _request_key AND sent_by_user = auth.uid();
    IF FOUND THEN RETURN jsonb_build_object('id', d.id, 'has_app', true); END IF;
  END IF;
  IF _candidate = me THEN RAISE EXCEPTION 'Choose somebody else, not yourself'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public._control_room_scope() s WHERE s.id = _candidate) THEN RAISE EXCEPTION 'Choose an active employee'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units x WHERE x.id = _unit AND x.status = 'active') THEN RAISE EXCEPTION 'Choose an active client'; END IF;
  IF _people IS NULL OR _people NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Enter how many guards are needed, 1 to 50'; END IF;
  IF _from IS NULL OR _from < today THEN RAISE EXCEPTION 'The first day can be today or later'; END IF;
  IF coalesce(_to, _from) < _from OR coalesce(_to, _from) > _from + 91 THEN RAISE EXCEPTION 'Check the last day (at most 3 months)'; END IF;
  IF length(btrim(coalesce(_message, ''))) < 3 THEN RAISE EXCEPTION 'Write a short message'; END IF;
  IF EXISTS (SELECT 1 FROM public.deployment_alerts x WHERE x.candidate_id = _candidate AND x.unit_id = _unit AND x.status IN ('sent', 'accepted')) THEN
    RAISE EXCEPTION 'This person already has an open alert for this client'; END IF;
  IF _replaces IS NOT NULL THEN
    -- The first person may have accepted while this form was open.
    PERFORM 1 FROM public.deployment_alerts WHERE id = _replaces FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.deployment_alerts WHERE id = _replaces AND status IN ('accepted', 'done')) THEN RAISE EXCEPTION 'The first person has accepted meanwhile. Close this and look at the request again.'; END IF;
    UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now() WHERE id = _replaces AND status = 'sent';
  END IF;
  INSERT INTO public.deployment_alerts(candidate_id, unit_id, people_needed, start_date, end_date, start_time, asked_by, message, sent_by, sent_by_user, replaces_id, request_key)
  VALUES (_candidate, _unit, _people, _from, coalesce(_to, _from), _time, coalesce(_asked_by, 'call'), left(btrim(_message), 500), me, auth.uid(), _replaces, _request_key) RETURNING * INTO d;
  u := public.get_user_id_by_candidate(_candidate);
  PERFORM public.transport_notify(u, 'own_deployment', 'Control Room Alert: temporary deployment', public._deployment_line(d) || ' · ' || d.message, '/admin/deployment?duty=' || d.id, 'deployment', d.id::text);
  PERFORM public._deployment_ring(d);
  RETURN jsonb_build_object('id', d.id, 'has_app', EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = u));
END $function$;

CREATE OR REPLACE FUNCTION public.deployment_people(_kind text DEFAULT 'field_officer'::text, _state text DEFAULT ''::text, _district text DEFAULT ''::text, _search text DEFAULT ''::text, _unit uuid DEFAULT NULL::uuid, _page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q text := btrim(coalesce(_search, '')); ulat float8; ulng float8; me uuid := public.current_user_candidate_id();
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot send a deployment alert.' USING ERRCODE = '42501'; END IF;
  SELECT u.latitude, u.longitude INTO ulat, ulng FROM public.units u WHERE u.id = _unit;
  RETURN (WITH s AS MATERIALIZED (SELECT * FROM public._control_room_scope() x WHERE x.kind = _kind AND x.id IS DISTINCT FROM me),
    pu AS MATERIALIZED (
        SELECT s.id, v.unit_id FROM s CROSS JOIN LATERAL public._visit_units(s.id) v WHERE _kind IN ('field_officer', 'ops')
        UNION SELECT s.id, c.unit_id FROM s JOIN public.candidates c ON c.id = s.id WHERE _kind NOT IN ('field_officer', 'ops') AND c.unit_id IS NOT NULL),
    ua AS MATERIALIZED (SELECT n.unit_id, a.state, a.district FROM (SELECT DISTINCT unit_id FROM pu) n CROSS JOIN LATERAL public._unit_area(n.unit_id) a),
    ar AS MATERIALIZED (SELECT DISTINCT pu.id, ua.state, ua.district FROM pu JOIN ua ON ua.unit_id = pu.unit_id),
    r AS MATERIALIZED (SELECT c.id, c.full_name AS name, c.employee_code AS code, g.name AS role, c.role_key, CASE WHEN s.show_mobile THEN nullif(c.mobile, '') END AS mobile, u.name AS site,
        coalesce(d.on_duty, false) AS on_duty,
        CASE WHEN d.on_duty AND ulat IS NOT NULL AND ulng IS NOT NULL AND coalesce(p.last_lat, p.check_in_lat) IS NOT NULL
          THEN round((public.geo_distance_m(ulat, ulng, coalesce(p.last_lat, p.check_in_lat)::float8, coalesce(p.last_lng, p.check_in_lng)::float8) / 1000)::numeric, 1) END AS km
      FROM s JOIN public.candidates c ON c.id = s.id LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.units u ON u.id = c.unit_id
      LEFT JOIN public._control_room_duties() d ON d.candidate_id = s.id LEFT JOIN public.self_attendance_punches p ON p.id = d.punch_id
      WHERE (coalesce(_state, '') = '' OR c.id IN (SELECT ar.id FROM ar WHERE ar.state = _state AND (coalesce(_district, '') = '' OR ar.district = _district)))
        AND (q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') w WHERE concat_ws(' ', c.employee_code, c.full_name, u.name) NOT ILIKE '%' || w || '%'))),
    pg AS MATERIALIZED (SELECT r.*, row_number() OVER (ORDER BY (r.code = q) DESC, r.on_duty DESC, r.km NULLS LAST, r.name, r.id) rn FROM r ORDER BY rn LIMIT 30 OFFSET 30 * (greatest(coalesce(_page, 1), 1) - 1)),
    -- The phone, the areas and the open alerts are looked up only for the 30 people shown.
    pp AS (SELECT pg.*, EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = public.get_user_id_by_candidate(pg.id)) AS has_app,
        (SELECT string_agg(z.district, ', ' ORDER BY z.district) FROM (SELECT DISTINCT ar.district FROM ar WHERE ar.id = pg.id AND ar.district IS NOT NULL) z) AS areas,
        (SELECT count(*) FROM public.deployment_alerts o WHERE o.candidate_id = pg.id AND o.status IN ('sent', 'accepted')) AS open_alerts FROM pg)
    SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'on_duty', (SELECT count(*) FROM r WHERE r.on_duty),
      'states', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.state, 'n', x.n) ORDER BY x.state) FROM (SELECT state, count(DISTINCT id) n FROM ar WHERE state IS NOT NULL GROUP BY state) x), '[]'::jsonb),
      'districts', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.district, 'n', x.n) ORDER BY x.district) FROM (SELECT district, count(DISTINCT id) n FROM ar WHERE district IS NOT NULL AND state = _state GROUP BY district) x), '[]'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(p) - 'rn') ORDER BY p.rn) FROM pp p), '[]'::jsonb)));
END $function$;

CREATE OR REPLACE FUNCTION public.duty_assign(_candidate uuid, _unit uuid, _date date, _shift text, _start time without time zone, _designation uuid, _note text DEFAULT NULL::text, _replaces uuid DEFAULT NULL::uuid, _end date DEFAULT NULL::date, _duty_hours integer DEFAULT NULL::integer, _is_ot boolean DEFAULT false, _ot_hours integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); _hours int; _length int; _row public.duty_assignments; _by text;
        _to date := coalesce(_end, _date); _self boolean := (_candidate = me);
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RAISE EXCEPTION 'You can send duties only to your own sites'; END IF;
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Pick today or a later date'; END IF;
  IF _to < _date THEN RAISE EXCEPTION 'The last day cannot be before the first day'; END IF;
  IF _to > _date + 62 THEN RAISE EXCEPTION 'A duty can run for at most two months'; END IF;
  IF _designation IS NULL THEN RAISE EXCEPTION 'Choose the role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.status = 'active' AND coalesce(c.is_enabled, true)) THEN
    RAISE EXCEPTION 'This employee is not active';
  END IF;
  -- The same role can be on the contract with two duty lengths: the chosen one, else (older app) the first.
  SELECT r.shift_hours INTO _hours FROM public.duty_assign_site_roles(_unit) r
   WHERE r.designation_id = _designation AND (_duty_hours IS NULL OR r.shift_hours = _duty_hours) LIMIT 1;
  IF _hours IS NULL THEN RAISE EXCEPTION 'This role is not on the site''s contract'; END IF;
  IF coalesce(_is_ot, false) AND (_ot_hours IS NULL OR _ot_hours < 1 OR _ot_hours > _hours) THEN
    RAISE EXCEPTION 'Choose how many hours of OT, from 1 to %', _hours;
  END IF;
  _length := CASE WHEN _is_ot THEN _ot_hours ELSE _hours END;
  -- Two officers sending the same person at the same moment wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('duty:' || _candidate::text, 0));
  IF EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = _candidate
              AND d.status IN ('pending','accepted') AND d.id IS DISTINCT FROM _replaces
              AND d.duty_date <= _to + 1 AND d.end_date >= _date - 1
              AND public.duty_times_clash(_date, _to, _start, _length, d.duty_date, d.end_date, d.start_time, coalesce(d.ot_hours, d.duty_hours))) THEN
    RAISE EXCEPTION 'This person already has a duty at that time. One person can be at one place at a time - choose a start time after that duty ends.';
  END IF;
  IF _replaces IS NOT NULL THEN
    UPDATE public.duty_assignments SET followed_up_at = coalesce(followed_up_at, now()),
      status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
     WHERE id = _replaces AND (assigned_by = me OR public.is_admin_user());
  END IF;
  INSERT INTO public.duty_assignments (candidate_id, unit_id, duty_date, end_date, shift, start_time, duty_hours, designation_id, note, assigned_by, replaces_id, is_ot, ot_hours)
  VALUES (_candidate, _unit, _date, _to, _shift, _start, _hours, _designation, nullif(trim(_note),''), me, _replaces, coalesce(_is_ot, false), CASE WHEN _is_ot THEN _ot_hours END)
  RETURNING * INTO _row;
  IF _self THEN
    PERFORM public._duty_accept_posting(_row);
    UPDATE public.duty_assignments SET status = 'accepted', responded_at = now() WHERE id = _row.id;
  ELSE
    SELECT full_name INTO _by FROM public.candidates WHERE id = me;
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_candidate), 'duty_assigned',
      CASE WHEN _is_ot THEN 'OT duty from ' ELSE 'New duty from ' END || coalesce(_by, 'your field officer'), public._duty_text(_row),
      '/admin/employee-dashboard', 'duty_assignment', _row.id::text);
  END IF;
  RETURN _row.id;
END $function$;

CREATE OR REPLACE FUNCTION public.rec_candidates_before()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if tg_op = 'INSERT' and (new.code is null or new.code = '') then
    new.code := 'REC' || nextval('public.rec_candidate_code_seq');
  end if;
  if tg_op = 'UPDATE' then
    -- The approver agreed to these details: they stay as they are until the offer is sent back.
    if old.stage = 'pending_onboarding' and new.stage = 'pending_onboarding' and new.employee_details is distinct from old.employee_details then
      raise exception 'The offer is waiting for approval, so the employee details cannot be changed now. Ask the approver to send it back first.';
    end if;
    new.updated_at := now();
    if new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
  end if;
  return new;
end; $function$;

CREATE OR REPLACE FUNCTION public.asset_delete_loan_payment(_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _pay public.property_loan_payments%ROWTYPE; _loan public.property_loans%ROWTYPE; _after numeric;
BEGIN
  SELECT * INTO _pay FROM public.property_loan_payments WHERE id = _payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Repayment not found'; END IF;
  SELECT * INTO _loan FROM public.property_loans WHERE id = _pay.loan_id FOR UPDATE;
  DELETE FROM public.property_loan_payments WHERE id = _payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This repayment was already removed'; END IF; -- two people at once: the principal goes back only once
  _after := CASE WHEN _loan.outstanding_amount IS NULL THEN NULL ELSE round(_loan.outstanding_amount + _pay.principal, 2) END;
  UPDATE public.property_loans
     SET outstanding_amount = _after,
         status = CASE WHEN status = 'closed' AND coalesce(_after, 0) > 0 THEN 'active' ELSE status END
   WHERE id = _pay.loan_id;
  RETURN jsonb_build_object('outstanding', _after);
END $function$;
