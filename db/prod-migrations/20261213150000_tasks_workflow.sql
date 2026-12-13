-- Tasks review (13-Dec-2026): access follows Access Control, every change goes through the
-- workflow RPCs (with reasons + history + notices), labels, watchers, attachments on create and
-- on comments, reassign and reschedule.
--
-- * Create = tasks::create (Edit) row; no row = back-office staff (current_user_is_backoffice).
-- * See everyone's tasks = tasks::view_all row (Leadership gets a role row so nothing changes
--   for them); no more fixed role / department names inside the functions.
-- * Direct INSERT/UPDATE on tasks is closed — create_task_group / task_action are the only writers.
-- * Reasons required: reject time request, change due date, reassign, cancel, return work.

BEGIN;

-- ── columns + label set ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS label_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS watcher_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS attachment_paths text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS tasks_watchers_gin ON public.tasks USING gin (watcher_ids);
CREATE INDEX IF NOT EXISTS tasks_labels_gin ON public.tasks USING gin (label_ids);

CREATE TABLE IF NOT EXISTS public.task_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  colour text NOT NULL DEFAULT 'blue'
    CHECK (colour IN ('slate','red','orange','amber','green','teal','blue','violet','pink')),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.candidates(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS task_labels_name_uq ON public.task_labels (lower(trim(name)));
ALTER TABLE public.task_labels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_labels FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.task_labels TO authenticated;

-- ── permission helpers (data-driven) ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.current_user_is_task_overseer()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user()
    OR COALESCE(public.current_user_role_key(),'') IN ('super_admin','admin')
    OR COALESCE(public.current_user_explicit_permission('tasks','view_all','view'), false);
$function$;

CREATE OR REPLACE FUNCTION public.current_user_can_assign_tasks()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_admin_user() OR (
    public.current_user_candidate_id() IS NOT NULL
    AND public.guard_absence_access_allowed()
    AND COALESCE(public.current_user_explicit_permission('tasks','create','edit'),
                 public.current_user_is_backoffice()));
$function$;

-- Leadership kept "see everyone's tasks" through a fixed role/department name; it is now a
-- normal Access Control row (Super Admin can switch it in Access Control). Never overrides
-- a row someone already saved.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'tasks', 'view_all', true, false, false, false
FROM public.roles r WHERE r.key = 'leadership'
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;

-- ── RLS ─────────────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS tasks_insert ON public.tasks;
DROP POLICY IF EXISTS tasks_update ON public.tasks;
DROP POLICY IF EXISTS tasks_select ON public.tasks;
CREATE POLICY tasks_select ON public.tasks FOR SELECT TO authenticated USING (
  created_by = (SELECT public.current_user_candidate_id())
  OR assignee_id = (SELECT public.current_user_candidate_id())
  OR watcher_ids @> ARRAY[(SELECT public.current_user_candidate_id())]
  OR (SELECT public.current_user_is_task_overseer()));

DROP POLICY IF EXISTS task_labels_select ON public.task_labels;
DROP POLICY IF EXISTS task_labels_insert ON public.task_labels;
DROP POLICY IF EXISTS task_labels_update ON public.task_labels;
DROP POLICY IF EXISTS guard_absence_access_gate ON public.task_labels;
CREATE POLICY guard_absence_access_gate ON public.task_labels AS RESTRICTIVE TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));
CREATE POLICY task_labels_select ON public.task_labels FOR SELECT TO authenticated USING (true);
CREATE POLICY task_labels_insert ON public.task_labels FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_can_assign_tasks()) AND created_by = (SELECT public.current_user_candidate_id()));
CREATE POLICY task_labels_update ON public.task_labels FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_manage_tasks()) OR created_by = (SELECT public.current_user_candidate_id()))
  WITH CHECK ((SELECT public.current_user_can_manage_tasks()) OR created_by = (SELECT public.current_user_candidate_id()));

DROP TRIGGER IF EXISTS rbac_guard ON public.task_labels;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.task_labels
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('tasks', 'labels');
DROP TRIGGER IF EXISTS zz_audit ON public.task_labels;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.task_labels
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Tasks');

-- ── storage: private bucket, size/type limits, task + group folders ─────────────────────────
UPDATE storage.buckets SET public = false, file_size_limit = 20971520,
  allowed_mime_types = ARRAY['image/*','application/pdf','application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain','text/csv','video/mp4','video/quicktime','video/3gpp','audio/mpeg','audio/mp4','audio/aac',
    'audio/ogg','audio/webm','audio/amr']
WHERE id = 'task-proofs';

-- Is a stored file still referenced by a task or its history? (Unreferenced = failed upload.)
CREATE OR REPLACE FUNCTION public.task_file_in_use(_path text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.tasks t WHERE _path = ANY(t.proof_paths) OR _path = ANY(t.attachment_paths))
      OR EXISTS (SELECT 1 FROM public.task_events e WHERE e.data -> 'paths' ? _path);
$function$;
REVOKE ALL ON FUNCTION public.task_file_in_use(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.task_file_in_use(text) TO authenticated;

DROP POLICY IF EXISTS task_proofs_read ON storage.objects;
DROP POLICY IF EXISTS task_proofs_write ON storage.objects;
DROP POLICY IF EXISTS task_proofs_delete_unused ON storage.objects;
-- Read: anyone who can see the task (folder = task id) or a task of the group (brief files).
CREATE POLICY task_proofs_read ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'task-proofs' AND EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.id::text = split_part(objects.name, '/', 1)
       OR t.assignment_group_id::text = split_part(objects.name, '/', 1)));
-- Write: people on the task (assignee, creator, watchers, managers) into the task folder;
-- the creator into the group folder (brief attachments).
CREATE POLICY task_proofs_write ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'task-proofs' AND EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE (t.id::text = split_part(objects.name, '/', 1)
           AND (t.assignee_id = (SELECT public.current_user_candidate_id())
                OR t.created_by = (SELECT public.current_user_candidate_id())
                OR t.watcher_ids @> ARRAY[(SELECT public.current_user_candidate_id())]
                OR (SELECT public.current_user_can_manage_tasks())))
       OR (t.assignment_group_id::text = split_part(objects.name, '/', 1)
           AND t.created_by = (SELECT public.current_user_candidate_id()))));
-- Delete: only your own upload, and only while nothing references it (clean-up after a failed save).
CREATE POLICY task_proofs_delete_unused ON storage.objects FOR DELETE TO authenticated USING (
  bucket_id = 'task-proofs' AND owner_id = (SELECT auth.uid())::text
  AND NOT public.task_file_in_use(objects.name));

-- ── notices ─────────────────────────────────────────────────────────────────────────────────
-- Never notify the person who acted; no login = no notice.
CREATE OR REPLACE FUNCTION public.task_notify(_candidate uuid, _task tasks, _type text, _title text, _msg text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid;
BEGIN
  IF _candidate IS NULL THEN RETURN; END IF;
  IF auth.uid() IS NOT NULL AND _candidate = public.current_user_candidate_id() THEN RETURN; END IF;
  _uid := public.get_user_id_by_candidate(_candidate);
  IF _uid IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications(id, user_id, actor_id, type, title, message, link, entity_type, entity_id)
  VALUES (gen_random_uuid(), _uid, auth.uid(), _type, _title, coalesce(_msg,''), '/admin/tasks?task=' || _task.id, 'task', _task.id::text);
END $function$;

-- Notify everyone on a task (creator, assignee, watchers) except the actor, once each.
CREATE OR REPLACE FUNCTION public.task_notify_all(_task tasks, _type text, _title text, _msg text, _skip uuid[] DEFAULT '{}')
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c uuid;
BEGIN
  FOR c IN SELECT DISTINCT x FROM unnest(ARRAY[_task.created_by, _task.assignee_id] || coalesce(_task.watcher_ids,'{}')) x
           WHERE x IS NOT NULL AND NOT (x = ANY(coalesce(_skip,'{}'))) LOOP
    PERFORM public.task_notify(c, _task, _type, _title, _msg);
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.task_notify_all(tasks, text, text, text, uuid[]) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.task_notify(uuid, tasks, text, text, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tasks_after_insert()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.task_events(task_id, actor_id, kind, note, data)
  VALUES (NEW.id, NEW.created_by, 'created', NEW.description, jsonb_build_object('due_at', NEW.due_at));
  PERFORM public.task_notify(NEW.assignee_id, NEW, 'task:assigned', 'New task: ' || NEW.title,
    coalesce('Due ' || to_char(NEW.due_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM'), 'No due date'));
  RETURN NEW;
END $function$;

-- Reassigning or changing the date re-arms the reminders.
CREATE OR REPLACE FUNCTION public.tasks_reset_reminders()
 RETURNS trigger LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
    NEW.reminder_sent_at := NULL; NEW.overdue_sent_at := NULL;
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS tasks_reset_reminders ON public.tasks;
CREATE TRIGGER tasks_reset_reminders BEFORE UPDATE OF due_at, assignee_id ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.tasks_reset_reminders();

-- Due soon (2 h) → assignee; overdue → assignee, creator and watchers.
CREATE OR REPLACE FUNCTION public.send_task_due_reminders()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t public.tasks; n int := 0;
BEGIN
  FOR t IN SELECT * FROM public.tasks WHERE status IN ('open','acknowledged','extension_requested') AND due_at IS NOT NULL
      AND reminder_sent_at IS NULL AND due_at > now() AND due_at <= now() + interval '2 hours' LOOP
    PERFORM public.task_notify(t.assignee_id, t, 'task:due_soon', 'Due soon: ' || t.title,
      'This task is due at ' || to_char(t.due_at AT TIME ZONE 'Asia/Kolkata','DD Mon, HH12:MI AM'));
    UPDATE public.tasks SET reminder_sent_at = now() WHERE id = t.id; n := n+1;
  END LOOP;
  FOR t IN SELECT * FROM public.tasks WHERE status IN ('open','acknowledged','extension_requested') AND due_at IS NOT NULL
      AND overdue_sent_at IS NULL AND due_at <= now() LOOP
    PERFORM public.task_notify(t.assignee_id, t, 'task:overdue', 'Time over: ' || t.title, 'The due time for this task has passed.');
    PERFORM public.task_notify_all(t, 'task:overdue', 'Overdue: ' || t.title,
      'Not completed on time by the assignee.', ARRAY[t.assignee_id]);
    UPDATE public.tasks SET overdue_sent_at = now(), reminder_sent_at = coalesce(reminder_sent_at, now()) WHERE id = t.id; n := n+1;
  END LOOP;
  RETURN n;
END $function$;

-- ── validation helpers ──────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._task_people_ok(_ids uuid[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT (SELECT count(DISTINCT x) FROM unnest(coalesce(_ids,'{}')) x)
       = (SELECT count(*) FROM public.candidates c WHERE c.id = ANY(coalesce(_ids,'{}'))
           AND c.is_enabled AND c.status IN ('active','approved'));
$function$;
CREATE OR REPLACE FUNCTION public._task_labels_ok(_ids uuid[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT (SELECT count(DISTINCT x) FROM unnest(coalesce(_ids,'{}')) x)
       = (SELECT count(*) FROM public.task_labels l WHERE l.id = ANY(coalesce(_ids,'{}')) AND NOT l.archived);
$function$;
CREATE OR REPLACE FUNCTION public._task_paths_ok(_paths text[], _folder uuid)
 RETURNS boolean LANGUAGE sql IMMUTABLE
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM unnest(coalesce(_paths,'{}')) p
                     WHERE split_part(p, '/', 1) <> _folder::text OR p LIKE '%..%');
$function$;
REVOKE ALL ON FUNCTION public._task_people_ok(uuid[]) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._task_labels_ok(uuid[]) FROM public, anon, authenticated;

-- ── create ──────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.create_task_group(text, text, uuid[], uuid[], timestamptz, text);
CREATE OR REPLACE FUNCTION public.create_task_group(_title text, _description text, _departments uuid[], _employees uuid[],
  _due_at timestamptz, _priority text DEFAULT 'medium', _labels uuid[] DEFAULT '{}', _watchers uuid[] DEFAULT '{}')
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); gid uuid := gen_random_uuid(); expected integer;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL OR NOT current_user_can_assign_tasks() OR NOT guard_absence_access_allowed() THEN
    RAISE EXCEPTION 'You do not have access to create tasks. Ask your admin to switch on Tasks › Create in Access Control.' USING ERRCODE='42501';
  END IF;
  IF coalesce(trim(_title),'') = '' THEN RAISE EXCEPTION 'Task title required'; END IF;
  IF _due_at IS NOT NULL AND _due_at <= now() THEN RAISE EXCEPTION 'Choose a due date and time in the future'; END IF;
  SELECT count(DISTINCT e) INTO expected FROM unnest(_employees) e;
  IF expected = 0 THEN RAISE EXCEPTION 'Select at least one employee'; END IF;
  IF (SELECT count(*) FROM candidates c WHERE c.id = ANY(_employees) AND c.is_enabled AND c.status IN ('active','approved')
      AND (cardinality(coalesce(_departments,'{}')) = 0 OR c.department_id = ANY(_departments))) <> expected THEN
    RAISE EXCEPTION 'A selected employee is unavailable or outside the selected departments';
  END IF;
  IF NOT _task_labels_ok(_labels) THEN RAISE EXCEPTION 'A selected label no longer exists'; END IF;
  IF NOT _task_people_ok(_watchers) THEN RAISE EXCEPTION 'A person to keep informed is not an active employee'; END IF;
  INSERT INTO tasks(title, description, created_by, assignee_id, department_id, due_at, priority, assignment_group_id, label_ids, watcher_ids)
  SELECT trim(_title), coalesce(_description,''), me, c.id, c.department_id, _due_at, coalesce(_priority,'medium'), gid,
         ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_labels,'{}')) x),
         ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_watchers,'{}')) x WHERE x <> c.id)
  FROM candidates c WHERE c.id = ANY(_employees);
  RETURN gid;
END $function$;
REVOKE ALL ON FUNCTION public.create_task_group(text, text, uuid[], uuid[], timestamptz, text, uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_task_group(text, text, uuid[], uuid[], timestamptz, text, uuid[], uuid[]) TO authenticated;

-- Brief files uploaded right after create (folder = group id) are added to every task of the group.
CREATE OR REPLACE FUNCTION public.task_group_attach(_group uuid, _paths text[])
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := current_user_candidate_id(); r record;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL OR NOT guard_absence_access_allowed() THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE='42501'; END IF;
  IF cardinality(coalesce(_paths,'{}')) = 0 THEN RETURN; END IF;
  IF NOT _task_paths_ok(_paths, _group) THEN RAISE EXCEPTION 'Files must be uploaded to this task'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tasks WHERE assignment_group_id = _group AND created_by = me) THEN RAISE EXCEPTION 'Only the task creator can add brief files'; END IF;
  FOR r IN UPDATE tasks SET attachment_paths = attachment_paths || _paths, updated_at = now()
           WHERE assignment_group_id = _group AND created_by = me RETURNING id LOOP
    INSERT INTO task_events(task_id, actor_id, kind, note, data)
    VALUES (r.id, me, 'attach', NULL, jsonb_build_object('actor_name', (SELECT full_name FROM candidates WHERE id = me), 'paths', to_jsonb(_paths)));
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.task_group_attach(uuid, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.task_group_attach(uuid, text[]) TO authenticated;

-- ── every change ────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.task_action(uuid, text, text, timestamptz, text[]);
CREATE OR REPLACE FUNCTION public.task_action(_task_id uuid, _action text, _note text DEFAULT NULL, _until timestamptz DEFAULT NULL,
  _paths text[] DEFAULT NULL, _assignee uuid DEFAULT NULL, _labels uuid[] DEFAULT NULL, _watchers uuid[] DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t public.tasks; nt public.tasks; me uuid := public.current_user_candidate_id();
  is_assignee boolean; is_manager boolean; is_party boolean;
  reason text := nullif(trim(coalesce(_note,'')), '');
  extra jsonb := '{}'::jsonb; whenfmt text;
BEGIN
  IF auth.uid() IS NULL OR me IS NULL OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tasks WHERE id = _task_id FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Task not found'; END IF;
  is_assignee := t.assignee_id = me;
  is_manager := (t.created_by = me AND COALESCE(public.current_user_explicit_permission('tasks','manage','edit'), true))
                OR public.current_user_can_manage_tasks();
  is_party := is_assignee OR is_manager OR t.created_by = me OR me = ANY(t.watcher_ids) OR public.current_user_is_task_overseer();
  IF NOT is_party THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _action NOT IN ('comment') AND NOT (is_assignee OR is_manager) THEN RAISE EXCEPTION 'Not allowed'; END IF;

  IF _action IN ('acknowledge','request_extension','complete','approve_extension','reject_extension','reschedule','reassign','cancel')
     AND t.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'This task is not open'; END IF;
  IF _paths IS NOT NULL AND NOT public._task_paths_ok(_paths, t.id) THEN RAISE EXCEPTION 'Files must be uploaded to this task'; END IF;

  IF _action = 'acknowledge' THEN
    IF NOT is_assignee THEN RAISE EXCEPTION 'Only the assignee can acknowledge'; END IF;
    UPDATE public.tasks SET status = CASE WHEN status='open' THEN 'acknowledged' ELSE status END,
      acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now() WHERE id = t.id;
    PERFORM public.task_notify(t.created_by, t, 'task:acknowledged', 'Task acknowledged: ' || t.title, reason);

  ELSIF _action = 'request_extension' THEN
    IF NOT is_assignee THEN RAISE EXCEPTION 'Only the assignee can ask for more time'; END IF;
    IF _until IS NULL OR _until <= now() OR reason IS NULL THEN RAISE EXCEPTION 'New date and reason are required'; END IF;
    UPDATE public.tasks SET status='extension_requested', extension_until=_until, extension_reason=reason,
      acknowledged_at = coalesce(acknowledged_at, now()), updated_at=now() WHERE id=t.id;
    PERFORM public.task_notify_all(t, 'task:extension_requested', 'More time requested: ' || t.title,
      'Until ' || to_char(_until AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY, HH12:MI AM') || ' — ' || reason);

  ELSIF _action IN ('approve_extension','reject_extension','reschedule') THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Only the task creator or a task manager can decide'; END IF;
    IF _action = 'reject_extension' THEN
      IF t.status <> 'extension_requested' THEN RAISE EXCEPTION 'No time request to decline'; END IF;
      IF reason IS NULL THEN RAISE EXCEPTION 'Write why more time is not approved'; END IF;
      UPDATE public.tasks SET status='acknowledged', extension_until=NULL, updated_at=now() WHERE id=t.id;
      PERFORM public.task_notify_all(t, 'task:extension_rejected', 'More time not approved: ' || t.title, reason);
    ELSE
      IF coalesce(_until, t.extension_until) IS NULL OR coalesce(_until, t.extension_until) <= now() THEN RAISE EXCEPTION 'Choose a future deadline'; END IF;
      -- Approving the assignee's own request carries their reason; any other date change needs one.
      IF reason IS NULL AND NOT (_action = 'approve_extension' AND t.status = 'extension_requested') THEN
        RAISE EXCEPTION 'Write the reason for changing the due date';
      END IF;
      whenfmt := to_char(coalesce(_until, t.extension_until) AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY, HH12:MI AM');
      UPDATE public.tasks SET due_at = coalesce(_until, extension_until, due_at),
        status = CASE WHEN status = 'extension_requested' THEN 'acknowledged' ELSE status END,
        extension_until=NULL, updated_at=now() WHERE id=t.id;
      PERFORM public.task_notify_all(t,
        CASE WHEN t.status = 'extension_requested' THEN 'task:extension_approved' ELSE 'task:rescheduled' END,
        'New due date: ' || t.title, whenfmt || coalesce(' — ' || reason, ''));
      _until := coalesce(_until, t.extension_until);
    END IF;

  ELSIF _action = 'reassign' THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Only the task creator or a task manager can reassign'; END IF;
    IF _assignee IS NULL OR _assignee = t.assignee_id THEN RAISE EXCEPTION 'Choose the new person'; END IF;
    IF reason IS NULL THEN RAISE EXCEPTION 'Write the reason for reassigning'; END IF;
    IF NOT public._task_people_ok(ARRAY[_assignee]) THEN RAISE EXCEPTION 'The new person is not an active employee'; END IF;
    UPDATE public.tasks SET assignee_id = _assignee,
      department_id = (SELECT department_id FROM candidates WHERE id = _assignee),
      watcher_ids = array_remove(watcher_ids, _assignee),
      status = 'open', acknowledged_at = NULL, extension_until = NULL, extension_reason = NULL, updated_at = now()
    WHERE id = t.id RETURNING * INTO nt;
    extra := jsonb_build_object('from_assignee', t.assignee_id, 'to_assignee', _assignee,
      'from_name', (SELECT full_name FROM candidates WHERE id = t.assignee_id),
      'to_name', (SELECT full_name FROM candidates WHERE id = _assignee));
    PERFORM public.task_notify(t.assignee_id, t, 'task:reassigned', 'Task moved to someone else: ' || t.title, reason);
    PERFORM public.task_notify(_assignee, nt, 'task:assigned', 'New task: ' || t.title,
      coalesce('Due ' || to_char(nt.due_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') || ' — ', '') || reason);
    PERFORM public.task_notify_all(nt, 'task:reassigned', 'Task reassigned: ' || t.title,
      coalesce(extra->>'from_name','') || ' → ' || coalesce(extra->>'to_name','') || ' — ' || reason, ARRAY[t.assignee_id, _assignee]);

  ELSIF _action = 'complete' THEN
    IF NOT is_assignee THEN RAISE EXCEPTION 'Only the assignee can submit the work'; END IF;
    IF reason IS NULL THEN RAISE EXCEPTION 'Please write a note'; END IF;
    UPDATE public.tasks SET status='completed', review_status='pending', reviewed_at=NULL, completion_note=reason, completed_at=now(),
      proof_paths = proof_paths || coalesce(_paths,'{}'), acknowledged_at = coalesce(acknowledged_at, now()),
      updated_at=now() WHERE id=t.id;
    PERFORM public.task_notify_all(t, 'task:submitted', 'Task submitted for review: ' || t.title, reason);

  ELSIF _action = 'accept' THEN
    IF NOT is_manager OR t.status <> 'completed' OR t.review_status <> 'pending' THEN RAISE EXCEPTION 'Only the reviewer can accept submitted work'; END IF;
    UPDATE public.tasks SET review_status='accepted', reviewed_at=now(), updated_at=now() WHERE id=t.id;
    PERFORM public.task_notify_all(t, 'task:accepted', 'Task accepted: ' || t.title, reason);

  ELSIF _action = 'reopen' THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Not allowed'; END IF;
    IF t.status <> 'completed' THEN RAISE EXCEPTION 'Only submitted or completed work can be returned'; END IF;
    IF reason IS NULL OR _until IS NULL OR _until <= now() THEN RAISE EXCEPTION 'Feedback and a future date/time are required'; END IF;
    UPDATE public.tasks SET status='open', review_status='returned', feedback=reason, reviewed_at=now(), completed_at=NULL,
      acknowledged_at=NULL, extension_until=NULL, due_at=_until, updated_at=now() WHERE id=t.id;
    PERFORM public.task_notify_all(t, 'task:reopen', 'Task returned with feedback: ' || t.title, reason);

  ELSIF _action = 'cancel' THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Not allowed'; END IF;
    IF reason IS NULL THEN RAISE EXCEPTION 'Write the reason for cancelling'; END IF;
    UPDATE public.tasks SET status='cancelled', updated_at=now() WHERE id=t.id;
    PERFORM public.task_notify_all(t, 'task:cancel', 'Task cancelled: ' || t.title, reason);

  ELSIF _action = 'labels' THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Only the task creator or a task manager can change labels'; END IF;
    IF NOT public._task_labels_ok(_labels) THEN RAISE EXCEPTION 'A selected label no longer exists'; END IF;
    UPDATE public.tasks SET label_ids = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_labels,'{}')) x), updated_at = now() WHERE id = t.id;
    extra := jsonb_build_object('labels', (SELECT coalesce(jsonb_agg(name ORDER BY name), '[]') FROM task_labels WHERE id = ANY(coalesce(_labels,'{}'))));

  ELSIF _action = 'watchers' THEN
    IF NOT is_manager THEN RAISE EXCEPTION 'Only the task creator or a task manager can change who is kept informed'; END IF;
    IF NOT public._task_people_ok(_watchers) THEN RAISE EXCEPTION 'A person to keep informed is not an active employee'; END IF;
    UPDATE public.tasks SET watcher_ids = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_watchers,'{}')) x WHERE x <> t.assignee_id), updated_at = now()
    WHERE id = t.id RETURNING * INTO nt;
    extra := jsonb_build_object('watchers', (SELECT coalesce(jsonb_agg(full_name ORDER BY full_name), '[]') FROM candidates WHERE id = ANY(nt.watcher_ids)));
    PERFORM public.task_notify(c, nt, 'task:watching', 'You are kept informed: ' || t.title, 'You will get updates on this task.')
      FROM unnest(nt.watcher_ids) c WHERE NOT (c = ANY(t.watcher_ids));

  ELSIF _action = 'comment' THEN
    IF reason IS NULL AND cardinality(coalesce(_paths,'{}')) = 0 THEN RAISE EXCEPTION 'Write a comment or attach a file'; END IF;
    PERFORM public.task_notify_all(t, 'task:comment',
      'New comment on: ' || t.title,
      coalesce((SELECT full_name FROM candidates WHERE id = me), 'Someone') || ': ' ||
      coalesce(left(reason, 180), cardinality(_paths) || ' file(s) attached'));

  ELSE RAISE EXCEPTION 'Unknown action'; END IF;

  INSERT INTO public.task_events(task_id, actor_id, kind, note, data)
  VALUES (t.id, me, _action, reason, jsonb_strip_nulls(extra || jsonb_build_object(
    'actor_name', (SELECT full_name FROM candidates WHERE id = me),
    'until', _until, 'paths', CASE WHEN cardinality(coalesce(_paths,'{}')) > 0 THEN to_jsonb(_paths) END,
    'previous_status', t.status, 'previous_review', t.review_status,
    'from', CASE WHEN _action IN ('request_extension','approve_extension','reschedule','reopen') THEN t.due_at END)));
END $function$;
REVOKE ALL ON FUNCTION public.task_action(uuid, text, text, timestamptz, text[], uuid, uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.task_action(uuid, text, text, timestamptz, text[], uuid, uuid[], uuid[]) TO authenticated;

-- ── My pending: time requests waiting on me (patched into the live function, nothing else changes)
DO $do$
DECLARE def text; anchor text := $a$             WHERE t.created_by = me AND t.assignee_id <> me AND t.status = 'completed' AND t.review_status = 'pending') x
    ) g WHERE g.n > 0;$a$;
BEGIN
  def := pg_get_functiondef('public.my_pending_items'::regproc);
  IF position('time_request' IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE NOTICE 'my_pending_items task anchor not found; skipped'; RETURN; END IF;
  def := replace(def, anchor, $r$             WHERE t.created_by = me AND t.assignee_id <> me AND t.status = 'completed' AND t.review_status = 'pending') x
      UNION ALL
      SELECT 'time_request', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 request for more time' ELSE count(*) || ' requests for more time' END,
        string_agg(x.title, ', ' ORDER BY x.updated_at) FILTER (WHERE x.rn <= 3), min(x.extension_until), min(x.updated_at), 'high'
      FROM (SELECT t.id, t.title, t.extension_until, t.updated_at, row_number() OVER (ORDER BY t.updated_at) rn
              FROM public.tasks t
             WHERE t.created_by = me AND t.assignee_id <> me AND t.status = 'extension_requested') x
    ) g WHERE g.n > 0;$r$);
  EXECUTE def;
END $do$;

COMMIT;
