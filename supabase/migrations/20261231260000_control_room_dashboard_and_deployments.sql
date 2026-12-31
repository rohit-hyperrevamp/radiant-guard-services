-- Owner 31-Dec: a dashboard for the control room (who works today, client visits week by week) and
-- "temporary deployment" alerts: the control room sends a person to a client, the phone rings full screen,
-- the person accepts or refuses with a reason, places guards there and reports it done.

-- 1. Where a client is. Two spellings of the same state are one state.
CREATE OR REPLACE FUNCTION public._unit_area(_unit uuid) RETURNS TABLE(state text, district text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE lower(x.s) WHEN 'gujrat' THEN 'Gujarat' WHEN 'rajsthan' THEN 'Rajasthan' ELSE initcap(x.s) END, initcap(x.d)
    FROM (SELECT coalesce(nullif(btrim(u.client_state), ''), nullif(btrim(u.billing_state), '')) s,
                 coalesce(nullif(btrim(u.client_district), ''), nullif(btrim(u.client_city), ''), nullif(btrim(u.billing_district), ''), nullif(btrim(u.billing_city), '')) d
            FROM public.units u WHERE u.id = _unit) x $$;

-- 2. Everybody the viewer may see, and how today looks for each of them.
--    live = on duty now, present = came today (duty ended, or marked on the sheet), absent = marked absent, cannot come,
--    or expected and not started; field officers and drivers start duty in the app, so "not started" is absent for them.
CREATE OR REPLACE FUNCTION public._control_room_today() RETURNS TABLE(id uuid, kind text, state text, in_at timestamptz, show_mobile boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH t AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date today),
  s AS MATERIALIZED (SELECT * FROM public._control_room_scope()),
  d AS MATERIALIZED (SELECT x.*, p.check_in_at FROM public._control_room_duties() x JOIN public.self_attendance_punches p ON p.id = x.punch_id),
  m AS MATERIALIZED (SELECT candidate_id FROM public._control_room_missing()),
  e AS MATERIALIZED (SELECT a.candidate_id, bool_or(a.code IN ('P','HD','PH') OR coalesce(a.ot_hours, 0) > 0) came, bool_or(a.code = 'A') away,
           bool_or(coalesce(a.code, '') NOT IN ('', 'A', 'P', 'HD', 'PH')) off
         FROM public.attendance_entries a CROSS JOIN t WHERE a.entry_date = t.today GROUP BY a.candidate_id)
  SELECT s.id, s.kind,
    CASE WHEN d.on_duty THEN 'live'
         WHEN (d.candidate_id IS NOT NULL AND d.duty_date = t.today) OR e.came THEN 'present'
         WHEN e.off THEN 'leave'
         WHEN e.away OR m.candidate_id IS NOT NULL OR s.kind IN ('field_officer', 'driver') THEN 'absent'
         ELSE 'unmarked' END,
    d.check_in_at, s.show_mobile
    FROM s CROSS JOIN t LEFT JOIN d ON d.candidate_id = s.id LEFT JOIN m ON m.candidate_id = s.id LEFT JOIN e ON e.candidate_id = s.id $$;

-- 3. Access: the dashboard follows "Control room", the alerts have their own switch (View = see, Edit = send).
CREATE OR REPLACE FUNCTION public.deployment_can(_action text DEFAULT 'view') RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND public.guard_absence_access_allowed()
     AND (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('field_sense', 'deployments', CASE WHEN _action = 'edit' THEN 'edit' ELSE 'view' END), false)) $$;
CREATE OR REPLACE FUNCTION public._control_dashboard_can() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND public.guard_absence_access_allowed()
     AND (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('field_sense', 'control_room', 'view'), false) OR public.deployment_can('view')) $$;

INSERT INTO public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT v.r, 'field_sense', 'deployments', true, v.e, false, false FROM (VALUES ('control_center_head', true), ('leadership', false)) v(r, e)
 WHERE EXISTS (SELECT 1 FROM public.roles x WHERE x.key = v.r)
   AND NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_key = v.r AND p.module_key = 'field_sense' AND p.sub_module_key = 'deployments');

CREATE OR REPLACE FUNCTION public.control_room_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public._control_dashboard_can() THEN RAISE EXCEPTION 'You cannot see the control room dashboard.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('at', now(), 'kinds', coalesce((SELECT jsonb_object_agg(k.kind, k.j) FROM (
    SELECT x.kind, jsonb_build_object('total', count(*), 'live', count(*) FILTER (WHERE x.state = 'live'),
      'present', count(*) FILTER (WHERE x.state IN ('live', 'present')), 'absent', count(*) FILTER (WHERE x.state = 'absent'),
      'leave', count(*) FILTER (WHERE x.state = 'leave'), 'unmarked', count(*) FILTER (WHERE x.state = 'unmarked')) j
      FROM public._control_room_today() x GROUP BY x.kind) k), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.control_room_today_list(_kind text, _state text, _search text DEFAULT '', _page int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q text := btrim(coalesce(_search, ''));
BEGIN
  IF NOT public._control_dashboard_can() THEN RAISE EXCEPTION 'You cannot see the control room dashboard.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH r AS (
      SELECT c.id, c.full_name AS name, c.employee_code AS code, x.kind, x.state, x.in_at, u.name AS site, a.state AS area_state, a.district,
             CASE WHEN x.show_mobile THEN nullif(c.mobile, '') END AS mobile
        FROM public._control_room_today() x JOIN public.candidates c ON c.id = x.id LEFT JOIN public.units u ON u.id = c.unit_id
        LEFT JOIN LATERAL public._unit_area(u.id) a ON true
       WHERE (coalesce(_kind, 'all') = 'all' OR x.kind = _kind)
         AND (coalesce(_state, 'all') = 'all' OR x.state = _state OR (_state = 'present' AND x.state = 'live'))
         AND (q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') w
              WHERE concat_ws(' ', c.employee_code, c.full_name, u.name, u.code, a.state, a.district) NOT ILIKE '%' || w || '%')))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(p)))
      FROM (SELECT * FROM r ORDER BY (code = q) DESC, name, id LIMIT 50 OFFSET 50 * (greatest(coalesce(_page, 1), 1) - 1)) p), '[]'::jsonb)));
END $$;

-- 4. Client visits and client meetings, week by week (Monday to Sunday, India), with the four weeks before.
CREATE OR REPLACE FUNCTION public.control_room_client_visits(_week date DEFAULT NULL, _show text DEFAULT 'all', _state text DEFAULT '', _district text DEFAULT '', _search text DEFAULT '', _page int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE w date := date_trunc('week', coalesce(_week, (now() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp)::date; q text := btrim(coalesce(_search, '')); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NOT public._control_dashboard_can() THEN RAISE EXCEPTION 'You cannot see the control room dashboard.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH u AS MATERIALIZED (
      SELECT x.id, x.code, x.name, k.name AS org, a.state, a.district FROM public.units x LEFT JOIN public.customers k ON k.id = x.customer_id
        CROSS JOIN LATERAL public._unit_area(x.id) a
       WHERE x.status = 'active' AND NOT coalesce(k.is_own_company, false)
         AND EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.unit_id = x.id AND cc.status = 'active' AND coalesce(cc.record_type, 'client') = 'client')),
    v AS MATERIALIZED (
      SELECT f.unit_id, f.purpose = 'client_meeting' AS met, f.check_out_at, f.check_out_at IS NULL AND f.hold_at IS NULL AND f.visit_date = today AS there,
             (f.check_out_at AT TIME ZONE 'Asia/Kolkata')::date AS day, c.full_name AS who
        FROM public.field_visits f JOIN public.candidates c ON c.id = f.candidate_id WHERE f.cancelled_at IS NULL),
    n AS MATERIALIZED (
      SELECT v.unit_id, count(*) FILTER (WHERE NOT v.met AND v.day BETWEEN w AND w + 6) visits, count(*) FILTER (WHERE v.met AND v.day BETWEEN w AND w + 6) meetings,
        jsonb_build_array(count(*) FILTER (WHERE v.met AND v.day BETWEEN w - 28 AND w - 22), count(*) FILTER (WHERE v.met AND v.day BETWEEN w - 21 AND w - 15),
          count(*) FILTER (WHERE v.met AND v.day BETWEEN w - 14 AND w - 8), count(*) FILTER (WHERE v.met AND v.day BETWEEN w - 7 AND w - 1)) past,
        max(v.check_out_at) last_visit, max(v.check_out_at) FILTER (WHERE v.met) last_meeting, bool_or(v.there) there,
        string_agg(DISTINCT v.who, ', ') FILTER (WHERE v.day BETWEEN w AND w + 6) who
        FROM v GROUP BY v.unit_id),
    o AS MATERIALIZED (SELECT s.unit_id, string_agg(c.full_name, ', ' ORDER BY c.full_name) officers FROM public.field_officer_scope s JOIN public.candidates c ON c.id = s.candidate_id AND c.is_enabled AND c.status = 'active' GROUP BY s.unit_id),
    r AS MATERIALIZED (
      SELECT u.*, coalesce(n.visits, 0) visits, coalesce(n.meetings, 0) meetings, coalesce(n.past, '[0,0,0,0]'::jsonb) past, n.last_visit, n.last_meeting, n.who, coalesce(n.there, false) there, o.officers
        FROM u LEFT JOIN n ON n.unit_id = u.id LEFT JOIN o ON o.unit_id = u.id),
    f AS (SELECT * FROM r WHERE (coalesce(_state, '') = '' OR r.state = _state) AND (coalesce(_district, '') = '' OR r.district = _district)
       AND (q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') z WHERE concat_ws(' ', r.code, r.name, r.org, r.state, r.district, r.officers) NOT ILIKE '%' || z || '%'))),
    s AS (SELECT * FROM f WHERE CASE _show WHEN 'met' THEN f.meetings > 0 WHEN 'visited' THEN f.visits > 0 WHEN 'none' THEN f.meetings = 0 AND f.visits = 0 WHEN 'there' THEN f.there ELSE true END)
    SELECT jsonb_build_object('week', w, 'this_week', w = date_trunc('week', today::timestamp)::date,
      'clients', (SELECT count(*) FROM f), 'visited', (SELECT count(*) FROM f WHERE visits > 0), 'met', (SELECT count(*) FROM f WHERE meetings > 0),
      'none', (SELECT count(*) FROM f WHERE meetings = 0 AND visits = 0), 'there', (SELECT count(*) FROM f WHERE f.there),
      'visits', (SELECT coalesce(sum(visits), 0) FROM f), 'meetings', (SELECT coalesce(sum(meetings), 0) FROM f), 'total', (SELECT count(*) FROM s),
      'states', coalesce((SELECT jsonb_agg(x.state ORDER BY x.state) FROM (SELECT DISTINCT state FROM u WHERE state IS NOT NULL) x), '[]'::jsonb),
      'districts', coalesce((SELECT jsonb_agg(x.district ORDER BY x.district) FROM (SELECT DISTINCT district FROM u WHERE district IS NOT NULL AND (coalesce(_state, '') = '' OR u.state = _state)) x), '[]'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT * FROM s ORDER BY (s.code = q) DESC, s.there DESC, s.meetings DESC, s.visits DESC, s.last_visit DESC NULLS LAST, s.name, s.id
         LIMIT 25 OFFSET 25 * (greatest(coalesce(_page, 1), 1) - 1)) p), '[]'::jsonb)));
END $$;

-- 5. Temporary deployment alerts.
CREATE TABLE IF NOT EXISTS public.deployment_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id), unit_id uuid NOT NULL REFERENCES public.units(id),
  people_needed int NOT NULL CHECK (people_needed BETWEEN 1 AND 50),
  start_date date NOT NULL, end_date date NOT NULL, start_time time, asked_by text NOT NULL DEFAULT 'call' CHECK (asked_by IN ('call', 'email', 'other')),
  message text NOT NULL CHECK (length(btrim(message)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'declined', 'done', 'cancelled')),
  sent_by uuid REFERENCES public.candidates(id), sent_by_user uuid NOT NULL, reply text, responded_at timestamptz,
  placed int, done_note text, done_at timestamptz, cancelled_at timestamptz, replaces_id uuid REFERENCES public.deployment_alerts(id),
  rings int NOT NULL DEFAULT 1, last_ring_at timestamptz NOT NULL DEFAULT now(), no_answer_at timestamptz, request_key uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), CHECK (end_date >= start_date));
CREATE INDEX IF NOT EXISTS deployment_alerts_person ON public.deployment_alerts(candidate_id, status);
CREATE INDEX IF NOT EXISTS deployment_alerts_created ON public.deployment_alerts(created_at DESC);
ALTER TABLE public.deployment_alerts ENABLE ROW LEVEL SECURITY; -- no policy: read and written only through the functions below
REVOKE ALL ON public.deployment_alerts FROM anon, authenticated;
DROP TRIGGER IF EXISTS zz_audit ON public.deployment_alerts;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.deployment_alerts FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('field_sense');

/* The guards this alert brought: temporary guards added by the person, and people sent there on duty by the person. */
CREATE OR REPLACE FUNCTION public._deployment_people(d public.deployment_alerts) RETURNS TABLE(name text, code text, how text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.full_name::text, nullif(c.employee_code, '')::text, 'temporary', CASE WHEN c.status IN ('active', 'approved') THEN 'ready' WHEN c.status = 'pending' THEN 'waiting' ELSE 'sent_back' END
    FROM public.candidates c WHERE d.status IN ('accepted', 'done', 'cancelled') AND d.responded_at IS NOT NULL AND c.unit_id = d.unit_id AND c.created_by = public.get_user_id_by_candidate(d.candidate_id)
     AND c.onboarding_details ->> 'hire_kind' = 'temporary' AND c.created_at BETWEEN d.responded_at AND coalesce(d.done_at, d.cancelled_at, now())
  UNION ALL
  SELECT c.full_name::text, nullif(c.employee_code, '')::text, 'duty', CASE a.status WHEN 'pending' THEN 'waiting' ELSE 'ready' END
    FROM public.duty_assignments a JOIN public.candidates c ON c.id = a.candidate_id
   WHERE d.status IN ('accepted', 'done', 'cancelled') AND d.responded_at IS NOT NULL AND a.assigned_by = d.candidate_id AND a.unit_id = d.unit_id AND a.status IN ('pending', 'accepted', 'completed')
     AND a.created_at BETWEEN d.responded_at AND coalesce(d.done_at, d.cancelled_at, now()) $$;

CREATE OR REPLACE FUNCTION public._deployment_json(d public.deployment_alerts, _mobile boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('id', d.id, 'status', d.status, 'candidate_id', c.id, 'name', c.full_name, 'code', c.employee_code, 'role_key', coalesce(nullif(c.role_key, ''), 'guard'), 'role', g.name,
    'mobile', CASE WHEN _mobile THEN nullif(c.mobile, '') END, 'unit_id', u.id, 'unit_code', u.code, 'site', public._visit_site(u.id), 'address', nullif(btrim(u.client_address), ''), 'lat', u.latitude, 'lng', u.longitude,
    'state', a.state, 'district', a.district, 'people_needed', d.people_needed, 'start_date', d.start_date, 'end_date', d.end_date, 'start_time', to_char(d.start_time, 'HH24:MI'), 'asked_by', d.asked_by,
    'message', d.message, 'sent_by', coalesce(b.full_name, 'Control room'), 'sent_by_mobile', CASE WHEN NOT _mobile THEN nullif(b.mobile, '') END, 'created_at', d.created_at, 'reply', d.reply, 'responded_at', d.responded_at, 'no_answer_at', d.no_answer_at,
    'placed', d.placed, 'done_note', d.done_note, 'done_at', d.done_at, 'cancelled_at', d.cancelled_at, 'rings', d.rings,
    'people', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(p)) ORDER BY p.name) FROM public._deployment_people(d) p), '[]'::jsonb),
    'sent_again', CASE WHEN EXISTS (SELECT 1 FROM public.deployment_alerts n WHERE n.replaces_id = d.id) THEN true END))
  FROM public.candidates c CROSS JOIN public.units u CROSS JOIN LATERAL public._unit_area(u.id) a
  LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.candidates b ON b.id = d.sent_by
  WHERE c.id = d.candidate_id AND u.id = d.unit_id $$;

CREATE OR REPLACE FUNCTION public._deployment_line(d public.deployment_alerts) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public._visit_site(d.unit_id) || ' · ' || d.people_needed || CASE WHEN d.people_needed = 1 THEN ' guard' ELSE ' guards' END || ' from ' || to_char(d.start_date, 'DD Mon') || coalesce(', ' || to_char(d.start_time, 'FMHH12:MI AM'), '') $$;

/* The sender and everybody in the control room hear the answer. */
CREATE OR REPLACE FUNCTION public._deployment_tell(d public.deployment_alerts, _type text, _title text, _msg text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT x.uid FROM (SELECT d.sent_by_user uid UNION
      SELECT public.get_user_id_by_candidate(c.id) FROM public.candidates c
       WHERE c.is_enabled AND c.status IN ('active', 'approved') AND c.role_key IN (SELECT p.role_key FROM public.role_permissions p WHERE p.module_key = 'field_sense' AND p.sub_module_key = 'control_room' AND p.can_view)) x WHERE x.uid IS NOT NULL LOOP
    PERFORM public.transport_notify(r.uid, _type, _title, _msg, '/admin/field-sense/deployments?id=' || d.id, 'deployment', d.id::text);
  END LOOP;
EXCEPTION WHEN others THEN RAISE WARNING 'deployment notice: %', SQLERRM; -- a notice never stops the answer
END $$;

CREATE OR REPLACE FUNCTION public._deployment_ring(d public.deployment_alerts) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  -- "duty=" is the link phones already open full screen on a locked phone, so no new app is needed.
  PERFORM public._transport_ring(public.get_user_id_by_candidate(d.candidate_id), 'Control Room Alert: temporary deployment', public._deployment_line(d) || ' · ' || d.message, '/admin/deployment?duty=' || d.id);
EXCEPTION WHEN others THEN RAISE WARNING 'deployment ring: %', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION public.deployment_sites(_q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q text := btrim(coalesce(_q, ''));
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot send a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF length(q) < 2 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
    SELECT u.id, u.code, public._visit_site(u.id) AS name, a.state, a.district FROM public.units u LEFT JOIN public.customers k ON k.id = u.customer_id CROSS JOIN LATERAL public._unit_area(u.id) a
     WHERE u.status = 'active' AND NOT coalesce(k.is_own_company, false)
       AND NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') z WHERE concat_ws(' ', u.code, u.name, u.alias_name, k.name, a.district) NOT ILIKE '%' || z || '%')
     ORDER BY (upper(u.code) = upper(q)) DESC, u.name LIMIT 20) x), '[]'::jsonb);
END $$;

/* Whom to send: by kind, state, district and name; on duty first, then the nearest to the client. */
CREATE OR REPLACE FUNCTION public.deployment_people(_kind text DEFAULT 'field_officer', _state text DEFAULT '', _district text DEFAULT '', _search text DEFAULT '', _unit uuid DEFAULT NULL, _page int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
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
    r AS MATERIALIZED (SELECT c.id, c.full_name AS name, c.employee_code AS code, g.name AS role, CASE WHEN s.show_mobile THEN nullif(c.mobile, '') END AS mobile, u.name AS site,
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
END $$;

CREATE OR REPLACE FUNCTION public.deployment_send(_candidate uuid, _unit uuid, _people int, _from date, _to date, _time time, _asked_by text, _message text, _replaces uuid DEFAULT NULL, _request_key uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
    UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now() WHERE id = _replaces AND status = 'sent';
  END IF;
  INSERT INTO public.deployment_alerts(candidate_id, unit_id, people_needed, start_date, end_date, start_time, asked_by, message, sent_by, sent_by_user, replaces_id, request_key)
  VALUES (_candidate, _unit, _people, _from, coalesce(_to, _from), _time, coalesce(_asked_by, 'call'), left(btrim(_message), 500), me, auth.uid(), _replaces, _request_key) RETURNING * INTO d;
  u := public.get_user_id_by_candidate(_candidate);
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
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public._deployment_tell(d, CASE WHEN _accept THEN 'deployment:accepted' ELSE 'deployment:declined' END, who || CASE WHEN _accept THEN ' accepted the deployment' ELSE ' cannot do the deployment' END,
    public._deployment_line(d) || coalesce(' · ' || CASE WHEN _accept THEN '' ELSE 'Reason: ' END || d.reply, ''));
  RETURN public._deployment_json(d, false);
END $$;

CREATE OR REPLACE FUNCTION public.deployment_done(_id uuid, _placed int, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; me uuid := public.current_user_candidate_id(); who text; note text := nullif(btrim(coalesce(_note, '')), '');
BEGIN
  SELECT * INTO d FROM public.deployment_alerts WHERE id = _id FOR UPDATE;
  IF d.id IS NULL OR me IS NULL OR d.candidate_id <> me OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'This alert is not yours' USING ERRCODE = '42501'; END IF;
  IF d.status <> 'accepted' THEN RAISE EXCEPTION 'Accept the alert first'; END IF;
  IF _placed IS NULL OR _placed NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Enter how many guards are placed. If nobody could be placed, tell the control room you cannot do it.'; END IF;
  IF _placed < d.people_needed AND note IS NULL THEN RAISE EXCEPTION 'Fewer guards than asked: write why'; END IF;
  UPDATE public.deployment_alerts SET status = 'done', placed = _placed, done_note = left(note, 500), done_at = now() WHERE id = _id RETURNING * INTO d;
  SELECT full_name INTO who FROM public.candidates WHERE id = me;
  PERFORM public._deployment_tell(d, 'deployment:done', 'Deployment done: ' || d.placed || ' of ' || d.people_needed || ' placed', public._visit_site(d.unit_id) || ' · ' || who || coalesce(' · ' || d.done_note, ''));
  RETURN public._deployment_json(d, false);
END $$;

CREATE OR REPLACE FUNCTION public.deployment_cancel(_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF NOT public.deployment_can('edit') THEN RAISE EXCEPTION 'You cannot cancel a deployment alert.' USING ERRCODE = '42501'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'Write why it is cancelled'; END IF;
  UPDATE public.deployment_alerts SET status = 'cancelled', cancelled_at = now(), done_note = left(why, 500) WHERE id = _id AND status IN ('sent', 'accepted') RETURNING * INTO d;
  IF d.id IS NULL THEN RAISE EXCEPTION 'This alert is already closed'; END IF;
  PERFORM public.transport_notify(public.get_user_id_by_candidate(d.candidate_id), 'own_deployment_cancelled', 'Deployment cancelled by the control room', public._deployment_line(d) || ' · ' || why, '/admin/deployment', 'deployment', d.id::text);
END $$;

CREATE OR REPLACE FUNCTION public.deployment_mine() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(public._deployment_json(d, false) ORDER BY (d.status = 'sent') DESC, (d.status = 'accepted') DESC, d.created_at DESC), '[]'::jsonb)
    FROM public.deployment_alerts d WHERE auth.uid() IS NOT NULL AND d.candidate_id = public.current_user_candidate_id() AND public.guard_absence_access_allowed()
     AND (d.status IN ('sent', 'accepted') OR d.created_at > now() - interval '7 days') $$;

CREATE OR REPLACE FUNCTION public.deployment_list(_show text DEFAULT 'open', _search text DEFAULT '', _page int DEFAULT 1, _id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q text := btrim(coalesce(_search, '')); phones boolean := public.is_admin_user() OR coalesce(public.current_user_explicit_permission('field_sense', 'control_room', 'view'), false) OR public.current_user_module_access('employees', 'view');
BEGIN
  IF NOT public.deployment_can('view') THEN RAISE EXCEPTION 'You cannot see the deployment alerts.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH r AS MATERIALIZED (SELECT x.*, CASE WHEN x.status IN ('sent', 'accepted') THEN 'open' WHEN x.status = 'declined' THEN 'declined' WHEN x.status = 'done' THEN 'done' ELSE 'cancelled' END AS grp
      FROM public.deployment_alerts x JOIN public.candidates c ON c.id = x.candidate_id JOIN public.units u ON u.id = x.unit_id
     WHERE (_id IS NULL OR x.id = _id) AND (q = '' OR NOT EXISTS (SELECT 1 FROM regexp_split_to_table(q, '\s+') w WHERE concat_ws(' ', c.full_name, c.employee_code, u.code, u.name) NOT ILIKE '%' || w || '%'))),
    p AS (SELECT r.id FROM r WHERE _id IS NOT NULL OR _show = 'all' OR r.grp = _show ORDER BY r.created_at DESC, r.id LIMIT 25 OFFSET 25 * (greatest(coalesce(_page, 1), 1) - 1))
    SELECT jsonb_build_object('counts', jsonb_build_object('all', (SELECT count(*) FROM r), 'open', (SELECT count(*) FROM r WHERE grp = 'open'), 'waiting', (SELECT count(*) FROM r WHERE r.status = 'sent'),
        'accepted', (SELECT count(*) FROM r WHERE r.status = 'accepted'), 'declined', (SELECT count(*) FROM r WHERE grp = 'declined'), 'done', (SELECT count(*) FROM r WHERE grp = 'done'), 'cancelled', (SELECT count(*) FROM r WHERE grp = 'cancelled'),
        'declined_open', (SELECT count(*) FROM r WHERE grp = 'declined' AND r.responded_at > now() - interval '2 days' AND NOT EXISTS (SELECT 1 FROM public.deployment_alerts n WHERE n.replaces_id = r.id)),
        'done_today', (SELECT count(*) FROM r WHERE r.status = 'done' AND (r.done_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)),
      'rows', coalesce((SELECT jsonb_agg(public._deployment_json(d, phones) ORDER BY d.created_at DESC, d.id) FROM p JOIN public.deployment_alerts d ON d.id = p.id), '[]'::jsonb)));
END $$;

/* No answer: ring again after 5, 10 and 15 minutes, then tell the control room to call. */
CREATE OR REPLACE FUNCTION public.deployment_alerts_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d public.deployment_alerts; n int := 0;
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
  RETURN n;
END $$;

-- 6. Whoever accepted an alert may place guards at that client until it is done, even when it is not one of their own sites.
CREATE OR REPLACE FUNCTION public._deployment_opens_unit(_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.deployment_alerts d WHERE d.unit_id = _unit AND d.candidate_id = public.current_user_candidate_id() AND d.status = 'accepted') $$;

CREATE OR REPLACE FUNCTION public.duty_can_assign_unit(_unit uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r uuid[] := public._duty_reach();
BEGIN RETURN public.current_user_is_backoffice() AND (r IS NULL OR _unit = ANY (r) OR public._deployment_opens_unit(_unit)); END $$;

CREATE OR REPLACE FUNCTION public.current_user_can_onboard_unit(_unit_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT
    _unit_id IS NULL
    OR public.is_admin_user()
    OR public.current_user_role_key() IN ('hr', 'leadership', 'admin', 'super_admin')
    OR (
      public.current_user_role_key() = 'field_officer'
      AND (
        EXISTS (
          SELECT 1
          FROM public.employee_scope_assignments esa
          JOIN public.units u ON u.id = _unit_id
          WHERE esa.candidate_id = public.current_user_candidate_id()
            AND (
              (esa.scope_type = 'unit' AND esa.scope_id = _unit_id::text)
              OR (esa.scope_type = 'branch' AND u.branch_id::text = esa.scope_id)
              OR (esa.scope_type = 'customer' AND u.customer_id::text = esa.scope_id)
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.candidate_units cu
          WHERE cu.candidate_id = public.current_user_candidate_id()
            AND cu.unit_id = _unit_id
        )
        OR EXISTS (
          SELECT 1 FROM public.units u
          WHERE u.id = _unit_id AND u.code = 'NOMANS'
        )
        OR public._deployment_opens_unit(_unit_id)
      )
    ) $$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('_unit_area', '_control_room_today', '_control_dashboard_can', '_deployment_people', '_deployment_json', '_deployment_line', '_deployment_tell', '_deployment_ring', '_deployment_opens_unit', 'deployment_alerts_tick') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f); END LOOP;
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('deployment_can', 'control_room_overview', 'control_room_today_list', 'control_room_client_visits', 'deployment_sites', 'deployment_people', 'deployment_send', 'deployment_answer', 'deployment_done', 'deployment_cancel', 'deployment_mine', 'deployment_list') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('deployment-alerts-tick', '* * * * *', 'SELECT public.deployment_alerts_tick()'); END IF;
END $$;
