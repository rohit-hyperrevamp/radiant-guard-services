-- Approving a sales deal timed out (2-Jan-2027): "who in recruitment is told" read every employee once for
-- every login (18 s, limit 8 s). Same people as before: start from the few who can edit Recruitment and
-- find their record through the indexed mobile.
CREATE OR REPLACE FUNCTION public.hiring_team_user_ids(_side text)
 RETURNS TABLE(user_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH a AS MATERIALIZED (SELECT x.user_id FROM public.user_ids_with_module_access('recruitment', 'edit') x),
  p AS MATERIALIZED (
    SELECT a.user_id, c.id AS candidate_id
      FROM a JOIN auth.users u ON u.id = a.user_id
      CROSS JOIN LATERAL (
        SELECT c.id FROM public.candidates c
         WHERE c.mobile = substring(u.email::text from '^phone-(.*)@radiantguard\.local$')
           AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
         ORDER BY c.created_at DESC LIMIT 1) c
  )
  SELECT p.user_id FROM p WHERE public.candidate_is_asked_for_hiring(p.candidate_id, _side);
$function$;
