-- "Can't come today" when the site has no field officer who can be told in the app: the site's HR executive is told,
-- else the operations manager. The employee then sees the names of the people really told. Base: 20261216181000.
CREATE OR REPLACE FUNCTION public._absence_officers(_cand uuid, _unit uuid) RETURNS TABLE(candidate_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH fos AS (SELECT f.candidate_id, coalesce(f.is_primary, false) AS p FROM public.field_officer_scope f
                JOIN public.candidates o ON o.id = f.candidate_id AND o.status = 'active' AND coalesce(o.is_enabled, true) AND o.role_key = 'field_officer'
               WHERE f.unit_id = _unit),
  first_line AS (
    SELECT DISTINCT x.id FROM (
      SELECT fos.candidate_id AS id FROM fos WHERE fos.p OR NOT EXISTS (SELECT 1 FROM fos f2 WHERE f2.p)
      UNION SELECT c.reports_to::uuid FROM public.candidates c WHERE c.id = _cand AND c.reports_to IS NOT NULL
      UNION SELECT da.assigned_by FROM public.duty_assignments da
             WHERE da.candidate_id = _cand AND da.status = 'accepted'
               AND (now() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN da.duty_date AND da.end_date
    ) x JOIN public.candidates o ON o.id = x.id
    WHERE x.id IS NOT NULL AND x.id <> _cand AND o.status = 'active' AND coalesce(o.is_enabled, true)),
  -- Someone who never signed in cannot be told in the app, so they do not count as reached.
  reached AS (SELECT 1 FROM first_line f WHERE public.get_user_id_by_candidate_id(f.id) IS NOT NULL LIMIT 1),
  hr AS (SELECT o.id FROM public.units u JOIN public.candidates o ON o.id = u.hr_executive_id
          WHERE u.id = _unit AND o.id <> _cand AND o.status = 'active' AND coalesce(o.is_enabled, true)
            AND NOT EXISTS (SELECT 1 FROM reached) AND public.get_user_id_by_candidate_id(o.id) IS NOT NULL),
  ops AS (SELECT o.id FROM public.units u JOIN public.candidates o ON o.id = u.operations_manager_id
           WHERE u.id = _unit AND o.id <> _cand AND o.status = 'active' AND coalesce(o.is_enabled, true)
             AND NOT EXISTS (SELECT 1 FROM reached) AND NOT EXISTS (SELECT 1 FROM hr))
  SELECT id FROM first_line UNION SELECT id FROM hr UNION SELECT id FROM ops;
$$;
REVOKE ALL ON FUNCTION public._absence_officers(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Names of the people my notice of today really reached in the app (empty = nobody).
CREATE OR REPLACE FUNCTION public.my_absence_told()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(o.full_name ORDER BY o.full_name), '{}')
    FROM public.shift_absence_notices n
    CROSS JOIN LATERAL public._absence_officers(n.candidate_id, n.unit_id) a
    JOIN public.candidates o ON o.id = a.candidate_id
   WHERE n.candidate_id = public.current_user_candidate_id() AND n.notice_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
     AND n.status <> 'withdrawn' AND public.get_user_id_by_candidate_id(o.id) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.my_absence_told() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_absence_told() TO authenticated;

-- Field officers decide on their own page; everyone else on the dashboard.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.my_shift_cant_come(text,text)'::regprocedure);
  IF position('/admin/dashboard?absences=1' IN d) = 0 THEN
    n := replace(d, '''/admin/field-dashboard?absences=1''', '(SELECT CASE WHEN x.role_key = ''field_officer'' THEN ''/admin/field-dashboard?absences=1'' ELSE ''/admin/dashboard?absences=1'' END FROM public.candidates x WHERE x.id = o)');
    IF n = d THEN RAISE EXCEPTION 'my_shift_cant_come not patched'; END IF;
    EXECUTE n;
  END IF;
  d := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  IF position('/admin/dashboard?absences=1' IN d) = 0 THEN
    n := replace(d, '''/admin/field-dashboard?absences=1''::text', '(CASE WHEN public.current_user_role_key() = ''field_officer'' THEN ''/admin/field-dashboard?absences=1'' ELSE ''/admin/dashboard?absences=1'' END)::text');
    IF n = d THEN RAISE EXCEPTION 'my_pending_items not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;
