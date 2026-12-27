-- A representative (often a field officer) gets hearing reminders without having the Case Desk; tapping the
-- reminder opened "Access denied". The reminder text says everything, so for them it carries no link.
DO $do$
DECLARE src text := pg_get_functiondef('public.send_legal_hearing_alerts()'::regprocedure);
  was text := $x$'/admin/cases?case=' || pr.id::text, 'legal_case', pr.id::text$x$;
BEGIN
  IF position('has_desk' IN src) > 0 THEN RETURN; END IF;
  IF position(was IN src) = 0 OR position('SELECT DISTINCT p.user_id, d.* FROM due d' IN src) = 0 THEN
    RAISE EXCEPTION 'send_legal_hearing_alerts: text not found'; END IF;
  src := replace(src, 'SELECT DISTINCT p.user_id, d.* FROM due d', $x$SELECT DISTINCT p.user_id,
           (EXISTS (SELECT 1 FROM public.effective_permissions_for(p.cid) e WHERE e.module_key = 'legal_cases' AND e.can_view)
             OR (SELECT role_key FROM public.candidates WHERE id = p.cid) IN ('admin','super_admin')) AS has_desk, d.* FROM due d$x$);
  EXECUTE replace(src, was, $x$CASE WHEN pr.has_desk THEN '/admin/cases?case=' || pr.id::text ELSE '' END, 'legal_case', pr.id::text$x$);
END $do$;
