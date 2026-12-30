-- A manager asks for a person of the own team to be offboarded (last day + reason). The request goes to the
-- recruiter of that side (office staff / guards), who starts the normal offboarding. The manager never disables anyone:
-- the request follows the employee record by itself (exit started, finished) and the manager is told.
CREATE TABLE IF NOT EXISTS public.team_exit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id),
  last_day date NOT NULL,
  reason_id uuid REFERENCES public.offboarding_reasons(id),
  reason text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','started','done','declined','cancelled')),
  requested_by uuid NOT NULL REFERENCES public.candidates(id),
  requested_by_user uuid NOT NULL,
  decided_by uuid REFERENCES public.candidates(id),
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS team_exit_requests_one_open ON public.team_exit_requests(candidate_id) WHERE status IN ('requested','started');
CREATE INDEX IF NOT EXISTS team_exit_requests_by ON public.team_exit_requests(requested_by, created_at DESC);
ALTER TABLE public.team_exit_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_exit_requests FROM anon, authenticated;
GRANT SELECT ON public.team_exit_requests TO authenticated;
DROP POLICY IF EXISTS team_exit_requests_read ON public.team_exit_requests;
CREATE POLICY team_exit_requests_read ON public.team_exit_requests FOR SELECT TO authenticated
  USING (requested_by = (SELECT public.current_user_candidate_id())
    OR ((SELECT public.current_user_can_recruit()) AND public.current_user_hires(public.hiring_side_of(candidate_id))));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.team_exit_requests;
CREATE POLICY guard_absence_access_gate ON public.team_exit_requests AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));
DROP TRIGGER IF EXISTS zz_audit ON public.team_exit_requests;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.team_exit_requests FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('employees');

-- My team = the department I head and the drivers I lead (same as the My Team card).
CREATE OR REPLACE FUNCTION public.my_team_has(_candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _candidate IS DISTINCT FROM public.current_user_candidate_id() AND public.guard_absence_access_allowed()
    AND public.current_user_explicit_permission('dashboard', 'w_team_exit', 'view') IS DISTINCT FROM false
    AND (EXISTS (SELECT 1 FROM candidates c JOIN departments d ON d.id = c.department_id AND d.enabled
           WHERE c.id = _candidate AND d.head_candidate_id = public.current_user_candidate_id())
      OR EXISTS (SELECT 1 FROM transport_team_members t WHERE t.manager_id = public.current_user_candidate_id() AND t.driver_id = _candidate));
$$;

CREATE OR REPLACE FUNCTION public.team_exit_request(_candidate uuid, _last_day date, _reason uuid, _note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE who record; me record; rname text; rid uuid; u uuid; side text; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_current_employee_active() OR NOT public.my_team_has(_candidate) THEN
    RAISE EXCEPTION 'You can ask only for people of your own team' USING errcode = '42501';
  END IF;
  SELECT c.id, c.full_name, c.employee_code, c.is_enabled, c.status, c.preferred_joining_date INTO who FROM candidates c WHERE c.id = _candidate FOR UPDATE;
  IF NOT coalesce(who.is_enabled, true) OR who.status NOT IN ('active','approved') THEN RAISE EXCEPTION '% is not working here any more', who.full_name USING errcode = '22023'; END IF;
  SELECT r.name INTO rname FROM offboarding_reasons r WHERE r.id = _reason AND r.enabled;
  IF rname IS NULL THEN RAISE EXCEPTION 'Choose the reason' USING errcode = '22023'; END IF;
  IF _last_day IS NULL THEN RAISE EXCEPTION 'Choose the last working day' USING errcode = '22023'; END IF;
  IF _last_day < today - 60 OR _last_day > today + 180 THEN RAISE EXCEPTION 'Check the last working day' USING errcode = '22023'; END IF;
  -- A second tap gives the same request back.
  SELECT x.id INTO rid FROM team_exit_requests x WHERE x.candidate_id = _candidate AND x.status IN ('requested','started');
  IF rid IS NOT NULL THEN RETURN rid; END IF;
  SELECT c.id, c.full_name INTO me FROM candidates c WHERE c.id = public.current_user_candidate_id();
  INSERT INTO team_exit_requests(candidate_id, last_day, reason_id, reason, note, requested_by, requested_by_user)
  VALUES (_candidate, _last_day, _reason, rname, coalesce(trim(_note), ''), me.id, auth.uid()) RETURNING id INTO rid;
  side := public.hiring_side_of(_candidate);
  FOR u IN SELECT h.user_id FROM public.hiring_team_user_ids(side) h LOOP
    PERFORM public.rec_notify(u, 'recruitment', 'Exit request: ' || who.full_name || coalesce(' (' || who.employee_code || ')', ''),
      me.full_name || ' asks to offboard ' || who.full_name || '. Last day ' || to_char(_last_day, 'DD Mon YYYY') || '. Reason: ' || rname || '.',
      '/admin/dashboard?exits=1', rid);
  END LOOP;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.team_exit_cancel(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record; u uuid;
BEGIN
  UPDATE team_exit_requests x SET status = 'cancelled', decided_at = now(), updated_at = now()
   WHERE x.id = _id AND x.status = 'requested' AND x.requested_by = public.current_user_candidate_id()
  RETURNING x.*, (SELECT c.full_name FROM candidates c WHERE c.id = x.candidate_id) AS person INTO r;
  IF r.id IS NULL THEN RAISE EXCEPTION 'The exit has already started. Please speak to Recruitment.' USING errcode = '22023'; END IF;
  FOR u IN SELECT h.user_id FROM public.hiring_team_user_ids(public.hiring_side_of(r.candidate_id)) h LOOP
    PERFORM public.rec_notify(u, 'recruitment', 'Exit request taken back: ' || r.person, r.person || ' stays. Nothing to do.', '/admin/dashboard?exits=1', r.id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.team_exit_decline(_id uuid, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record;
BEGIN
  SELECT x.*, c.full_name AS person INTO r FROM team_exit_requests x JOIN candidates c ON c.id = x.candidate_id WHERE x.id = _id FOR UPDATE OF x;
  IF r.id IS NULL OR NOT public.current_user_module_access('recruitment', 'edit') OR NOT public.current_user_hires(public.hiring_side_of(r.candidate_id)) THEN
    RAISE EXCEPTION 'This request is not with you' USING errcode = '42501';
  END IF;
  IF coalesce(trim(_note), '') = '' THEN RAISE EXCEPTION 'Say why, the manager will read it' USING errcode = '22023'; END IF;
  IF r.status <> 'requested' THEN RAISE EXCEPTION 'This request is already answered' USING errcode = '22023'; END IF;
  UPDATE team_exit_requests SET status = 'declined', decision_note = trim(_note), decided_by = public.current_user_candidate_id(), decided_at = now(), updated_at = now() WHERE id = _id;
  PERFORM public.rec_notify(r.requested_by_user, 'own_exit_request', 'Exit request declined: ' || r.person, trim(_note), '/admin/dashboard', r.id);
END $$;

-- 'mine' = what I asked, 'team' = open requests of my team, 'hiring' = waiting for my hiring side (and exits not finished yet).
CREATE OR REPLACE FUNCTION public.team_exit_list(_scope text DEFAULT 'mine') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'candidate_id', x.candidate_id, 'full_name', c.full_name, 'employee_code', c.employee_code,
      'designation', g.name, 'department', d.name, 'last_day', x.last_day, 'reason_id', x.reason_id, 'reason', x.reason, 'note', x.note,
      'status', x.status, 'decision_note', x.decision_note, 'created_at', x.created_at, 'requested_by', rq.full_name,
      'mine', x.requested_by = public.current_user_candidate_id()) ORDER BY x.created_at DESC), '[]'::jsonb)
  FROM (SELECT * FROM team_exit_requests t WHERE auth.uid() IS NOT NULL AND public.is_current_employee_active() AND CASE _scope
      WHEN 'mine' THEN t.requested_by = public.current_user_candidate_id() AND (t.status IN ('requested','started') OR t.updated_at > now() - interval '30 days')
      WHEN 'team' THEN t.status IN ('requested','started') AND public.my_team_has(t.candidate_id)
      WHEN 'hiring' THEN t.status IN ('requested','started') AND public.current_user_module_access('recruitment', 'edit') AND public.current_user_hires(public.hiring_side_of(t.candidate_id))
      ELSE false END ORDER BY t.created_at DESC LIMIT 200) x
  JOIN candidates c ON c.id = x.candidate_id JOIN candidates rq ON rq.id = x.requested_by
  LEFT JOIN designations g ON g.id = c.designation_id LEFT JOIN departments d ON d.id = c.department_id;
$$;

-- The request follows the employee record, whoever does the exit and wherever it is done.
CREATE OR REPLACE FUNCTION public.team_exit_follow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record; st text;
BEGIN
  st := CASE WHEN NOT coalesce(NEW.is_enabled, true) OR NEW.status = 'inactive' THEN 'done'
             WHEN NEW.offboarding_details ->> 'collection_status' = 'pending' THEN 'started' END;
  IF st IS NULL THEN RETURN NULL; END IF;
  FOR r IN UPDATE team_exit_requests x SET status = st, updated_at = now(), decided_by = coalesce(x.decided_by, public.current_user_candidate_id()), decided_at = coalesce(x.decided_at, now())
     WHERE x.candidate_id = NEW.id AND x.status IN ('requested','started') AND x.status <> st RETURNING x.* LOOP
    PERFORM public.rec_notify(r.requested_by_user, 'own_exit_request',
      CASE st WHEN 'done' THEN 'Exit complete: ' ELSE 'Exit started: ' END || NEW.full_name,
      CASE st WHEN 'done' THEN NEW.full_name || ' is offboarded.' ELSE 'Recruitment has started the exit. Uniform and things are being collected.' END,
      '/admin/dashboard', r.id);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_team_exit_follow ON public.candidates;
CREATE TRIGGER zz_team_exit_follow AFTER UPDATE OF is_enabled, status, offboarding_details ON public.candidates
  FOR EACH ROW WHEN (NEW.is_enabled IS DISTINCT FROM OLD.is_enabled OR NEW.status IS DISTINCT FROM OLD.status OR NEW.offboarding_details IS DISTINCT FROM OLD.offboarding_details)
  EXECUTE FUNCTION public.team_exit_follow();

REVOKE ALL ON FUNCTION public.my_team_has(uuid), public.team_exit_request(uuid, date, uuid, text), public.team_exit_cancel(uuid),
  public.team_exit_decline(uuid, text), public.team_exit_list(text), public.team_exit_follow() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_team_has(uuid), public.team_exit_request(uuid, date, uuid, text), public.team_exit_cancel(uuid),
  public.team_exit_decline(uuid, text), public.team_exit_list(text) TO authenticated;
NOTIFY pgrst, 'reload schema';
