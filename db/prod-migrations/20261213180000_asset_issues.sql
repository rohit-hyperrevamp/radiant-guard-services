-- Asset Manager issue / return records (13-Dec, owner approved).
--
-- Until now an Asset Manager item was "issued" only by ticking it in the employee
-- form (`candidates.assigned_asset_ids`), with no date, serial or condition. Each
-- hand-over is now a dated row in `asset_issues`; returning it closes the row with
-- the date, condition and a note (and an optional recovery amount for a lost or
-- damaged item). Rows are written only by `asset_issue` / `asset_return`, which
-- check Control Center → Asset Manager edit in the database and keep
-- `candidates.assigned_asset_ids` in step (added on issue, removed on the last
-- return) so the employee form and the exit checklist keep working.
-- Purely additive: no existing row is changed by this migration.

CREATE TABLE IF NOT EXISTS public.asset_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE RESTRICT,
  serial_no text,
  condition_out text NOT NULL DEFAULT 'good',
  issued_on date NOT NULL,
  issued_by uuid DEFAULT auth.uid(),
  expected_return date,
  returned_on date,
  condition_in text,
  return_note text,
  recovery_amount numeric,
  returned_by uuid,
  request_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_issues_condition_out CHECK (condition_out IN ('new','good','fair','damaged')),
  CONSTRAINT asset_issues_condition_in CHECK (condition_in IS NULL OR condition_in IN ('good','fair','damaged','lost')),
  CONSTRAINT asset_issues_expected_after_issue CHECK (expected_return IS NULL OR expected_return >= issued_on),
  CONSTRAINT asset_issues_return_after_issue CHECK (returned_on IS NULL OR returned_on >= issued_on),
  CONSTRAINT asset_issues_return_complete CHECK ((returned_on IS NULL) = (condition_in IS NULL)),
  CONSTRAINT asset_issues_recovery CHECK (recovery_amount IS NULL OR (recovery_amount >= 0 AND returned_on IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS asset_issues_asset_idx ON public.asset_issues (asset_id, issued_on DESC);
CREATE INDEX IF NOT EXISTS asset_issues_candidate_idx ON public.asset_issues (candidate_id, issued_on DESC);
CREATE INDEX IF NOT EXISTS asset_issues_open_idx ON public.asset_issues (issued_on DESC) WHERE returned_on IS NULL;
-- One open issue per serial of an item (a phone / SIM / laptop is with one person at a time).
CREATE UNIQUE INDEX IF NOT EXISTS asset_issues_open_serial_uq
  ON public.asset_issues (asset_id, lower(btrim(serial_no)))
  WHERE returned_on IS NULL AND coalesce(btrim(serial_no), '') <> '';
-- A double click sends the same key: the second call returns the first row.
CREATE UNIQUE INDEX IF NOT EXISTS asset_issues_request_key_uq ON public.asset_issues (request_key) WHERE request_key IS NOT NULL;

ALTER TABLE public.asset_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asset_issues FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.asset_issues TO authenticated;

-- Read: Asset Manager (Control Center view + the Asset Manager row not switched off),
-- Employees viewers for the employees they can already see, and the holder's own rows.
DROP POLICY IF EXISTS asset_issues_read ON public.asset_issues;
CREATE POLICY asset_issues_read ON public.asset_issues FOR SELECT TO authenticated
  USING (
    (SELECT public.is_admin_user())
    OR candidate_id = (SELECT public.current_user_candidate_id())
    OR ((SELECT public.current_user_module_access('control_center','view'))
        AND (SELECT public.current_user_view_allowed('control_center','asset_manager')))
    OR ((SELECT public.current_user_module_access('employees','view'))
        AND EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = asset_issues.candidate_id))
  );
DROP POLICY IF EXISTS guard_absence_access_gate ON public.asset_issues;
CREATE POLICY guard_absence_access_gate ON public.asset_issues AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));

DROP TRIGGER IF EXISTS rbac_guard ON public.asset_issues;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.asset_issues
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('control_center', 'asset_manager');
DROP TRIGGER IF EXISTS zz_audit ON public.asset_issues;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.asset_issues
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Asset Manager');

-- Who may issue / take back: Control Center edit and the Asset Manager row not withheld.
CREATE OR REPLACE FUNCTION public.current_user_can_issue_assets()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user()
      OR (public.current_user_module_access('control_center','edit')
          AND public.current_user_action_allowed('control_center','asset_manager','edit') IS NOT FALSE);
$$;
REVOKE ALL ON FUNCTION public.current_user_can_issue_assets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_issue_assets() TO authenticated;

CREATE OR REPLACE FUNCTION public._asset_india_today()
RETURNS date LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

-- Issue one item to one person.
CREATE OR REPLACE FUNCTION public.asset_issue(
  _asset_id uuid, _candidate_id uuid, _serial_no text DEFAULT NULL, _condition text DEFAULT 'good',
  _issued_on date DEFAULT NULL, _expected_return date DEFAULT NULL, _request_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _me uuid := auth.uid();
  _today date := public._asset_india_today();
  _on date := coalesce(_issued_on, public._asset_india_today());
  _serial text := nullif(btrim(coalesce(_serial_no, '')), '');
  _cond text := lower(coalesce(nullif(btrim(_condition), ''), 'good'));
  _key text := nullif(btrim(coalesce(_request_key, '')), '');
  _asset public.assets%ROWTYPE;
  _cand record;
  _existing public.asset_issues%ROWTYPE;
  _id uuid;
  _holder uuid;
BEGIN
  IF _me IS NULL OR NOT public.current_user_can_issue_assets() THEN
    RAISE EXCEPTION 'You do not have permission to issue assets' USING ERRCODE = '42501';
  END IF;
  IF _key IS NOT NULL THEN
    SELECT * INTO _existing FROM public.asset_issues WHERE request_key = _key;
    IF FOUND THEN
      RETURN jsonb_build_object('id', _existing.id, 'repeated', true);
    END IF;
  END IF;
  IF _cond NOT IN ('new','good','fair','damaged') THEN RAISE EXCEPTION 'Choose the condition the item is handed over in'; END IF;
  IF _on > _today THEN RAISE EXCEPTION 'The issue date cannot be in the future'; END IF;
  IF _on < DATE '2000-01-01' THEN RAISE EXCEPTION 'Check the issue date'; END IF;
  IF _expected_return IS NOT NULL AND _expected_return < _on THEN
    RAISE EXCEPTION 'The expected return date cannot be before the issue date';
  END IF;

  SELECT * INTO _asset FROM public.assets WHERE id = _asset_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found'; END IF;
  IF NOT _asset.enabled THEN RAISE EXCEPTION '"%" is switched off. Put it back in use before issuing it.', _asset.name; END IF;

  SELECT id, full_name, status INTO _cand FROM public.candidates WHERE id = _candidate_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Employee not found'; END IF;
  IF coalesce(_cand.status, '') IN ('inactive', 'rejected') THEN
    RAISE EXCEPTION '% has left or was not hired; items cannot be issued to them.', _cand.full_name;
  END IF;

  IF _serial IS NOT NULL THEN
    SELECT i.candidate_id INTO _holder FROM public.asset_issues i
     WHERE i.asset_id = _asset_id AND i.returned_on IS NULL AND lower(btrim(i.serial_no)) = lower(_serial)
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Serial % of "%" is already with %. Mark it returned first.', _serial, _asset.name,
        coalesce((SELECT full_name FROM public.candidates WHERE id = _holder), 'someone else') USING ERRCODE = '23505';
    END IF;
  END IF;

  INSERT INTO public.asset_issues (asset_id, candidate_id, serial_no, condition_out, issued_on, issued_by, expected_return, request_key)
  VALUES (_asset_id, _candidate_id, _serial, _cond, _on, _me, _expected_return, _key)
  RETURNING id INTO _id;

  UPDATE public.candidates
     SET assigned_asset_ids = array_append(coalesce(assigned_asset_ids, '{}'::uuid[]), _asset_id)
   WHERE id = _candidate_id AND NOT (coalesce(assigned_asset_ids, '{}'::uuid[]) @> ARRAY[_asset_id]);

  INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
  SELECT u, _me, 'held_asset_issued', 'Company item handed to you',
         concat(_asset.name, CASE WHEN _serial IS NOT NULL THEN ' (serial ' || _serial || ')' END,
                ' was issued to you on ', to_char(_on, 'DD Mon YYYY'),
                CASE WHEN _expected_return IS NOT NULL THEN '. Please return it by ' || to_char(_expected_return, 'DD Mon YYYY') END, '.'),
         '/admin/profile', 'asset_issue', _id::text
    FROM (SELECT public.get_user_id_by_candidate_id(_candidate_id) AS u) x
   WHERE u IS NOT NULL AND u IS DISTINCT FROM _me;

  RETURN jsonb_build_object('id', _id, 'repeated', false);
END $$;
REVOKE ALL ON FUNCTION public.asset_issue(uuid, uuid, text, text, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_issue(uuid, uuid, text, text, date, date, text) TO authenticated;

-- Take an item back (or record it lost / damaged). Closing twice is refused.
CREATE OR REPLACE FUNCTION public.asset_return(
  _issue_id uuid, _returned_on date DEFAULT NULL, _condition text DEFAULT 'good',
  _note text DEFAULT NULL, _recovery_amount numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _me uuid := auth.uid();
  _today date := public._asset_india_today();
  _on date := coalesce(_returned_on, public._asset_india_today());
  _cond text := lower(coalesce(nullif(btrim(_condition), ''), 'good'));
  _note_t text := nullif(btrim(coalesce(_note, '')), '');
  _iss public.asset_issues%ROWTYPE;
  _name text;
BEGIN
  IF _me IS NULL OR NOT public.current_user_can_issue_assets() THEN
    RAISE EXCEPTION 'You do not have permission to take back assets' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _iss FROM public.asset_issues WHERE id = _issue_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue record not found'; END IF;
  IF _iss.returned_on IS NOT NULL THEN
    RAISE EXCEPTION 'This item was already marked returned on %', to_char(_iss.returned_on, 'DD Mon YYYY');
  END IF;
  IF _cond NOT IN ('good','fair','damaged','lost') THEN RAISE EXCEPTION 'Choose the condition it came back in'; END IF;
  IF _on > _today THEN RAISE EXCEPTION 'The return date cannot be in the future'; END IF;
  IF _on < _iss.issued_on THEN
    RAISE EXCEPTION 'The return date cannot be before the issue date (%)', to_char(_iss.issued_on, 'DD Mon YYYY');
  END IF;
  IF _cond IN ('damaged','lost') AND _note_t IS NULL THEN
    RAISE EXCEPTION 'Write what happened when an item comes back damaged or is lost';
  END IF;
  IF _recovery_amount IS NOT NULL AND _recovery_amount < 0 THEN RAISE EXCEPTION 'Recovery amount cannot be negative'; END IF;

  UPDATE public.asset_issues
     SET returned_on = _on, condition_in = _cond, return_note = _note_t,
         recovery_amount = CASE WHEN _recovery_amount IS NULL OR _recovery_amount = 0 THEN NULL ELSE round(_recovery_amount, 2) END,
         returned_by = _me
   WHERE id = _issue_id;

  -- Drop the item from the employee form only when they hold no other open copy of it.
  IF NOT EXISTS (SELECT 1 FROM public.asset_issues
                  WHERE candidate_id = _iss.candidate_id AND asset_id = _iss.asset_id AND returned_on IS NULL) THEN
    UPDATE public.candidates
       SET assigned_asset_ids = array_remove(assigned_asset_ids, _iss.asset_id)
     WHERE id = _iss.candidate_id AND assigned_asset_ids @> ARRAY[_iss.asset_id];
  END IF;

  SELECT name INTO _name FROM public.assets WHERE id = _iss.asset_id;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
  SELECT u, _me, 'held_asset_returned',
         CASE WHEN _cond = 'lost' THEN 'Company item recorded as lost' ELSE 'Company item return recorded' END,
         concat(coalesce(_name, 'Item'), CASE WHEN _iss.serial_no IS NOT NULL THEN ' (serial ' || _iss.serial_no || ')' END,
                CASE WHEN _cond = 'lost' THEN ' was recorded as lost on ' ELSE ' was taken back on ' END, to_char(_on, 'DD Mon YYYY'),
                CASE WHEN _recovery_amount > 0 THEN '. Amount to be recovered: Rs ' || to_char(round(_recovery_amount, 2), 'FM99,99,99,990.00') END, '.'),
         '/admin/profile', 'asset_issue', _iss.id::text
    FROM (SELECT public.get_user_id_by_candidate_id(_iss.candidate_id) AS u) x
   WHERE u IS NOT NULL AND u IS DISTINCT FROM _me;

  RETURN jsonb_build_object('id', _iss.id, 'returned_on', _on);
END $$;
REVOKE ALL ON FUNCTION public.asset_return(uuid, date, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_return(uuid, date, text, text, numeric) TO authenticated;

-- Issue register for Asset Manager, with names resolved (definer so names are complete;
-- gated like asset_holders()). _state: 'open' | 'returned' | 'all'.
CREATE OR REPLACE FUNCTION public.asset_issue_list(_state text DEFAULT 'all', _asset_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid, asset_id uuid, asset_name text, asset_category text, candidate_id uuid, full_name text,
  employee_code text, person_status text, serial_no text, condition_out text, issued_on date,
  expected_return date, returned_on date, condition_in text, return_note text, recovery_amount numeric,
  issued_by_name text, returned_by_name text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_admin_user()
          OR (public.current_user_module_access('control_center','view')
              AND public.current_user_view_allowed('control_center','asset_manager'))) THEN
    RAISE EXCEPTION 'You do not have access to Asset Manager' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT i.id, i.asset_id, a.name, a.category, i.candidate_id, c.full_name, c.employee_code::text, c.status::text,
           i.serial_no, i.condition_out, i.issued_on, i.expected_return, i.returned_on, i.condition_in, i.return_note,
           i.recovery_amount,
           (SELECT ci.full_name FROM public.candidates ci WHERE ci.id = public.get_candidate_id_by_user_id(i.issued_by)),
           (SELECT cr.full_name FROM public.candidates cr WHERE cr.id = public.get_candidate_id_by_user_id(i.returned_by)),
           i.created_at
      FROM public.asset_issues i
      JOIN public.assets a ON a.id = i.asset_id
      JOIN public.candidates c ON c.id = i.candidate_id
     WHERE (_asset_id IS NULL OR i.asset_id = _asset_id)
       AND CASE coalesce(_state, 'all')
             WHEN 'open' THEN i.returned_on IS NULL
             WHEN 'returned' THEN i.returned_on IS NOT NULL
             ELSE true END
     ORDER BY (i.returned_on IS NULL) DESC, coalesce(i.returned_on, i.issued_on) DESC, i.created_at DESC
     LIMIT 5000;
END $$;
REVOKE ALL ON FUNCTION public.asset_issue_list(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_issue_list(text, uuid) TO authenticated;

-- Deleting a catalogue item with issue history is refused with a plain message
-- (the foreign key would refuse it anyway, with a technical one).
CREATE OR REPLACE FUNCTION public.assets_keep_assigned()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _holders int; _issues int;
BEGIN
  SELECT count(*) INTO _holders FROM public.candidates WHERE assigned_asset_ids @> ARRAY[OLD.id];
  IF _holders > 0 THEN
    RAISE EXCEPTION '% employee(s) still hold this asset. Switch it off instead, or take it back from them first.', _holders
      USING ERRCODE = '23503';
  END IF;
  SELECT count(*) INTO _issues FROM public.asset_issues WHERE asset_id = OLD.id;
  IF _issues > 0 THEN
    RAISE EXCEPTION 'This item has % issue record(s). Switch it off instead so its history stays.', _issues
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
