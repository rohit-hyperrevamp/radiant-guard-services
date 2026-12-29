-- Compliance follows payroll (owner 30-Dec): payroll of every client approved and processed -> PF / ESIC / PT summaries
-- -> government files uploaded -> the client files. One feed for the page, the dashboard card and the refusal below.
-- A month whose payslips came from Pages Payroll was paid there, so it is open.

CREATE OR REPLACE FUNCTION public.compliance_month_units(_month date)
RETURNS TABLE(unit_id uuid, period_start date, period_end date, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH m AS (SELECT date_trunc('month', _month)::date AS a, (date_trunc('month', _month) + interval '1 month - 1 day')::date AS b),
  -- The payroll window of the newest active contract that names one (payroll-period.ts resolves it the same way).
  win AS (
    SELECT DISTINCT ON (c.unit_id) c.unit_id, w.window_start_day AS s, w.window_end_day AS e
    FROM public.client_contracts c JOIN public.payroll_windows w ON w.id = c.payroll_window_id
    WHERE c.record_type = 'client' AND c.status = 'active' ORDER BY c.unit_id, c.start_date DESC),
  span AS (
    SELECT u.id,
      CASE WHEN w.s > 1 AND w.e > 0 AND w.e < w.s
        THEN LEAST((m.a - interval '1 month')::date + (w.s - 1), m.a - 1) ELSE m.a END AS a,
      CASE WHEN w.s > 1 AND w.e > 0 AND w.e < w.s THEN LEAST(m.a + (w.e - 1), m.b) ELSE m.b END AS b
    FROM public.units u CROSS JOIN m LEFT JOIN win w ON w.unit_id = u.id),
  facts AS (
    SELECT s.id, s.a, s.b,
      EXISTS (SELECT 1 FROM public.payroll_runs r, m WHERE r.unit_id = s.id AND r.period_end BETWEEN m.a AND m.b
              AND lower(r.payroll_status) IN ('processed', 'completed'))
      OR EXISTS (SELECT 1 FROM public.pages_payslip_archive p, m WHERE p.unit_id = s.id
              AND p.period_year = extract(year FROM m.a) AND p.period_month = extract(month FROM m.a)) AS paid,
      EXISTS (SELECT 1 FROM public.attendance_entries x WHERE x.unit_id = s.id AND x.entry_date BETWEEN s.a AND s.b
              AND (coalesce(x.ot_hours, 0) > 0 OR EXISTS (
                SELECT 1 FROM public.attendance_codes k
                WHERE k.counts_as_present AND k.code = ANY (string_to_array(x.code, '/'))))) AS worked,
      EXISTS (SELECT 1 FROM public.client_contracts c WHERE c.unit_id = s.id AND c.record_type = 'client'
              AND c.status IN ('active', 'expired') AND coalesce(c.start_date, s.b) <= s.b AND coalesce(c.end_date, s.a) >= s.a) AS covered
    FROM span s)
  SELECT f.id, f.a, f.b, CASE WHEN f.paid THEN 'approved' WHEN f.worked THEN 'waiting' ELSE 'none' END
  FROM facts f WHERE f.paid OR f.worked OR f.covered;
$$;
REVOKE ALL ON FUNCTION public.compliance_month_units(date) FROM PUBLIC, anon, authenticated;

-- A month paid in Pages Payroll.
CREATE OR REPLACE FUNCTION public.compliance_month_is_old(_month date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(date_trunc('month', _month)::date <= (
    SELECT make_date(p.period_year::int, p.period_month::int, 1) FROM public.pages_payslip_archive p
    ORDER BY p.period_year DESC, p.period_month DESC LIMIT 1), false);
$$;
REVOKE ALL ON FUNCTION public.compliance_month_is_old(date) FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS pages_payslip_archive_period_idx ON public.pages_payslip_archive (period_year, period_month);

-- Why the summaries of a month are still closed; NULL = open.
CREATE OR REPLACE FUNCTION public.compliance_month_closed(_month date)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _wait int; _paid int; _end date; _name text := to_char(_month, 'FMMonth YYYY');
BEGIN
  IF public.compliance_month_is_old(_month) THEN RETURN NULL; END IF;
  SELECT count(*) FILTER (WHERE state = 'waiting'), count(*) FILTER (WHERE state = 'approved'), max(period_end) FILTER (WHERE state <> 'none')
    INTO _wait, _paid, _end FROM public.compliance_month_units(_month);
  IF (now() AT TIME ZONE 'Asia/Kolkata')::date <= coalesce(_end, (date_trunc('month', _month) + interval '1 month - 1 day')::date) THEN
    RETURN format('%s is not over yet: the last payroll window ends on %s.', _name,
      to_char(coalesce(_end, (date_trunc('month', _month) + interval '1 month - 1 day')::date), 'DD-MM-YYYY'));
  END IF;
  IF _wait > 0 THEN
    RETURN format('Payroll of %s client%s is not approved and processed yet for %s.', _wait, CASE WHEN _wait = 1 THEN '' ELSE 's' END, _name);
  END IF;
  IF _paid = 0 THEN RETURN format('No payroll is processed for %s yet.', _name); END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.compliance_month_closed(date) FROM PUBLIC, anon, authenticated;

-- PF and ESIC of the month are filed and uploaded.
CREATE OR REPLACE FUNCTION public.compliance_files_missing(_month date)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(k ORDER BY o), '{}') FROM unnest(ARRAY['pf_challan', 'pf_ecr', 'esic_challan', 'esic_ecr']) WITH ORDINALITY AS t(k, o)
  WHERE NOT public.compliance_month_is_old(_month) AND NOT EXISTS (
    SELECT 1 FROM public.compliance_files f WHERE f.month = date_trunc('month', _month)::date AND f.kind = t.k AND f.removed_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.compliance_files_missing(date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.current_user_sees_compliance_board()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.current_user_can_compliance('view') OR coalesce(public.current_user_explicit_permission('dashboard', 'w_compliance', 'view'), false);
$$;
REVOKE ALL ON FUNCTION public.current_user_sees_compliance_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_sees_compliance_board() TO authenticated;

CREATE OR REPLACE FUNCTION public.compliance_month_board(_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _m date := date_trunc('month', _month)::date; _out jsonb;
BEGIN
  IF NOT public.current_user_sees_compliance_board() THEN
    RAISE EXCEPTION 'You do not have access to Compliance.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH u AS MATERIALIZED (SELECT * FROM public.compliance_month_units(_m))
  SELECT jsonb_build_object(
    'month', _m,
    'old', public.compliance_month_is_old(_m),
    'closed', public.compliance_month_closed(_m),
    'files_missing', to_jsonb(public.compliance_files_missing(_m)),
    'approved', (SELECT count(*) FROM u WHERE state = 'approved'),
    'waiting', (SELECT count(*) FROM u WHERE state = 'waiting'),
    'none', (SELECT count(*) FROM u WHERE state = 'none'),
    -- Radiant's own offices are paid too, but nobody is sent a client file for them.
    'clients', (SELECT count(*) FROM u JOIN public.units x ON x.id = u.unit_id LEFT JOIN public.customers c ON c.id = x.customer_id WHERE u.state = 'approved' AND NOT coalesce(c.is_own_company, false)),
    'clients_all', (SELECT count(*) FROM u JOIN public.units x ON x.id = u.unit_id LEFT JOIN public.customers c ON c.id = x.customer_id WHERE u.state <> 'none' AND NOT coalesce(c.is_own_company, false)),
    'windows', (SELECT coalesce(jsonb_agg(w ORDER BY w->>'end', w->>'start'), '[]') FROM (
        SELECT jsonb_build_object('start', period_start, 'end', period_end, 'approved', count(*) FILTER (WHERE state = 'approved'), 'waiting', count(*) FILTER (WHERE state = 'waiting')) AS w
        FROM u WHERE state <> 'none' GROUP BY period_start, period_end) x),
    'summaries', (SELECT coalesce(jsonb_object_agg(head, at), '{}') FROM (SELECT head, max(created_at) AS at FROM public.compliance_downloads WHERE month = _m AND head <> 'client' GROUP BY head) d),
    'files', (SELECT coalesce(jsonb_agg(DISTINCT kind), '[]') FROM public.compliance_files WHERE month = _m AND removed_at IS NULL AND head <> 'client'),
    'made', (SELECT count(DISTINCT unit_id) FROM public.compliance_downloads WHERE month = _m AND head = 'client' AND format = 'zip'),
    'checked', (SELECT count(*) FROM public.compliance_client_status WHERE month = _m AND checked_at IS NOT NULL),
    'sent', (SELECT count(*) FROM public.compliance_client_status WHERE month = _m AND sent_at IS NOT NULL),
    'units', (SELECT coalesce(jsonb_object_agg(unit_id, state), '{}') FROM u)) INTO _out;
  RETURN _out;
END $$;
REVOKE ALL ON FUNCTION public.compliance_month_board(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compliance_month_board(date) TO authenticated;

-- The database refuses too, so the order cannot be skipped from any screen.
CREATE OR REPLACE FUNCTION public.compliance_downloads_payroll_first()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _why text; _m date;
BEGIN
  IF NEW.head = 'client' THEN
    IF NOT EXISTS (SELECT 1 FROM public.compliance_month_units(NEW.month) u WHERE u.unit_id = NEW.unit_id AND u.state = 'approved') THEN
      RAISE EXCEPTION 'Payroll of this client is not approved and processed yet for %.', to_char(NEW.month, 'FMMonth YYYY') USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.format = 'zip' AND cardinality(public.compliance_files_missing(NEW.month)) > 0 THEN
      RAISE EXCEPTION 'Upload the PF and ESIC files of % in Monthly Challan first.', to_char(NEW.month, 'FMMonth YYYY') USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.head IN ('pf', 'esic', 'pt') THEN
    FOR _m IN SELECT DISTINCT date_trunc('month', d)::date FROM generate_series(least(NEW.month, date_trunc('month', coalesce(NEW.range_from, NEW.month)))::timestamp, greatest(NEW.month, coalesce(NEW.range_to, NEW.month))::timestamp, interval '1 month') d ORDER BY 1 LOOP
      _why := public.compliance_month_closed(_m);
      IF _why IS NOT NULL THEN RAISE EXCEPTION '%', _why USING ERRCODE = 'check_violation'; END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.compliance_downloads_payroll_first() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a1_payroll_first ON public.compliance_downloads;
CREATE TRIGGER a1_payroll_first BEFORE INSERT ON public.compliance_downloads FOR EACH ROW EXECUTE FUNCTION public.compliance_downloads_payroll_first();

-- Dashboard card "Compliance": leadership and HR.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view)
SELECT r, 'dashboard', 'w_compliance', true FROM unnest(ARRAY['leadership', 'super_admin', 'hr', 'hr_executive']) r
WHERE NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_key = r AND p.module_key = 'dashboard' AND p.sub_module_key = 'w_compliance');
