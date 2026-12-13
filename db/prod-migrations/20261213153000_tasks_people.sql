-- Names on tasks: guards and other front-line staff cannot read the staff directory
-- (staff_data_gate), so the task page showed "Someone" for the person who assigned the work.
-- This returns name / ID / designation only for people on tasks the caller can see.
BEGIN;
CREATE OR REPLACE FUNCTION public.task_people(_ids uuid[])
 RETURNS TABLE(id uuid, full_name text, employee_code text, designation text, department_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT public.current_user_candidate_id() AS id, public.current_user_is_task_overseer() AS overseer),
  ids AS (SELECT DISTINCT x FROM unnest(coalesce(_ids, '{}')) x LIMIT 1000)
  SELECT c.id, c.full_name, c.employee_code, d.name, c.department_id
  FROM ids JOIN public.candidates c ON c.id = ids.x
  LEFT JOIN public.designations d ON d.id = c.designation_id, me
  WHERE (SELECT auth.uid()) IS NOT NULL AND me.id IS NOT NULL AND public.guard_absence_access_allowed()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE (c.id = t.created_by OR c.id = t.assignee_id OR c.id = ANY(t.watcher_ids))
        AND (me.overseer OR t.created_by = me.id OR t.assignee_id = me.id OR me.id = ANY(t.watcher_ids)));
$function$;
REVOKE ALL ON FUNCTION public.task_people(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.task_people(uuid[]) TO authenticated;
COMMIT;
