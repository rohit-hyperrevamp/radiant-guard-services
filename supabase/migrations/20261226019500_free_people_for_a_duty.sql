-- Who could cover a duty at a site: 1) worked there as a reliever in the last 31 days, 2) posted there, 3) people of
-- the officer's other sites in the same city, fewest duties first. Leaves out anyone already on duty, already sent
-- somewhere, or who said they cannot come. Only for sites the caller may send duties to.
CREATE OR REPLACE FUNCTION public.duty_free_people(_unit uuid, _from date, _to date DEFAULT NULL)
RETURNS TABLE(candidate_id uuid, code text, name text, designation text, home_unit_id uuid, home_code text, home text, tier integer, days_here integer, days_all integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _last date := coalesce(_to, _from); _reach uuid[]; _city text; _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF _from IS NULL OR NOT coalesce(public.duty_can_assign_unit(_unit), false) THEN RETURN; END IF;
  _reach := public._duty_reach();
  SELECT lower(nullif(btrim(billing_city), '')) INTO _city FROM public.units WHERE id = _unit;
  RETURN QUERY
  WITH here AS (
    SELECT a.candidate_id AS cid, count(DISTINCT a.entry_date)::int AS n FROM public.attendance_entries a
     WHERE a.unit_id = _unit AND a.entry_date BETWEEN _today - 31 AND _today AND (upper(a.code) IN ('P', 'HD') OR a.ot_hours > 0)
     GROUP BY a.candidate_id),
  near AS (
    SELECT u.id FROM public.units u
     WHERE u.id <> _unit AND _city IS NOT NULL AND lower(btrim(u.billing_city)) = _city AND u.status::text = 'active'
       AND (_reach IS NULL OR u.id = ANY (_reach)) LIMIT 40),
  pool AS (
    SELECT c.id, CASE WHEN h.n IS NOT NULL AND c.unit_id IS DISTINCT FROM _unit THEN 1 WHEN c.unit_id = _unit THEN 2 ELSE 3 END AS t, coalesce(h.n, 0) AS n
      FROM public.candidates c LEFT JOIN here h ON h.cid = c.id
     WHERE c.status = 'active' AND coalesce(c.is_enabled, true)
       AND (h.n IS NOT NULL OR c.unit_id = _unit OR (c.unit_id IN (SELECT near.id FROM near) AND coalesce(c.role_key, 'guard') IN ('guard', 'security_guard', '')))),
  free AS (
    SELECT p.* FROM pool p
     WHERE NOT EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = p.id AND d.status IN ('pending', 'accepted') AND d.duty_date <= _last AND d.end_date >= _from)
       AND NOT EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = p.id AND d.unit_id = _unit AND d.status = 'declined' AND d.duty_date <= _last AND d.end_date >= _from)
       AND NOT EXISTS (SELECT 1 FROM public.attendance_entries a WHERE a.candidate_id = p.id AND a.entry_date BETWEEN _from AND _last AND (upper(a.code) IN ('P', 'HD') OR a.ot_hours > 0))
       AND NOT EXISTS (SELECT 1 FROM public.shift_absence_notices s WHERE s.candidate_id = p.id AND s.notice_date BETWEEN _from AND _last AND s.status <> 'withdrawn' AND s.outcome IS DISTINCT FROM 'working')),
  busy AS (
    SELECT a.candidate_id AS cid, count(DISTINCT a.entry_date)::int AS n FROM public.attendance_entries a
     WHERE a.candidate_id IN (SELECT f.id FROM free f) AND a.entry_date BETWEEN _today - 31 AND _today AND (upper(a.code) IN ('P', 'HD') OR a.ot_hours > 0)
     GROUP BY a.candidate_id)
  SELECT c.id, c.employee_code::text, c.full_name::text, d.name::text, c.unit_id, u.code::text, u.name::text, f.t, f.n, coalesce(b.n, 0)
    FROM free f JOIN public.candidates c ON c.id = f.id LEFT JOIN public.designations d ON d.id = c.designation_id
    LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN busy b ON b.cid = f.id
   ORDER BY f.t, CASE WHEN f.t = 1 THEN -f.n ELSE coalesce(b.n, 0) END, c.full_name
   LIMIT 8;
END $$;
REVOKE ALL ON FUNCTION public.duty_free_people(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duty_free_people(uuid, date, date) TO authenticated;
