-- Control room: everything that happened at one client (owner 31-Dec): who went, when, what they wrote, photo, signature.
-- Visits finished before 13-Dec carry no kind; they count as site visits (they were left out of the weekly lists).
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
      SELECT f.unit_id, coalesce(f.purpose = 'client_meeting', false) AS met, f.check_out_at, f.check_out_at IS NULL AND f.hold_at IS NULL AND f.visit_date = today AS there,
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

CREATE OR REPLACE FUNCTION public.control_room_client_history(_unit uuid, _show text DEFAULT 'all', _page int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public._control_dashboard_can() THEN RAISE EXCEPTION 'You cannot see the control room dashboard.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH v AS MATERIALIZED (SELECT f.*, coalesce(f.purpose = 'client_meeting', false) met FROM public.field_visits f WHERE f.unit_id = _unit),
    pg AS MATERIALIZED (SELECT * FROM v WHERE coalesce(_show, 'all') = 'all' OR (_show = 'met') = v.met
      ORDER BY v.check_in_at DESC, v.id LIMIT 20 OFFSET 20 * (greatest(coalesce(_page, 1), 1) - 1)),
    j AS (SELECT p.check_in_at, p.id, jsonb_build_object('person', c.full_name, 'code', c.employee_code,
        'role', coalesce(g.name, CASE WHEN c.role_key = 'field_officer' THEN 'Field Officer' END), 'mobile', CASE WHEN x.phones THEN nullif(c.mobile, '') END,
        'state', CASE WHEN p.cancelled_at IS NOT NULL THEN 'cancelled' WHEN p.check_out_at IS NOT NULL THEN 'done' WHEN p.hold_at IS NOT NULL THEN 'hold'
                      WHEN p.visit_date = (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'there' ELSE 'open' END,
        'cancel_reason', p.cancel_reason,
        'asked_by', (SELECT a.full_name FROM public.field_visit_requests q JOIN public.candidates a ON a.id = q.requested_by WHERE q.visit_id = p.id LIMIT 1),
        'proof', jsonb_build_object('kind', 'visit', 'id', p.id, 'at', coalesce(p.check_out_at, p.check_in_at), 'bucket', 'field-visit-proofs', 'photo', p.client_photo_url, 'signature', p.client_signature_url,
          'place', p.check_out_place, 'lat', z.lat, 'lng', z.lng, 'accuracy', coalesce(p.check_out_accuracy, CASE WHEN p.check_out_at IS NULL THEN p.check_in_accuracy END)::float8,
          'site', u.name, 'site_code', u.code, 'via_network', false, 'face', NULL, 'status', CASE WHEN p.check_out_at IS NULL THEN 'open' ELSE 'done' END,
          'distance_m', round(sp.dist), 'radius_m', coalesce(sp.radius_m, public.site_radius_m(p.unit_id, r.radius_m)), 'at_place', CASE WHEN sp.place_id IS NOT NULL THEN sp.name END,
          'visit', jsonb_build_object('in', p.check_in_at, 'out', p.check_out_at, 'purpose', coalesce(p.purpose, 'site_visit'), 'outcome', p.outcome, 'rating', p.customer_rating, 'met', p.client_name,
            'notes', p.visit_notes, 'next_step', p.next_step, 'reason', p.visit_reason, 'points', public._visit_points(p.id)))) AS o
      FROM pg p JOIN public.candidates c ON c.id = p.candidate_id LEFT JOIN public.designations g ON g.id = c.designation_id JOIN public.units u ON u.id = p.unit_id
      CROSS JOIN (SELECT public.is_admin_user() OR public.current_user_module_access('employees', 'view') phones) x
      CROSS JOIN LATERAL (SELECT coalesce(p.check_out_lat, p.check_in_lat)::float8 lat, coalesce(p.check_out_lng, p.check_in_lng)::float8 lng) z
      LEFT JOIN LATERAL public.attendance_location_rule_for(p.candidate_id) r ON true
      LEFT JOIN LATERAL public._site_point(p.unit_id, z.lat, z.lng, r.radius_m, NULL) sp ON z.lat IS NOT NULL)
    SELECT jsonb_build_object('all', (SELECT count(*) FROM v), 'meetings', (SELECT count(*) FROM v WHERE v.met), 'visits', (SELECT count(*) FROM v WHERE NOT v.met),
      'finished', (SELECT count(*) FROM v WHERE v.check_out_at IS NOT NULL AND v.cancelled_at IS NULL),
      'people', (SELECT count(DISTINCT v.candidate_id) FROM v), 'rows', coalesce((SELECT jsonb_agg(j.o ORDER BY j.check_in_at DESC, j.id) FROM j), '[]'::jsonb)));
END $$;
REVOKE ALL ON FUNCTION public.control_room_client_history(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.control_room_client_history(uuid, text, int) TO authenticated, service_role;

-- Graphs of the control room dashboard: who started duty each day, visits and meetings each week, busiest visitors.
CREATE OR REPLACE FUNCTION public.control_room_charts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t date := (now() AT TIME ZONE 'Asia/Kolkata')::date; w date := date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
BEGIN
  IF NOT public._control_dashboard_can() THEN RAISE EXCEPTION 'You cannot see the control room dashboard.' USING ERRCODE = '42501'; END IF;
  RETURN (WITH p AS (SELECT x.punch_date d, s.kind FROM public._control_room_scope() s JOIN public.self_attendance_punches x ON x.candidate_id = s.id AND x.punch_date BETWEEN t - 13 AND t AND x.check_in_at IS NOT NULL),
    pd AS (SELECT p.d, count(*) FILTER (WHERE kind = 'guard') g, count(*) FILTER (WHERE kind = 'field_officer') f, count(*) FILTER (WHERE kind = 'driver') r, count(*) FILTER (WHERE kind IN ('ops', 'staff')) o FROM p GROUP BY p.d),
    v AS MATERIALIZED (SELECT f.candidate_id, coalesce(f.purpose = 'client_meeting', false) met, (f.check_out_at AT TIME ZONE 'Asia/Kolkata')::date d
      FROM public.field_visits f JOIN public.units u ON u.id = f.unit_id AND public.is_active_client_site(u.id) WHERE f.cancelled_at IS NULL AND f.check_out_at >= (w - 50)::timestamptz)
    SELECT jsonb_build_object(
      'days', (SELECT jsonb_agg(jsonb_build_object('d', x.d::date, 'guard', coalesce(pd.g, 0), 'field_officer', coalesce(pd.f, 0), 'driver', coalesce(pd.r, 0), 'others', coalesce(pd.o, 0)) ORDER BY x.d)
        FROM generate_series(t - 13, t, interval '1 day') x(d) LEFT JOIN pd ON pd.d = x.d::date),
      'weeks', (SELECT jsonb_agg(jsonb_build_object('w', x.w::date, 'visits', (SELECT count(*) FROM v WHERE v.d BETWEEN x.w::date AND x.w::date + 6 AND NOT v.met),
          'meetings', (SELECT count(*) FROM v WHERE v.d BETWEEN x.w::date AND x.w::date + 6 AND v.met)) ORDER BY x.w) FROM generate_series(w - 49, w, interval '7 days') x(w)),
      'top', coalesce((SELECT jsonb_agg(jsonb_build_object('name', c.full_name, 'code', c.employee_code, 'visits', z.a, 'meetings', z.b) ORDER BY z.a + z.b DESC, c.full_name)
        FROM (SELECT v.candidate_id, count(*) FILTER (WHERE NOT v.met) a, count(*) FILTER (WHERE v.met) b FROM v WHERE v.d >= w GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 5) z JOIN public.candidates c ON c.id = z.candidate_id), '[]'::jsonb)));
END $$;
REVOKE ALL ON FUNCTION public.control_room_charts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.control_room_charts() TO authenticated, service_role;
