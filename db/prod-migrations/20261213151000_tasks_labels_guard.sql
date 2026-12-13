-- Task labels: the generic rbac_guard needs a module grant, which most task creators do not have
-- (Tasks is a menu module everyone uses). Labels follow the task rules instead: anyone who may
-- create tasks may add a label; an explicit tasks::labels row (Edit) can withhold it.
BEGIN;
DROP TRIGGER IF EXISTS rbac_guard ON public.task_labels;
DROP POLICY IF EXISTS task_labels_insert ON public.task_labels;
DROP POLICY IF EXISTS task_labels_update ON public.task_labels;
CREATE POLICY task_labels_insert ON public.task_labels FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_can_assign_tasks())
    AND COALESCE((SELECT public.current_user_explicit_permission('tasks','labels','edit')), true)
    AND created_by = (SELECT public.current_user_candidate_id()));
CREATE POLICY task_labels_update ON public.task_labels FOR UPDATE TO authenticated
  USING (COALESCE((SELECT public.current_user_explicit_permission('tasks','labels','edit')), true)
    AND ((SELECT public.current_user_can_manage_tasks()) OR created_by = (SELECT public.current_user_candidate_id())))
  WITH CHECK (COALESCE((SELECT public.current_user_explicit_permission('tasks','labels','edit')), true)
    AND ((SELECT public.current_user_can_manage_tasks()) OR created_by = (SELECT public.current_user_candidate_id())));
COMMIT;
