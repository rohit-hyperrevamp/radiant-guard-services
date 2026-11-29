-- Attendance Compliance reads every employee in 1,000-row pages (the API caps responses at
-- 1,000 rows). Pages need a total order: add candidate_id as the final tiebreaker so people
-- with equal duties and equal names are never skipped or repeated across pages.

CREATE OR REPLACE FUNCTION public.attendance_compliance_people(_month date, _window text DEFAULT 'all'::text, _min numeric DEFAULT 31)
 RETURNS TABLE(candidate_id uuid, employee_code text, full_name text, duties numeric, present_days numeric, ed_days numeric, site_count integer, designation_count integer, reliever_duties numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _month)::date AS m),
  w AS (
    SELECT DISTINCT ON (cc.unit_id) cc.unit_id,
           COALESCE(pw.window_start_day, 1) AS s, COALESCE(pw.window_end_day, 31) AS e
    FROM client_contracts cc
    LEFT JOIN payroll_windows pw ON pw.id = cc.payroll_window_id
    WHERE cc.record_type = 'client' AND cc.status = 'active'
    ORDER BY cc.unit_id, cc.start_date DESC, cc.created_at DESC
  ),
  p AS (
    SELECT w.unit_id,
      CASE WHEN w.s > 1 AND w.e > 0 AND w.e < w.s
           THEN LEAST((m.m - interval '1 month')::date + (w.s - 1), m.m - 1)
           ELSE m.m END AS ps,
      CASE WHEN w.s > 1 AND w.e > 0 AND w.e < w.s
           THEN LEAST(m.m + (w.e - 1), (m.m + interval '1 month - 1 day')::date)
           ELSE (m.m + interval '1 month - 1 day')::date END AS pe
    FROM w CROSS JOIN m
    WHERE COALESCE(_window, 'all') = 'all' OR (w.s || '-' || w.e) = _window
  ),
  d AS (
    SELECT ae.candidate_id, ae.unit_id, ae.designation_id, ae.is_reliever,
      CASE WHEN COALESCE(ac.counts_as_present, false) THEN COALESCE(ac.day_value, 1) ELSE 0 END AS pres,
      COALESCE(ae.ot_hours, 0) AS ed
    FROM p
    JOIN attendance_entries ae ON ae.unit_id = p.unit_id AND ae.entry_date BETWEEN p.ps AND p.pe
    LEFT JOIN attendance_codes ac ON ac.code = ae.code
  ),
  agg AS (
    SELECT d.candidate_id,
      sum(d.pres) AS pres, sum(d.ed) AS ed,
      count(DISTINCT d.unit_id) FILTER (WHERE d.pres > 0 OR d.ed > 0)::int AS sites,
      count(DISTINCT d.designation_id) FILTER (WHERE d.pres > 0 OR d.ed > 0)::int AS desigs,
      sum(d.pres + d.ed) FILTER (WHERE d.is_reliever) AS rel
    FROM d
    GROUP BY d.candidate_id
  )
  SELECT a.candidate_id, c.employee_code, c.full_name,
         round(a.pres + a.ed, 4), round(a.pres, 4), round(a.ed, 4),
         a.sites, a.desigs, round(COALESCE(a.rel, 0), 4)
  FROM agg a
  JOIN candidates c ON c.id = a.candidate_id
  WHERE a.pres + a.ed > COALESCE(_min, 31)
  ORDER BY a.pres + a.ed DESC, c.full_name, a.candidate_id;
$function$

;
