-- A person put under "Keep informed" while a task is created is told once, the same notice they
-- already get when they are added later. One notice per task group, not one per assigned person.
-- Safe to run twice.
DO $do$
DECLARE d text := pg_get_functiondef('public.create_task_group(text,text,uuid[],uuid[],timestamptz,text,uuid[],uuid[])'::regprocedure);
  before text := E'  FROM candidates c WHERE c.id = ANY(_employees);\n  RETURN gid;';
  after_ text := E'  FROM candidates c WHERE c.id = ANY(_employees);\n'
    || E'  PERFORM public.task_notify(w.person, w.task, ''task:watching'', ''You are kept informed: '' || trim(_title), ''You will get updates on this task.'')\n'
    || E'  FROM (SELECT DISTINCT ON (p.x) p.x AS person, t AS task FROM public.tasks t CROSS JOIN LATERAL unnest(t.watcher_ids) p(x)\n'
    || E'        WHERE t.assignment_group_id = gid ORDER BY p.x, t.id) w\n'
    || E'  WHERE w.person <> me AND NOT (w.person = ANY(_employees));\n'
    || E'  RETURN gid;';
BEGIN
  IF position('task:watching' IN d) > 0 THEN RETURN; END IF;
  IF position(before IN d) = 0 THEN RAISE EXCEPTION 'create_task_group has changed; review this migration'; END IF;
  EXECUTE replace(d, before, after_);
END $do$;
