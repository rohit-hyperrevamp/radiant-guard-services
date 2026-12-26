-- Client records (owner plan 26-Dec, step 1): a person without a branch limit could read every client site, and guards have
-- no branch. Guards and site staff now read only the sites they are posted or sent to. Office staff and field officers are unchanged.
CREATE OR REPLACE FUNCTION public.current_user_posted_unit_ids()
 RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce(array_agg(DISTINCT x.u) FILTER (WHERE x.u IS NOT NULL), '{}'::uuid[])
    FROM (SELECT public.current_user_candidate_id() AS id) me
    CROSS JOIN LATERAL (
      SELECT c.unit_id AS u FROM public.candidates c WHERE c.id = me.id
      UNION SELECT cu.unit_id FROM public.candidate_units cu WHERE cu.candidate_id = me.id
      UNION SELECT da.unit_id FROM public.duty_assignments da WHERE da.candidate_id = me.id
      UNION SELECT e.unit_id FROM public.attendance_entries e WHERE e.candidate_id = me.id AND e.entry_date > current_date - 400
    ) x;
$function$;
REVOKE ALL ON FUNCTION public.current_user_posted_unit_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_posted_unit_ids() TO authenticated;

DROP POLICY IF EXISTS "Guards read only their own sites" ON public.units;
CREATE POLICY "Guards read only their own sites" ON public.units AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_is_backoffice())
      OR id = ANY ((SELECT public.current_user_posted_unit_ids())::uuid[])
      OR id = ANY ((SELECT public.current_user_unit_ids())::uuid[]));
