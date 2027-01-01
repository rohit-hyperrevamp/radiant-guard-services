-- Names for a new attendance sheet (owner 1-Jan-2027). Read only: nothing is saved or changed.
-- A person belongs to the client where they did the most duties in their latest month (of the last three) before _start.
-- `listed` = on the sheet by itself: that client is this one and the month is not older than this site's own latest filled month;
-- a new joiner posted here; or, when the site has no attendance at all yet, everyone posted here.
-- The others (relievers of last month, old postings) come with listed = false, to be ticked by hand.
-- `weekly_off` (0 = Sunday) is their usual weekday, never a saved mark; NULL = no usual day.
CREATE OR REPLACE FUNCTION public.attendance_expected_people(_unit uuid, _start date, _end date)
 RETURNS TABLE(candidate_id uuid, employee_code text, full_name text, doj date, designation_id uuid, designation_name text, shift_hours int,
               listed boolean, days_here int, days_main int, main_code text, weekly_off int)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  p1 date := (_start - interval '1 month')::date;
  p2 date := (_start - interval '2 months')::date;
  p3 date := (_start - interval '3 months')::date;
  site_idx int; site_from date;
BEGIN
  IF auth.uid() IS NULL OR _unit IS NULL OR _start IS NULL OR _end IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  -- Same people who may open this sheet (as attendance_employee_site_summary).
  IF NOT (
    public.is_admin_user()
    OR public.current_user_can_manage_attendance_unit(_unit)
    OR _unit = ANY (COALESCE(public.current_user_unit_ids(), '{}'::uuid[]))
    OR (COALESCE(public.current_user_role_key(), '') NOT IN ('hr_executive', 'accounts', 'field_officer')
        AND COALESCE(public.current_user_module_access('attendance', 'view'), false)
        AND ((NOT public.current_user_has_branch_scope()) OR public.is_unit_in_current_user_branch(_unit)))
  ) THEN RAISE EXCEPTION 'Not allowed'; END IF;

  -- The site's latest month that is reasonably complete: at least half the duties of its best month.
  SELECT min(x.i) FILTER (WHERE x.n * 2 >= x.best) INTO site_idx FROM (
    SELECT y.i, y.n, max(y.n) OVER () best FROM (
      SELECT CASE WHEN ae.entry_date >= p1 THEN 0 WHEN ae.entry_date >= p2 THEN 1 ELSE 2 END i, count(*) n
      FROM attendance_entries ae LEFT JOIN attendance_codes ac ON ac.code = ae.code
      WHERE ae.unit_id = _unit AND ae.entry_date >= p3 AND ae.entry_date < _start AND (ac.counts_as_present OR ae.ot_hours > 0)
      GROUP BY 1) y) x;
  site_from := CASE site_idx WHEN 0 THEN p1 WHEN 1 THEN p2 WHEN 2 THEN p3 END;

  RETURN QUERY
  WITH ppl AS (
    SELECT DISTINCT ae.candidate_id c FROM attendance_entries ae WHERE ae.unit_id = _unit AND ae.entry_date >= p3 AND ae.entry_date < _start
    UNION SELECT c.id FROM candidates c WHERE c.unit_id = _unit
  ), who AS (
    SELECT c.* FROM candidates c JOIN ppl ON ppl.c = c.id
    WHERE c.is_enabled AND c.status IN ('active', 'approved')
      AND (c.preferred_joining_date IS NULL OR c.preferred_joining_date <= _end)
  ), e0 AS (
    SELECT ae.candidate_id c, ae.unit_id u, ae.entry_date d, ae.designation_id g, ae.shift_hours s, upper(trim(coalesce(ae.code, ''))) code,
           (coalesce(ac.counts_as_present, false) OR coalesce(ae.ot_hours, 0) > 0) worked,
           CASE WHEN ae.entry_date >= p1 THEN 0 WHEN ae.entry_date >= p2 THEN 1 ELSE 2 END i
    FROM attendance_entries ae JOIN who ON who.id = ae.candidate_id
    LEFT JOIN attendance_codes ac ON ac.code = ae.code
    WHERE ae.entry_date >= p3 AND ae.entry_date < _start
  ), latest AS (
    -- A month with fewer than five duties is only just starting: the month before decides.
    SELECT x.c, coalesce(min(x.i) FILTER (WHERE x.n >= 5), min(x.i)) i
    FROM (SELECT e0.c, e0.i, count(DISTINCT e0.d) n FROM e0 WHERE e0.worked GROUP BY 1, 2) x GROUP BY 1
  ), e AS (SELECT e0.* FROM e0 JOIN latest l ON l.c = e0.c AND l.i = e0.i
  ), tot AS (
    SELECT e.c, e.u, count(DISTINCT e.d) FILTER (WHERE e.worked)::int n, min(e.d) FILTER (WHERE e.worked) first_d FROM e GROUP BY 1, 2
  ), main AS (
    -- Equal duties: the client they are posted at, then where they worked first.
    SELECT DISTINCT ON (tot.c) tot.c, tot.u, tot.n FROM tot JOIN who ON who.id = tot.c WHERE tot.n > 0
    ORDER BY tot.c, tot.n DESC, (who.unit_id IS NOT DISTINCT FROM tot.u) DESC, tot.first_d, tot.u
  ), here AS (
    SELECT DISTINCT ON (x.c) x.c, x.g, x.s FROM (
      SELECT e.c, e.g, e.s, count(*) n FROM e WHERE e.u = _unit AND e.worked GROUP BY 1, 2, 3) x ORDER BY x.c, x.n DESC, x.g, x.s
  ), post AS (
    SELECT DISTINCT ON (cu.candidate_id) cu.candidate_id c, cu.designation_id g, cu.shift_hours s FROM candidate_units cu
    WHERE cu.unit_id = _unit ORDER BY cu.candidate_id, cu.is_primary DESC, cu.is_reliever, cu.created_at
  ), days AS (SELECT DISTINCT e.c, e.d FROM e WHERE e.worked
  ), span AS (SELECT w.c, count(*)::int n, min(w.d) a, max(w.d) b FROM days w GROUP BY 1
  ), marked AS (
    SELECT DISTINCT ON (x.c) x.c, x.w FROM (
      SELECT e.c, extract(dow FROM e.d)::int w, count(DISTINCT e.d) n FROM e WHERE e.code IN ('WO', 'W') GROUP BY 1, 2) x
    WHERE x.n >= 2 ORDER BY x.c, x.n DESC, x.w
  ), resting AS (
    -- No weekly off written down: the weekday they stayed away at least three times.
    SELECT DISTINCT ON (x.c) x.c, x.w FROM (
      SELECT s.c, extract(dow FROM g.d)::int w, count(*) FILTER (WHERE d2.c IS NULL) off_n
      FROM span s CROSS JOIN LATERAL generate_series(s.a, s.b, interval '1 day') g(d)
      LEFT JOIN days d2 ON d2.c = s.c AND d2.d = g.d::date
      WHERE s.n >= 15 GROUP BY 1, 2) x
    WHERE x.off_n >= 3 ORDER BY x.c, x.off_n DESC, x.w
  ), rows AS (
    SELECT who.id, who.employee_code::text ec, who.full_name::text fn, who.preferred_joining_date::date dj, coalesce(here.g, post.g, who.designation_id) g,
           coalesce(nullif(here.s, 0), nullif(post.s, 0), 0)::int s,
           CASE WHEN main.u IS NULL THEN who.unit_id = _unit AND (site_idx IS NULL OR who.preferred_joining_date >= site_from)
                ELSE main.u = _unit AND latest.i <= site_idx END l,
           coalesce(h.n, 0) nh, coalesce(main.n, 0) nm, mu.code::text mc,
           coalesce(marked.w, resting.w, CASE WHEN main.u IS NULL THEN 0 END) w
    FROM who
    LEFT JOIN main ON main.c = who.id LEFT JOIN units mu ON mu.id = main.u
    LEFT JOIN latest ON latest.c = who.id
    LEFT JOIN tot h ON h.c = who.id AND h.u = _unit
    LEFT JOIN here ON here.c = who.id LEFT JOIN post ON post.c = who.id
    LEFT JOIN marked ON marked.c = who.id LEFT JOIN resting ON resting.c = who.id
    WHERE NOT coalesce(who.non_billable, false) OR coalesce(h.n, 0) > 0
       OR EXISTS (SELECT 1 FROM units o WHERE o.id = _unit AND o.is_billable IS FALSE)
  )
  SELECT r.id, r.ec, r.fn, r.dj, r.g, dz.name::text, r.s, coalesce(r.l, false), r.nh, r.nm, r.mc, r.w
  FROM rows r LEFT JOIN designations dz ON dz.id = r.g
  ORDER BY coalesce(r.l, false) DESC, dz.name, r.ec;
END $function$;
REVOKE ALL ON FUNCTION public.attendance_expected_people(uuid, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attendance_expected_people(uuid, date, date) TO authenticated;
