-- Reminder BEFORE the pay period closes: two days before the end, then the day after it and every third day (up to ten
-- days) while the sheet is not submitted. One notice per person with their own sites: the site's field officers, or its
-- HR executive when no field officer covers it. Nothing is sent for a submitted or approved sheet.
CREATE OR REPLACE FUNCTION public.send_attendance_due_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  WITH sites AS MATERIALIZED (
    SELECT DISTINCT ON (c.unit_id) c.unit_id, u.code, u.name, u.hr_executive_id, w.window_start_day AS s, w.window_end_day AS e, c.start_date, c.end_date
      FROM public.client_contracts c JOIN public.payroll_windows w ON w.id = c.payroll_window_id
      JOIN public.units u ON u.id = c.unit_id AND u.status = 'active' LEFT JOIN public.customers k ON k.id = u.customer_id
     WHERE c.status = 'active' AND c.record_type = 'client' AND NOT coalesce(k.is_own_company, false)
     ORDER BY c.unit_id, c.start_date DESC
  ), due AS MATERIALIZED (
    SELECT x.*, b.ps, b.pe, b.pe - _today AS left_
      FROM sites x CROSS JOIN LATERAL (SELECT * FROM public.attendance_period_bounds(x.s, x.e, _today)
                                       UNION SELECT * FROM public.attendance_period_bounds(x.s, x.e, _today - 10)) b
     WHERE b.pe - _today IN (2, -1, -4, -7, -10) AND (x.start_date IS NULL OR x.start_date <= b.pe)
       AND NOT EXISTS (SELECT 1 FROM public.attendance_sheets a WHERE a.unit_id = x.unit_id AND a.period_start = b.ps AND a.period_end = b.pe
                          AND a.status IN ('submitted', 'approved'))
  ), fo AS (
    SELECT d.unit_id, d.pe, f.candidate_id FROM due d JOIN public.field_officer_scope f ON f.unit_id = d.unit_id
      JOIN public.candidates o ON o.id = f.candidate_id AND o.status = 'active' AND coalesce(o.is_enabled, true) AND o.role_key = 'field_officer'
  ), who AS (
    SELECT * FROM fo UNION
    SELECT d.unit_id, d.pe, h.id FROM due d JOIN public.candidates h ON h.id = d.hr_executive_id AND h.status = 'active' AND coalesce(h.is_enabled, true)
     WHERE NOT EXISTS (SELECT 1 FROM fo WHERE fo.unit_id = d.unit_id)
  ), logins AS MATERIALIZED (
    SELECT c.id AS cid, au.id AS user_id FROM public.candidates c JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE c.id IN (SELECT candidate_id FROM who)
  ), tot AS (
    SELECT l.user_id, d.pe, d.left_, count(*) AS c, (array_agg(d.code || ' – ' || d.name ORDER BY d.code))[1:3] AS first3,
           (array_agg(d.unit_id ORDER BY d.code))[1] AS one, (array_agg(d.ps ORDER BY d.code))[1] AS ps
      FROM who w JOIN due d USING (unit_id, pe) JOIN logins l ON l.cid = w.candidate_id GROUP BY 1, 2, 3
  ), ins AS (
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT t.user_id, CASE WHEN t.left_ > 0 THEN 'attendance_due:' || t.left_ ELSE 'attendance_due:late' END,
      CASE WHEN t.left_ > 0 THEN 'Attendance closes on ' || to_char(t.pe, 'DD Mon') ELSE 'Attendance not submitted' END
        || CASE WHEN t.c > 1 THEN ' · ' || t.c || ' sites' ELSE '' END,
      array_to_string(t.first3, ', ') || CASE WHEN t.c > 3 THEN ' and ' || (t.c - 3) || ' more' ELSE '' END
        || CASE WHEN t.left_ > 0 THEN '. Mark the missing days, then submit after the last day.'
                ELSE '. The period ended on ' || to_char(t.pe, 'DD Mon YYYY') || '. Salaries and the bill wait for this sheet.' END,
      CASE WHEN t.c = 1 THEN '/admin/attendance/' || t.one || '?start=' || t.ps || '&end=' || t.pe
           ELSE '/admin/attendance?dashboard=true&month=' || (extract(month FROM t.pe)::int - 1) || '&year=' || extract(year FROM t.pe)::int END,
      'attendance_due', t.pe || ':' || t.left_
      FROM tot t
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = t.user_id AND x.entity_type = 'attendance_due'
                         AND x.entity_id = t.pe || ':' || t.left_ AND x.created_at > now() - interval '15 days')
    RETURNING 1)
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.send_attendance_due_reminders() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'attendance-due-reminders';
SELECT cron.schedule('attendance-due-reminders', '15 4 * * *', 'SELECT public.send_attendance_due_reminders()');
