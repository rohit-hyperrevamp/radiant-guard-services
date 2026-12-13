-- Task tables: no anonymous access and no direct writes; reads stay under RLS, every change
-- goes through create_task_group / task_group_attach / task_action (SECURITY DEFINER).
BEGIN;
REVOKE ALL ON public.tasks, public.task_events, public.task_labels FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.tasks, public.task_events FROM authenticated;
GRANT SELECT ON public.tasks, public.task_events TO authenticated;
-- (authenticated never had UPDATE/DELETE on tasks; deleting task history stays impossible from the API.)
REVOKE TRUNCATE, REFERENCES, TRIGGER, DELETE ON public.task_labels FROM authenticated;
COMMIT;
