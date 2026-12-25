-- A query a client raises from their login was only visible to whoever opened Client Logins. Now the site's HR executive
-- and field officer(s) get a notice that opens that exact sheet, and it stays in their My pending until answered.
-- Nobody assigned on the site: operations manager, else Super Admin.
CREATE OR REPLACE FUNCTION public._client_query_people(_unit uuid)
RETURNS TABLE(candidate_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH live AS (SELECT c.id, c.role_key FROM public.candidates c WHERE c.status = 'active' AND coalesce(c.is_enabled, true)),
  fos AS (SELECT f.candidate_id AS id, coalesce(f.is_primary, false) AS p FROM public.field_officer_scope f
            JOIN live l ON l.id = f.candidate_id AND l.role_key = 'field_officer' WHERE f.unit_id = _unit),
  team AS (
    SELECT l.id FROM public.units u JOIN live l ON l.id = u.hr_executive_id WHERE u.id = _unit
    UNION SELECT fos.id FROM fos WHERE fos.p OR NOT EXISTS (SELECT 1 FROM fos f2 WHERE f2.p)),
  ops AS (SELECT l.id FROM public.units u JOIN live l ON l.id = u.operations_manager_id WHERE u.id = _unit AND NOT EXISTS (SELECT 1 FROM team))
  SELECT id FROM team UNION SELECT id FROM ops
  UNION SELECT l.id FROM live l WHERE l.role_key = 'super_admin' AND NOT EXISTS (SELECT 1 FROM team) AND NOT EXISTS (SELECT 1 FROM ops);
$$;

CREATE OR REPLACE FUNCTION public.client_query_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p uuid; _site text; _who text;
BEGIN
  SELECT concat_ws(' · ', code, name) INTO _site FROM public.units WHERE id = NEW.unit_id;
  SELECT name INTO _who FROM public.client_portal_users WHERE id = NEW.portal_user_id;
  FOR p IN SELECT q.candidate_id FROM public._client_query_people(NEW.unit_id) q LOOP
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(p), 'client_query', 'Client query · ' || coalesce(_site, 'site'),
      coalesce(_who, 'The client') || ' asks about attendance ' || to_char(NEW.period_start, 'DD Mon') || ' – ' || to_char(NEW.period_end, 'DD Mon YYYY')
        || ': “' || left(NEW.note, 300) || '”',
      '/admin/attendance/' || NEW.unit_id || '?start=' || NEW.period_start || '&end=' || NEW.period_end,
      'client_attendance_review', NEW.id::text);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL; -- the client's query is saved whatever happens to the notice
END $$;
DROP TRIGGER IF EXISTS zz_client_query_notify ON public.client_attendance_reviews;
CREATE TRIGGER zz_client_query_notify AFTER INSERT ON public.client_attendance_reviews
  FOR EACH ROW WHEN (NEW.status = 'query') EXECUTE FUNCTION public.client_query_notify();

CREATE OR REPLACE FUNCTION public.current_user_answers_client_query(_unit uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.is_current_employee_active(), false)
     AND (public.current_user_can_manage_client_logins()
          OR EXISTS (SELECT 1 FROM public._client_query_people(_unit) q WHERE q.candidate_id = public.current_user_candidate_id()));
$$;

-- "Answered": the people told about the query (or whoever manages client logins) close it. Logged.
CREATE OR REPLACE FUNCTION public.client_query_answered(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.client_attendance_reviews;
BEGIN
  SELECT * INTO r FROM public.client_attendance_reviews WHERE id = _id AND status = 'query' FOR UPDATE;
  IF r.id IS NULL OR NOT public.current_user_answers_client_query(r.unit_id) THEN
    RAISE EXCEPTION 'This query is not yours to answer.' USING ERRCODE = '42501';
  END IF;
  IF r.closed_at IS NOT NULL THEN RAISE EXCEPTION 'This query is already answered.'; END IF;
  UPDATE public.client_attendance_reviews SET closed_at = now(), closed_by = public.current_user_candidate_id() WHERE id = _id;
  PERFORM public._client_login_log('update', r.portal_user_id, jsonb_build_object('note', 'Client query answered', 'review_id', _id));
END $$;

CREATE OR REPLACE FUNCTION public._my_pending_client_queries()
RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamptz, since timestamptz, link text, severity text, ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT 'client_query'::text, 'client_query:' || r.id, 'Client query · ' || concat_ws(' · ', u.code, u.name), left(r.note, 160),
    1, NULL::timestamptz, r.created_at, '/admin/attendance/' || r.unit_id || '?start=' || r.period_start || '&end=' || r.period_end,
    'high'::text, NULL::text
  FROM public.client_attendance_reviews r JOIN public.units u ON u.id = r.unit_id
  WHERE r.status = 'query' AND r.closed_at IS NULL
    AND EXISTS (SELECT 1 FROM public._client_query_people(r.unit_id) q WHERE q.candidate_id = public.current_user_candidate_id());
$$;

DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  IF position('_my_pending_client_queries' IN d) = 0 THEN
    n := replace(d, '  -- 7 ── optional extensions', E'  RETURN QUERY SELECT * FROM public._my_pending_client_queries();\n\n  -- 7 ── optional extensions');
    IF n = d THEN RAISE EXCEPTION 'my_pending_items not patched'; END IF;
    EXECUTE n;
  END IF;
  -- The sheet's badge also says which query it is and whether this person may mark it answered.
  d := pg_get_functiondef('public.client_sheet_review(uuid,date,date)'::regprocedure);
  IF position('can_answer' IN d) = 0 THEN
    n := replace(d, 'jsonb_build_object(''status'', r.status,', 'jsonb_build_object(''id'', r.id, ''can_answer'', r.status = ''query'' and r.closed_at is null and public.current_user_answers_client_query(_unit), ''status'', r.status,');
    IF n = d THEN RAISE EXCEPTION 'client_sheet_review not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;

REVOKE ALL ON FUNCTION public._client_query_people(uuid), public.client_query_notify(), public._my_pending_client_queries(),
  public.current_user_answers_client_query(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.client_query_answered(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_query_answered(uuid) TO authenticated;
