-- "Can't come" notices go to the site's primary field officer(s) when the site has one, else every field officer covering it (field_officer_scope also lists guards, so role = field_officer).
CREATE OR REPLACE FUNCTION public._absence_officers(_cand uuid, _unit uuid) RETURNS TABLE(candidate_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH fos AS (SELECT f.candidate_id, coalesce(f.is_primary, false) AS p FROM public.field_officer_scope f
                JOIN public.candidates o ON o.id = f.candidate_id AND o.status = 'active' AND coalesce(o.is_enabled, true) AND o.role_key = 'field_officer'
               WHERE f.unit_id = _unit)
  SELECT DISTINCT x.id FROM (
    SELECT fos.candidate_id AS id FROM fos WHERE fos.p OR NOT EXISTS (SELECT 1 FROM fos f2 WHERE f2.p)
    UNION SELECT c.reports_to::uuid FROM public.candidates c WHERE c.id = _cand AND c.reports_to IS NOT NULL
    UNION SELECT da.assigned_by FROM public.duty_assignments da
           WHERE da.candidate_id = _cand AND da.status = 'accepted'
             AND (now() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN da.duty_date AND da.end_date
  ) x JOIN public.candidates o ON o.id = x.id
  WHERE x.id IS NOT NULL AND x.id <> _cand AND o.status = 'active' AND coalesce(o.is_enabled, true);
$$;
REVOKE ALL ON FUNCTION public._absence_officers(uuid, uuid) FROM PUBLIC, anon, authenticated;
