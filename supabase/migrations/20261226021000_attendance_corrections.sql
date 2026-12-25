-- "Client sent a correction" (owner 26-Dec): the client corrects attendance after it was approved (and often after
-- payroll and the invoice). The corrected days are a PROPOSAL; the approved muster changes only on approval.
-- On approval, in one transaction: the old muster is kept as a version, the days are written, and the money goes
-- exactly one way: the same invoice is reopened (same number), or the difference goes to a later invoice
-- (contract_rate_arrears), or it is not billed; guards' differences go through the payroll amendment.
-- When the difference is NOT put on this invoice, a matching minus line stays on the closed period, so the closed
-- invoice keeps its amount and the same money is never billed twice.

INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path)
SELECT 'attendance_correction', 'Client attendance correction', 'Corrected attendance sent by the client after approval: changed days, invoice and pay difference', 'period', '/admin/approvals'
WHERE NOT EXISTS (SELECT 1 FROM public.workflow_definitions WHERE key = 'attendance_correction');
-- Same approvers as reopening a closed period; changeable in Workflow Manager.
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, approver_candidate_id, approver_candidate_ids, approver_department_id, approver_designation_ids, action_label)
SELECT d.id, s.step_order, s.key, s.name, s.description, s.approver_role_key, s.approver_role_keys, s.approver_candidate_id, s.approver_candidate_ids, s.approver_department_id, s.approver_designation_ids, s.action_label
  FROM public.workflow_definitions d
  JOIN public.workflow_definitions p ON p.key = 'period_reopen'
  JOIN public.workflow_steps s ON s.workflow_id = p.id AND s.is_active
 WHERE d.key = 'attendance_correction' AND NOT EXISTS (SELECT 1 FROM public.workflow_steps x WHERE x.workflow_id = d.id);

CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  correction_no integer NOT NULL,
  -- 'applying' exists only inside the transaction that writes the days (or previews them and rolls back).
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'applying', 'approved', 'withdrawn')),
  base_version integer NOT NULL,
  new_version integer,
  reason text NOT NULL DEFAULT '',
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  old_files jsonb NOT NULL DEFAULT '[]'::jsonb,
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  base_print text NOT NULL DEFAULT '',
  applied_changes jsonb,
  side_changes jsonb,
  -- Per guard: duties before, after, difference.
  duties jsonb,
  bill jsonb,
  pay jsonb,
  client_choice text CHECK (client_choice IN ('regenerate', 'next_invoice', 'not_billed')),
  guard_choices jsonb NOT NULL DEFAULT '{}'::jsonb,
  invoices jsonb,
  payroll_paid boolean,
  request_id uuid REFERENCES public.approval_requests(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  decided_by uuid,
  decided_at timestamptz,
  UNIQUE (unit_id, period_start, period_end, correction_no),
  CHECK (period_end >= period_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_corrections_one_open ON public.attendance_corrections (unit_id, period_start, period_end)
  WHERE status IN ('draft', 'submitted', 'applying');
CREATE TABLE IF NOT EXISTS public.attendance_correction_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  correction_id uuid NOT NULL REFERENCES public.attendance_corrections(id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor uuid,
  action text NOT NULL,
  note text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS attendance_correction_events_idx ON public.attendance_correction_events (correction_id, id);

-- No direct reads or writes: everything goes through the functions below (money is shown only to those who may see it).
ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_correction_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_corrections, public.attendance_correction_events FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS staff_data_gate ON public.attendance_corrections;
CREATE POLICY staff_data_gate ON public.attendance_corrections AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.current_user_is_backoffice()));
DROP POLICY IF EXISTS staff_data_gate ON public.attendance_correction_events;
CREATE POLICY staff_data_gate ON public.attendance_correction_events AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.current_user_is_backoffice()));
DROP TRIGGER IF EXISTS zz_audit ON public.attendance_corrections;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.attendance_corrections FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Attendance');

-- The log cannot be edited: events never change; a decided correction never changes; nothing is ever deleted.
CREATE OR REPLACE FUNCTION public.attendance_correction_keep_log()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_TABLE_NAME = 'attendance_corrections' AND TG_OP = 'UPDATE' THEN
    IF OLD.status NOT IN ('approved', 'withdrawn') THEN
      NEW.updated_at := now();
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'The attendance correction log cannot be changed or deleted' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS a0_keep_log ON public.attendance_corrections;
CREATE TRIGGER a0_keep_log BEFORE UPDATE OR DELETE ON public.attendance_corrections FOR EACH ROW EXECUTE FUNCTION public.attendance_correction_keep_log();
DROP TRIGGER IF EXISTS a0_keep_log ON public.attendance_correction_events;
CREATE TRIGGER a0_keep_log BEFORE UPDATE OR DELETE ON public.attendance_correction_events FOR EACH ROW EXECUTE FUNCTION public.attendance_correction_keep_log();
DROP TRIGGER IF EXISTS a0_keep_log_all ON public.attendance_corrections;
CREATE TRIGGER a0_keep_log_all BEFORE TRUNCATE ON public.attendance_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.attendance_correction_keep_log();
DROP TRIGGER IF EXISTS a0_keep_log_all ON public.attendance_correction_events;
CREATE TRIGGER a0_keep_log_all BEFORE TRUNCATE ON public.attendance_correction_events FOR EACH STATEMENT EXECUTE FUNCTION public.attendance_correction_keep_log();

-- A muster version the sheet has moved past is a record: until now any signed-in person could rewrite it.
CREATE OR REPLACE FUNCTION public.attendance_version_keep()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.attendance_sheets s WHERE s.unit_id = OLD.unit_id
       AND s.period_start = OLD.period_start AND s.period_end = OLD.period_end AND s.current_version > OLD.version) THEN
    RAISE EXCEPTION 'An earlier attendance version cannot be changed or deleted' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS a0_version_keep ON public.attendance_sheet_versions;
CREATE TRIGGER a0_version_keep BEFORE UPDATE OR DELETE ON public.attendance_sheet_versions FOR EACH ROW EXECUTE FUNCTION public.attendance_version_keep();

-- One settlement per correction, held by the database.
ALTER TABLE public.contract_rate_arrears ADD COLUMN IF NOT EXISTS correction_id uuid REFERENCES public.attendance_corrections(id);
CREATE UNIQUE INDEX IF NOT EXISTS contract_rate_arrears_correction_once ON public.contract_rate_arrears (correction_id) WHERE correction_id IS NOT NULL;
ALTER TABLE public.invoice_extra_charges ADD COLUMN IF NOT EXISTS correction_id uuid REFERENCES public.attendance_corrections(id);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_extra_charges_correction_once ON public.invoice_extra_charges (correction_id) WHERE correction_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public._attendance_correction_applying(_unit uuid, _day date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.attendance_corrections c
    WHERE c.id::text = current_setting('app.attendance_correction', true) AND c.status = 'applying'
      AND c.unit_id = _unit AND _day BETWEEN c.period_start AND c.period_end);
$$;

-- The minus line is part of the correction, not an ordinary charge.
CREATE OR REPLACE FUNCTION public.invoice_correction_line_keep()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.correction_id IS NOT NULL AND NOT public._attendance_correction_applying(NEW.unit_id, NEW.period_start) THEN
      RAISE EXCEPTION 'This line is made only by an approved attendance correction' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.correction_id IS NOT NULL OR (TG_OP = 'UPDATE' AND NEW.correction_id IS NOT NULL) THEN
    RAISE EXCEPTION 'This line belongs to an approved attendance correction and stops the same amount being billed twice, so it cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS a0_correction_line_keep ON public.invoice_extra_charges;
CREATE TRIGGER a0_correction_line_keep BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_extra_charges FOR EACH ROW EXECUTE FUNCTION public.invoice_correction_line_keep();

-- The card the approved muster was checked against is kept once a correction refers to it.
CREATE OR REPLACE FUNCTION public.attendance_card_keep_for_correction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.attendance_corrections c WHERE c.unit_id = OLD.unit_id AND c.period_start = OLD.period_start
       AND c.period_end = OLD.period_end AND c.status IN ('submitted', 'approved')
       AND (c.old_files @> jsonb_build_array(jsonb_build_object('path', OLD.storage_path)) OR c.files @> jsonb_build_array(jsonb_build_object('path', OLD.storage_path)))) THEN
    RAISE EXCEPTION 'This sheet is kept as proof for a client correction, so it cannot be removed' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_keep_for_correction ON public.attendance_card_copies;
CREATE TRIGGER a0_keep_for_correction BEFORE DELETE ON public.attendance_card_copies FOR EACH ROW EXECUTE FUNCTION public.attendance_card_keep_for_correction();

-- ── Who may do what ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._attendance_correction_decides()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(public.current_user_is_super_admin(), false) OR EXISTS (
    SELECT 1 FROM public.workflow_step_approver_ids('attendance_correction', public.approval_first_step('attendance_correction')) a
     WHERE a = public.current_user_candidate_id());
$$;
CREATE OR REPLACE FUNCTION public._attendance_correction_can(_unit uuid, _act text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(public.current_user_is_backoffice(), false) AND (public._attendance_correction_decides() OR (
    (coalesce(public.current_user_office_all_sites(), false) OR _unit = ANY (coalesce(public.current_user_unit_ids(), '{}')))
    AND CASE _act
      WHEN 'edit' THEN coalesce(public.current_user_module_access('attendance', 'edit'), false) OR coalesce(public.current_user_module_access('invoice', 'edit'), false)
      ELSE coalesce(public.current_user_module_access('attendance', 'view'), false) OR coalesce(public.current_user_module_access('invoice', 'view'), false)
        OR coalesce(public.current_user_module_access('payroll', 'view'), false) END));
$$;

-- ── Files: private bucket attendance-cards, corrections/<correction id>/… ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.attendance_correction_file_ok(_name text, _act text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections;
BEGIN
  IF _act = 'delete' AND _name NOT LIKE 'corrections/%' THEN
    RETURN NOT EXISTS (SELECT 1 FROM public.attendance_corrections x WHERE x.status IN ('submitted', 'approved')
      AND x.old_files @> jsonb_build_array(jsonb_build_object('path', _name)));
  END IF;
  IF split_part(_name, '/', 2) !~ '^[0-9a-f-]{36}$' THEN RETURN false; END IF;
  SELECT * INTO c FROM public.attendance_corrections WHERE id = split_part(_name, '/', 2)::uuid;
  IF c.id IS NULL THEN RETURN false; END IF;
  IF _act = 'read' THEN RETURN public._attendance_correction_can(c.unit_id, 'view'); END IF;
  RETURN c.status = 'draft' AND public._attendance_correction_can(c.unit_id, 'edit');
END $$;
DROP POLICY IF EXISTS "attendance correction files read" ON storage.objects;
CREATE POLICY "attendance correction files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'attendance-cards' AND name LIKE 'corrections/%' AND public.attendance_correction_file_ok(name, 'read'));
DROP POLICY IF EXISTS "attendance correction files add" ON storage.objects;
CREATE POLICY "attendance correction files add" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'attendance-cards' AND name LIKE 'corrections/%' AND public.attendance_correction_file_ok(name, 'write'));
-- Attendance editors may add files anywhere in this bucket; the corrections folder is only for an open correction, and never overwritten.
DROP POLICY IF EXISTS "attendance correction files only open" ON storage.objects;
CREATE POLICY "attendance correction files only open" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (CASE WHEN bucket_id = 'attendance-cards' AND name LIKE 'corrections/%' THEN public.attendance_correction_file_ok(name, 'write') ELSE true END);
DROP POLICY IF EXISTS "attendance correction files no overwrite" ON storage.objects;
CREATE POLICY "attendance correction files no overwrite" ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (CASE WHEN bucket_id = 'attendance-cards' THEN public.attendance_correction_file_ok(name, 'delete') ELSE true END)
  WITH CHECK (CASE WHEN bucket_id = 'attendance-cards' AND name LIKE 'corrections/%' THEN public.attendance_correction_file_ok(name, 'write') ELSE true END);
DROP POLICY IF EXISTS "attendance correction files kept" ON storage.objects;
CREATE POLICY "attendance correction files kept" ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (CASE WHEN bucket_id = 'attendance-cards' THEN public.attendance_correction_file_ok(name, 'delete') ELSE true END);

-- ── Reading the muster ────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._attendance_correction_rows(_unit uuid, _start date, _end date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'unit_id', e.unit_id, 'candidate_id', e.candidate_id, 'designation_id', e.designation_id,
    'shift_hours', e.shift_hours, 'is_reliever', e.is_reliever, 'entry_date', e.entry_date, 'code', e.code, 'ot_hours', e.ot_hours,
    'ed_from_cap', e.ed_from_cap, 'rule_applied', e.rule_applied, 'rule_orig_code', e.rule_orig_code, 'rule_orig_ot', e.rule_orig_ot) ORDER BY e.entry_date, e.id), '[]'::jsonb)
  FROM public.attendance_entries e WHERE e.unit_id = _unit AND e.entry_date BETWEEN _start AND _end;
$$;
-- These people's days anywhere else around the period: the "main site" rule may move them there.
CREATE OR REPLACE FUNCTION public._attendance_correction_side(_cands uuid[], _unit uuid, _start date, _end date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', e.unit_id, 'candidate_id', e.candidate_id, 'designation_id', e.designation_id,
    'shift_hours', e.shift_hours, 'is_reliever', e.is_reliever, 'entry_date', e.entry_date, 'code', e.code, 'ot_hours', e.ot_hours)), '[]'::jsonb)
  FROM public.attendance_entries e WHERE e.candidate_id = ANY (_cands) AND e.entry_date BETWEEN _start - 62 AND _end + 62
    AND NOT (e.unit_id = _unit AND e.entry_date BETWEEN _start AND _end);
$$;
CREATE OR REPLACE FUNCTION public._attendance_correction_print(_unit uuid, _start date, _end date)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT md5(coalesce(string_agg(concat_ws('|', e.candidate_id, coalesce(e.designation_id::text, ''), e.shift_hours, e.is_reliever, e.entry_date, e.code, trim_scale(e.ot_hours)), ',' ORDER BY e.candidate_id, e.entry_date, e.id), ''))
  FROM public.attendance_entries e WHERE e.unit_id = _unit AND e.entry_date BETWEEN _start AND _end;
$$;
CREATE OR REPLACE FUNCTION public._attendance_correction_diff(_before jsonb, _after jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH b AS (SELECT * FROM jsonb_to_recordset(_before) AS x(unit_id uuid, candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, entry_date date, code text, ot_hours numeric)),
       a AS (SELECT * FROM jsonb_to_recordset(_after) AS x(unit_id uuid, candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, entry_date date, code text, ot_hours numeric)),
       k AS (
    SELECT coalesce(a.unit_id, b.unit_id) unit_id, coalesce(a.candidate_id, b.candidate_id) candidate_id,
      CASE WHEN a.candidate_id IS NULL THEN b.designation_id ELSE a.designation_id END designation_id,
      coalesce(a.shift_hours, b.shift_hours) shift_hours, coalesce(a.is_reliever, b.is_reliever) is_reliever, coalesce(a.entry_date, b.entry_date) d,
      coalesce(b.code, '') bc, coalesce(b.ot_hours, 0) bo, coalesce(a.code, '') ac, coalesce(a.ot_hours, 0) ao
    FROM b FULL JOIN a ON a.unit_id = b.unit_id AND a.candidate_id = b.candidate_id AND coalesce(a.designation_id::text, '') = coalesce(b.designation_id::text, '')
      AND a.shift_hours = b.shift_hours AND a.is_reliever = b.is_reliever AND a.entry_date = b.entry_date)
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', k.unit_id, 'unit_code', u.code, 'candidate_id', k.candidate_id, 'designation_id', k.designation_id,
    'shift_hours', k.shift_hours, 'is_reliever', k.is_reliever, 'date', k.d, 'before_code', k.bc, 'before_ed', k.bo, 'code', k.ac, 'ed', k.ao)
    ORDER BY k.candidate_id, k.d), '[]'::jsonb)
  FROM k LEFT JOIN public.units u ON u.id = k.unit_id WHERE k.bc IS DISTINCT FROM k.ac OR k.bo <> k.ao;
$$;
CREATE OR REPLACE FUNCTION public._attendance_correction_event(_id uuid, _action text, _note text, _details jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO public.attendance_correction_events (correction_id, actor, action, note, details)
  VALUES (_id, public.current_user_candidate_id(), _action, coalesce(_note, ''), coalesce(_details, '{}'::jsonb));
$$;
-- Why a correction cannot be made now (null = it can).
CREATE OR REPLACE FUNCTION public._attendance_correction_block(_unit uuid, _start date, _end date)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN s.id IS NULL OR s.status <> 'approved' THEN 'This attendance is not approved yet, so change the days on the sheet itself.'
    WHEN s.amendment_status IN ('open', 'submitted') THEN 'An amendment of this attendance is still open. Finish it first.'
    WHEN s.amendment_status = 'approved' THEN 'The pay difference of the last correction is not posted yet. Open Payroll for this period and process it first.'
  END FROM (SELECT 1) x LEFT JOIN public.attendance_sheets s ON s.unit_id = _unit AND s.period_start = _start AND s.period_end = _end;
$$;

-- ── Writing the days (called only by the preview, which rolls back, and by the approval) ──────────────────────
CREATE OR REPLACE FUNCTION public._attendance_correction_write(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections;
BEGIN
  UPDATE public.attendance_corrections SET status = 'applying' WHERE id = _id RETURNING * INTO c;
  PERFORM set_config('app.attendance_correction', _id::text, true);
  DELETE FROM public.attendance_entries e
   USING jsonb_to_recordset(c.changes) AS x(candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, date date, code text, ed numeric)
   WHERE e.unit_id = c.unit_id AND e.candidate_id = x.candidate_id AND e.designation_id IS NOT DISTINCT FROM x.designation_id
     AND e.shift_hours = x.shift_hours AND e.is_reliever = x.is_reliever AND e.entry_date = x.date AND x.code = '' AND x.ed = 0;
  UPDATE public.attendance_entries e SET code = x.code, ot_hours = x.ed, ed_from_cap = false
    FROM jsonb_to_recordset(c.changes) AS x(candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, date date, code text, ed numeric)
   WHERE e.unit_id = c.unit_id AND e.candidate_id = x.candidate_id AND e.designation_id IS NOT DISTINCT FROM x.designation_id
     AND e.shift_hours = x.shift_hours AND e.is_reliever = x.is_reliever AND e.entry_date = x.date AND NOT (x.code = '' AND x.ed = 0);
  INSERT INTO public.attendance_entries (unit_id, candidate_id, designation_id, shift_hours, is_reliever, entry_date, code, ot_hours)
  SELECT c.unit_id, x.candidate_id, x.designation_id, x.shift_hours, x.is_reliever, x.date, x.code, x.ed
    FROM jsonb_to_recordset(c.changes) AS x(candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, date date, code text, ed numeric, before_code text, before_ed numeric)
   WHERE NOT (x.code = '' AND x.ed = 0) AND NOT EXISTS (SELECT 1 FROM public.attendance_entries e WHERE e.unit_id = c.unit_id AND e.candidate_id = x.candidate_id
     AND e.designation_id IS NOT DISTINCT FROM x.designation_id AND e.shift_hours = x.shift_hours AND e.is_reliever = x.is_reliever AND e.entry_date = x.date)
     AND x.before_code = '' AND x.before_ed = 0;
END $$;

-- ── What people call ──────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._attendance_correction_json(_c public.attendance_corrections)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE dec boolean := public._attendance_correction_decides();
  sb boolean := dec OR coalesce(public.current_user_module_access('invoice', 'view'), false);
  sp boolean := dec OR coalesce(public.current_user_module_access('payroll', 'view'), false);
  ar public.contract_rate_arrears; ids uuid[];
BEGIN
  SELECT * INTO ar FROM public.contract_rate_arrears WHERE correction_id = _c.id;
  SELECT array_agg(DISTINCT (x ->> 'candidate_id')::uuid) INTO ids FROM jsonb_array_elements(_c.changes || coalesce(_c.applied_changes, '[]') || coalesce(_c.side_changes, '[]')) x;
  RETURN (to_jsonb(_c) - 'bill' - 'pay' - 'guard_choices' - 'base_print') || jsonb_build_object(
    'print', _c.base_print,
    'invoices', CASE WHEN sb OR _c.invoices IS NULL THEN _c.invoices ELSE (SELECT jsonb_agg(x - 'taxable') FROM jsonb_array_elements(_c.invoices) x) END,
    'has_bill', _c.bill IS NOT NULL, 'has_pay', _c.pay IS NOT NULL,
    'bill', CASE WHEN sb THEN _c.bill END, 'pay', CASE WHEN sp THEN _c.pay END,
    'guard_choices', CASE WHEN sp THEN _c.guard_choices ELSE '{}'::jsonb END,
    'by', (SELECT full_name FROM public.candidates WHERE id = _c.created_by),
    'decided_by_name', (SELECT full_name FROM public.candidates WHERE id = _c.decided_by),
    'people', (SELECT coalesce(jsonb_object_agg(p.id, jsonb_build_object('code', p.employee_code, 'name', p.full_name)), '{}'::jsonb) FROM public.candidates p WHERE p.id = ANY (ids)),
    'arrears', CASE WHEN sb AND ar.id IS NOT NULL THEN jsonb_build_object('status', ar.status, 'start', ar.billed_period_start, 'end', ar.billed_period_end,
        'invoice_no', CASE ar.status WHEN 'separate' THEN ar.billed_note WHEN 'added' THEN public.period_invoice_lock(ar.unit_id, ar.billed_period_start, ar.billed_period_end) END) END,
    'invoice_now', public.period_invoice_lock(_c.unit_id, _c.period_start, _c.period_end),
    'pay_posted', _c.new_version IS NOT NULL AND EXISTS (SELECT 1 FROM public.payroll_run_snapshots n JOIN public.payroll_runs r ON r.id = n.payroll_run_id
        WHERE r.unit_id = _c.unit_id AND r.period_start = _c.period_start AND r.period_end = _c.period_end AND n.version >= _c.new_version),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'action', e.action, 'note', e.note, 'by', p.full_name,
        'details', CASE WHEN e.action = 'money' THEN e.details - (CASE WHEN sb THEN '' ELSE 'bill' END) - (CASE WHEN sp THEN '' ELSE 'pay' END) - (CASE WHEN sp THEN '' ELSE 'guard_choices' END) WHEN sb THEN e.details ELSE e.details - 'invoices' END) ORDER BY e.id), '[]'::jsonb)
        FROM public.attendance_correction_events e LEFT JOIN public.candidates p ON p.id = e.actor WHERE e.correction_id = _c.id));
END $$;

CREATE OR REPLACE FUNCTION public.attendance_correction_state(_unit uuid, _start date, _end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE dec boolean; v integer;
BEGIN
  IF NOT public._attendance_correction_can(_unit, 'view') THEN RETURN jsonb_build_object('can_view', false); END IF;
  dec := public._attendance_correction_decides();
  SELECT current_version INTO v FROM public.attendance_sheets WHERE unit_id = _unit AND period_start = _start AND period_end = _end;
  RETURN jsonb_build_object('can_view', true, 'can_raise', public._attendance_correction_can(_unit, 'edit'), 'can_decide', dec,
    'see_bill', dec OR coalesce(public.current_user_module_access('invoice', 'view'), false),
    'see_pay', dec OR coalesce(public.current_user_module_access('payroll', 'view'), false),
    'block', public._attendance_correction_block(_unit, _start, _end), 'version', coalesce(v, 1),
    'invoice_no', public.period_invoice_lock(_unit, _start, _end),
    'invoice_sites', (SELECT count(DISTINCT o.unit_id) FROM public.final_invoice_units fu JOIN public.final_invoice_units o ON o.final_invoice_id = fu.final_invoice_id
        WHERE fu.unit_id = _unit AND fu.period_start <= _end AND fu.period_end >= _start),
    'payroll_paid', EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.unit_id = _unit AND r.period_start = _start AND r.period_end = _end AND r.payroll_status = 'processed'),
    'corrections', (SELECT coalesce(jsonb_agg(public._attendance_correction_json(c) ORDER BY c.correction_no DESC), '[]'::jsonb)
        FROM public.attendance_corrections c WHERE c.unit_id = _unit AND c.period_start = _start AND c.period_end = _end));
END $$;

CREATE OR REPLACE FUNCTION public.attendance_correction_start(_unit uuid, _start date, _end date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE cid uuid; n integer; v integer; why text;
BEGIN
  IF NOT public._attendance_correction_can(_unit, 'edit') THEN RAISE EXCEPTION 'You do not have access to correct attendance at this site' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance_correction' || _unit::text || _start || _end, 0));
  SELECT id INTO cid FROM public.attendance_corrections WHERE unit_id = _unit AND period_start = _start AND period_end = _end AND status IN ('draft', 'submitted');
  IF cid IS NOT NULL THEN RETURN cid; END IF;
  why := public._attendance_correction_block(_unit, _start, _end);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  SELECT current_version INTO v FROM public.attendance_sheets WHERE unit_id = _unit AND period_start = _start AND period_end = _end;
  SELECT coalesce(max(correction_no), 0) + 1 INTO n FROM public.attendance_corrections WHERE unit_id = _unit AND period_start = _start AND period_end = _end;
  INSERT INTO public.attendance_corrections (unit_id, period_start, period_end, correction_no, base_version, base_print, created_by)
  VALUES (_unit, _start, _end, n, v, public._attendance_correction_print(_unit, _start, _end), public.current_user_candidate_id()) RETURNING id INTO cid;
  PERFORM public._attendance_correction_event(cid, 'started', '', jsonb_build_object('from_version', v));
  RETURN cid;
END $$;

-- Save the reason, the files and the changed days. The days are always compared with the muster as it is now.
CREATE OR REPLACE FUNCTION public.attendance_correction_save(_id uuid, _reason text, _files jsonb, _changes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections; clean jsonb; bad text; p text; f jsonb; why text;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = _id FOR UPDATE;
  IF c.id IS NULL OR NOT public._attendance_correction_can(c.unit_id, 'edit') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'draft' THEN RAISE EXCEPTION 'This correction is already sent, so it cannot be changed'; END IF;
  why := public._attendance_correction_block(c.unit_id, c.period_start, c.period_end);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  IF jsonb_typeof(coalesce(_files, '[]')) <> 'array' OR jsonb_typeof(coalesce(_changes, '[]')) <> 'array' THEN RAISE EXCEPTION 'The correction could not be read'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('path', x ->> 'path', 'name', left(coalesce(x ->> 'name', ''), 200))), '[]'::jsonb) INTO f
    FROM jsonb_array_elements(coalesce(_files, '[]')) x WHERE x ->> 'path' LIKE 'corrections/' || _id || '/%';
  SELECT string_agg(DISTINCT CASE
      WHEN x.date IS NULL OR x.date < c.period_start OR x.date > c.period_end THEN 'a day is outside this period'
      WHEN x.date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'a day is in the future'
      WHEN x.code IS NULL OR (x.code <> '' AND NOT EXISTS (SELECT 1 FROM public.attendance_codes a WHERE a.code = x.code)) THEN 'unknown code ' || coalesce(x.code, '')
      WHEN x.ed IS NULL OR x.ed < 0 OR x.ed > 3 THEN 'Extra Duty must be 0 to 3'
      WHEN x.shift_hours IS NULL OR x.is_reliever IS NULL OR NOT EXISTS (SELECT 1 FROM public.candidates k WHERE k.id = x.candidate_id) THEN 'employee not found' END, '; ')
    INTO bad FROM jsonb_to_recordset(coalesce(_changes, '[]')) AS x(candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, date date, code text, ed numeric);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'The changed days have a mistake: %', bad; END IF;
  WITH x AS (
    SELECT DISTINCT ON (candidate_id, designation_id, shift_hours, is_reliever, date) *
      FROM jsonb_to_recordset(coalesce(_changes, '[]')) AS x(candidate_id uuid, designation_id uuid, shift_hours int, is_reliever boolean, date date, code text, ed numeric)
  ), m AS (
    SELECT x.*, coalesce(e.code, '') bc, coalesce(e.ot_hours, 0) bo FROM x LEFT JOIN public.attendance_entries e ON e.unit_id = c.unit_id AND e.candidate_id = x.candidate_id
      AND e.designation_id IS NOT DISTINCT FROM x.designation_id AND e.shift_hours = x.shift_hours AND e.is_reliever = x.is_reliever AND e.entry_date = x.date)
  SELECT coalesce(jsonb_agg(jsonb_build_object('candidate_id', candidate_id, 'designation_id', designation_id, 'shift_hours', shift_hours, 'is_reliever', is_reliever, 'date', date,
      'before_code', bc, 'before_ed', bo, 'code', code, 'ed', ed) ORDER BY candidate_id, date, designation_id, shift_hours, is_reliever), '[]'::jsonb)
    INTO clean FROM m WHERE bc <> code OR bo <> ed;
  p := public._attendance_correction_print(c.unit_id, c.period_start, c.period_end);
  UPDATE public.attendance_corrections SET reason = left(btrim(coalesce(_reason, '')), 1000), files = f, changes = clean, base_print = p,
      base_version = (SELECT current_version FROM public.attendance_sheets s WHERE s.unit_id = c.unit_id AND s.period_start = c.period_start AND s.period_end = c.period_end),
      duties = CASE WHEN clean = c.changes AND p = c.base_print THEN duties END, bill = CASE WHEN clean = c.changes AND p = c.base_print THEN bill END, pay = CASE WHEN clean = c.changes AND p = c.base_print THEN pay END,
      client_choice = CASE WHEN clean = c.changes AND p = c.base_print THEN client_choice END, guard_choices = CASE WHEN clean = c.changes AND p = c.base_print THEN guard_choices ELSE '{}' END
   WHERE id = _id;
  IF clean <> c.changes OR f <> c.files OR btrim(coalesce(_reason, '')) <> c.reason THEN
    PERFORM public._attendance_correction_event(_id, 'saved', left(btrim(coalesce(_reason, '')), 1000), jsonb_build_object('files', f, 'changes', clean));
  END IF;
  RETURN clean;
END $$;

-- The muster exactly as it will be after approval (every database attendance rule included). Nothing is saved.
CREATE OR REPLACE FUNCTION public.attendance_correction_preview(_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections; ids uuid[]; b jsonb; a jsonb; sb jsonb; sa jsonb; links jsonb; p text;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = _id;
  IF c.id IS NULL OR NOT public._attendance_correction_can(c.unit_id, 'view') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF c.status NOT IN ('draft', 'submitted') THEN RAISE EXCEPTION 'This correction is already decided'; END IF;
  p := public._attendance_correction_print(c.unit_id, c.period_start, c.period_end);
  IF p <> c.base_print THEN RAISE EXCEPTION 'The attendance changed after these days were entered. Open the changed days again and save them.'; END IF;
  SELECT coalesce(array_agg(DISTINCT (x ->> 'candidate_id')::uuid), '{}') INTO ids FROM jsonb_array_elements(c.changes) x;
  b := public._attendance_correction_rows(c.unit_id, c.period_start, c.period_end);
  sb := public._attendance_correction_side(ids, c.unit_id, c.period_start, c.period_end);
  BEGIN
    PERFORM public._attendance_correction_write(_id);
    a := public._attendance_correction_rows(c.unit_id, c.period_start, c.period_end);
    sa := public._attendance_correction_side(ids, c.unit_id, c.period_start, c.period_end);
    SELECT coalesce(jsonb_agg(jsonb_build_object('candidate_id', l.candidate_id, 'unit_id', l.unit_id, 'shift_hours', l.shift_hours)), '[]'::jsonb) INTO links
      FROM public.candidate_units l WHERE l.unit_id = c.unit_id AND l.candidate_id = ANY (ids);
    RAISE EXCEPTION USING ERRCODE = 'AC001', MESSAGE = 'preview only';
  EXCEPTION WHEN SQLSTATE 'AC001' THEN NULL;
  END;
  RETURN jsonb_build_object('print', p, 'before', b, 'after', a, 'changed', public._attendance_correction_diff(b, a), 'side', public._attendance_correction_diff(sb, sa), 'links', links,
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'unit_id', k.unit_id, 'is_enabled', k.is_enabled, 'status', k.status, 'employee_code', k.employee_code,
      'full_name', k.full_name, 'designation_id', k.designation_id, 'gender', k.gender, 'is_disabled', k.is_disabled, 'preferred_joining_date', k.preferred_joining_date, 'offboarded_at', k.offboarded_at)), '[]'::jsonb)
      FROM public.candidates k WHERE k.id = ANY (ids)));
END $$;

-- The money worked out by the invoice and payroll engines, and what a person chose to do with it.
CREATE OR REPLACE FUNCTION public.attendance_correction_money(_id uuid, _print text, _bill jsonb, _pay jsonb, _client_choice text, _guard_choices jsonb, _duties jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections; dec boolean := public._attendance_correction_decides(); bad boolean;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = _id FOR UPDATE;
  IF c.id IS NULL OR NOT public._attendance_correction_can(c.unit_id, 'view') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF c.status NOT IN ('draft', 'submitted') THEN RAISE EXCEPTION 'This correction is already decided'; END IF;
  IF c.status = 'submitted' AND NOT dec THEN RAISE EXCEPTION 'This correction is already sent; only the approver can change it now' USING ERRCODE = '42501'; END IF;
  IF c.status = 'draft' AND NOT public._attendance_correction_can(c.unit_id, 'edit') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF _print IS DISTINCT FROM c.base_print OR c.base_print <> public._attendance_correction_print(c.unit_id, c.period_start, c.period_end) THEN
    RAISE EXCEPTION 'The attendance changed after these days were entered. Open the changed days again and save them.';
  END IF;
  IF _bill IS NOT NULL OR _client_choice IS NOT NULL THEN
    IF NOT (dec OR coalesce(public.current_user_module_access('invoice', 'view'), false)) THEN RAISE EXCEPTION 'You do not have access to invoice amounts' USING ERRCODE = '42501'; END IF;
    IF _bill IS NOT NULL AND abs((_bill ->> 'after')::numeric - (_bill ->> 'before')::numeric - (_bill ->> 'diff')::numeric) IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'The invoice difference does not add up'; END IF;
  END IF;
  IF _pay IS NOT NULL OR _guard_choices IS NOT NULL THEN
    IF NOT (dec OR coalesce(public.current_user_module_access('payroll', 'view'), false)) THEN RAISE EXCEPTION 'You do not have access to pay amounts' USING ERRCODE = '42501'; END IF;
    SELECT EXISTS (SELECT 1 FROM jsonb_each_text(coalesce(_guard_choices, '{}')) g WHERE g.value NOT IN ('recover', 'leave')) INTO bad;
    IF bad THEN RAISE EXCEPTION 'Unknown choice for a guard'; END IF;
  END IF;
  UPDATE public.attendance_corrections SET duties = coalesce(_duties, duties), bill = coalesce(_bill, bill), pay = coalesce(_pay, pay), client_choice = coalesce(_client_choice, client_choice),
    guard_choices = coalesce(_guard_choices, guard_choices) WHERE id = _id;
  PERFORM public._attendance_correction_event(_id, 'money', '', jsonb_strip_nulls(jsonb_build_object('duties', _duties, 'bill', _bill, 'pay', _pay, 'client_choice', _client_choice, 'guard_choices', _guard_choices)));
END $$;

-- What still has to be decided before the approval can go through (null = nothing).
CREATE OR REPLACE FUNCTION public._attendance_correction_missing(_c public.attendance_corrections)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.period_invoice_lock(_c.unit_id, _c.period_start, _c.period_end) IS NOT NULL THEN
    IF _c.bill IS NULL THEN RETURN 'The invoice difference is not worked out yet. Open the correction: it is worked out there.'; END IF;
    IF (_c.bill ->> 'diff')::numeric <> 0 AND _c.client_choice IS NULL THEN RETURN 'Choose what to do with the invoice difference first.'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.unit_id = _c.unit_id AND r.period_start = _c.period_start AND r.period_end = _c.period_end AND r.payroll_status = 'processed') THEN
    IF _c.pay IS NULL THEN RETURN 'The pay difference is not worked out yet. Open the correction: it is worked out there.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_c.pay -> 'lines') l WHERE (l ->> 'net')::numeric < 0 AND NOT (_c.guard_choices ? (l ->> 'candidate_id'))) THEN
      RETURN 'Some guards were paid too much. Choose for each: take it back, or leave it.';
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public._attendance_correction_apply(_req public.approval_requests)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections; sheet public.attendance_sheets; ids uuid[]; b jsonb; a jsonb; sb jsonb; sa jsonb; why text; inv jsonb; paid boolean;
  f record; k uuid; res uuid; diff numeric := 0; n integer; arr uuid; np record; choice text; v integer;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = (_req.payload ->> 'correction_id')::uuid FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'submitted' THEN RAISE EXCEPTION 'This correction is not waiting for approval'; END IF;
  SELECT * INTO sheet FROM public.attendance_sheets WHERE unit_id = c.unit_id AND period_start = c.period_start AND period_end = c.period_end FOR UPDATE;
  why := public._attendance_correction_block(c.unit_id, c.period_start, c.period_end);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  PERFORM 1 FROM public.payroll_runs r WHERE r.unit_id = c.unit_id AND r.period_start = c.period_start AND r.period_end = c.period_end FOR UPDATE;
  IF c.base_print <> public._attendance_correction_print(c.unit_id, c.period_start, c.period_end) THEN
    RAISE EXCEPTION 'The attendance changed after this correction was sent. Send it back, so the changed days are checked again.';
  END IF;
  why := public._attendance_correction_missing(c);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  SELECT coalesce(array_agg(DISTINCT (x ->> 'candidate_id')::uuid), '{}') INTO ids FROM jsonb_array_elements(c.changes) x;
  SELECT jsonb_agg(DISTINCT jsonb_build_object('id', fi.id, 'invoice_no', fi.invoice_no, 'part', coalesce(fi.part_key, 'main'), 'taxable', fi.taxable_value)) INTO inv
    FROM public.final_invoice_units fu JOIN public.final_invoices fi ON fi.id = fu.final_invoice_id
   WHERE fu.unit_id = c.unit_id AND fu.period_start <= c.period_end AND fu.period_end >= c.period_start;
  paid := EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.unit_id = c.unit_id AND r.period_start = c.period_start AND r.period_end = c.period_end AND r.payroll_status = 'processed');
  -- Nothing billed yet: the corrected days simply show on this invoice when it is made.
  IF inv IS NOT NULL THEN diff := (c.bill ->> 'diff')::numeric; END IF;
  choice := CASE WHEN inv IS NOT NULL AND diff <> 0 THEN c.client_choice END;
  v := coalesce(sheet.current_version, 1);
  b := public._attendance_correction_rows(c.unit_id, c.period_start, c.period_end);
  sb := public._attendance_correction_side(ids, c.unit_id, c.period_start, c.period_end);

  -- 1. The muster as it was, kept as its version (same shape as an amendment keeps it).
  INSERT INTO public.attendance_sheet_versions (unit_id, period_start, period_end, version, status, reason, snapshot, created_by, approved_by, approved_at)
  VALUES (c.unit_id, c.period_start, c.period_end, v, 'locked', 'Client correction ' || c.correction_no || ': ' || c.reason,
    (SELECT coalesce(jsonb_agg(x - 'id' - 'unit_id' - 'ed_from_cap' - 'rule_applied' - 'rule_orig_code' - 'rule_orig_ot'), '[]'::jsonb) FROM jsonb_array_elements(b) x), auth.uid(), auth.uid(), now())
  ON CONFLICT (unit_id, period_start, period_end, version) DO UPDATE SET snapshot = excluded.snapshot, reason = excluded.reason, approved_at = now();

  -- 2. Same invoice again: every invoice of this site and period is reopened and keeps its number.
  IF choice = 'regenerate' THEN
    FOR f IN SELECT DISTINCT fu.final_invoice_id AS id FROM public.final_invoice_units fu
              WHERE fu.unit_id = c.unit_id AND fu.period_start <= c.period_end AND fu.period_end >= c.period_start LOOP
      PERFORM public._reopen_final_invoice(f.id, 'Client correction ' || c.correction_no || ': ' || c.reason);
    END LOOP;
  END IF;

  -- 3. The days.
  PERFORM public._attendance_correction_write(c.id);
  PERFORM set_config('app.period_reopen', 'on', true);
  IF NOT paid THEN
    UPDATE public.payroll_runs SET status = 'draft', submitted_at = NULL, submitted_by = NULL, approved_at = NULL, approved_by = NULL, rejection_reason = NULL, updated_at = now()
     WHERE unit_id = c.unit_id AND period_start = c.period_start AND period_end = c.period_end AND status <> 'draft';
  END IF;
  -- Paid payroll: the amendment posts only the difference to the next payroll.
  UPDATE public.attendance_sheets SET current_version = v + 1, amendment_status = CASE WHEN paid THEN 'approved' ELSE 'none' END, updated_at = now() WHERE id = sheet.id;
  a := public._attendance_correction_rows(c.unit_id, c.period_start, c.period_end);
  sa := public._attendance_correction_side(ids, c.unit_id, c.period_start, c.period_end);

  -- 4. Not on this invoice: a minus line keeps the closed period at the amount already billed …
  IF choice IN ('next_invoice', 'not_billed') THEN
    SELECT x.id INTO k FROM public.client_contracts x WHERE x.unit_id = c.unit_id AND coalesce(x.record_type, 'client') = 'client' AND x.status IN ('active', 'expired')
       AND x.start_date <= c.period_end AND coalesce(x.end_date, date '2999-12-31') >= c.period_start ORDER BY x.start_date DESC, (x.status = 'active') DESC LIMIT 1;
    k := coalesce(k, public.current_contract_of_unit(c.unit_id));
    SELECT coalesce(max(sort_order), 0) + 1 INTO n FROM public.invoice_extra_charges WHERE unit_id = c.unit_id;
    INSERT INTO public.invoice_extra_charges (unit_id, contract_id, period_start, period_end, description, hsn_sac, quantity, rate, per_label, enabled, sort_order, calc_mode, correction_id)
    VALUES (c.unit_id, k, c.period_start, c.period_end, 'Client correction ' || c.correction_no || CASE choice WHEN 'next_invoice' THEN ' — difference goes on a later invoice' ELSE ' — difference not billed' END,
      '998525', 1, -diff, 'Lump sum', true, n, 'amount', c.id);
    -- … and the difference itself goes on the next one, once.
    IF choice = 'next_invoice' THEN
      SELECT r.id INTO res FROM public.contract_resources r WHERE r.contract_id = k
       ORDER BY (r.designation_id = ANY (SELECT (x ->> 'designation_id')::uuid FROM jsonb_array_elements(c.changes) x)) DESC NULLS LAST, r.sort_order LIMIT 1;
      IF res IS NULL THEN RAISE EXCEPTION 'This site has no contract role to bill the difference on'; END IF;
      INSERT INTO public.contract_rate_arrears (request_id, contract_id, resource_id, unit_id, period_start, period_end, old_amount, new_amount, amount, reason, correction_id)
      VALUES (_req.id, k, res, c.unit_id, c.period_start, c.period_end, (c.bill ->> 'before')::numeric, (c.bill ->> 'after')::numeric, diff, 'Client correction ' || c.correction_no || ': ' || c.reason, c.id)
      RETURNING id INTO arr;
      SELECT * INTO np FROM public.arrears_next_invoice_period(c.unit_id, c.period_end);
      PERFORM public.arrears_add_to_invoice(arr, np.period_start, np.period_end);
    END IF;
  END IF;

  -- 5. The client's new sheet stays beside the old one.
  INSERT INTO public.attendance_card_copies (unit_id, period_start, period_end, storage_path, file_name, sources)
  SELECT c.unit_id, c.period_start, c.period_end, x ->> 'path', x ->> 'name', jsonb_build_array(jsonb_build_object('file', x ->> 'name', 'label', 'Client correction ' || c.correction_no))
    FROM jsonb_array_elements(c.files) x ON CONFLICT DO NOTHING;

  UPDATE public.attendance_corrections SET status = 'approved', new_version = v + 1, applied_changes = public._attendance_correction_diff(b, a),
    side_changes = public._attendance_correction_diff(sb, sa), invoices = inv, payroll_paid = paid, client_choice = choice,
    decided_by = public.current_user_candidate_id(), decided_at = now() WHERE id = c.id;
  PERFORM public._attendance_correction_event(c.id, 'approved', _req.decision_note, jsonb_build_object('version', v + 1, 'client_choice', choice, 'invoices', inv, 'payroll_paid', paid));
  PERFORM set_config('app.period_reopen', 'off', true);
  PERFORM set_config('app.attendance_correction', '', true);
END $$;

CREATE OR REPLACE FUNCTION public._attendance_correction_back(_req public.approval_requests, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE cid uuid;
BEGIN
  UPDATE public.attendance_corrections SET status = 'draft', request_id = NULL, submitted_at = NULL
   WHERE id = (_req.payload ->> 'correction_id')::uuid AND status = 'submitted' RETURNING id INTO cid;
  IF cid IS NOT NULL THEN PERFORM public._attendance_correction_event(cid, CASE WHEN _req.status = 'cancelled' THEN 'taken_back' ELSE 'sent_back' END, _note); END IF;
END $$;

-- Send to leadership; an approver's own correction is applied at once (as reopening is). Returns 'requested' or 'done'.
CREATE OR REPLACE FUNCTION public.attendance_correction_submit(_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections; u public.units; r public.approval_requests; pl jsonb; title text; why text; me uuid := public.current_user_candidate_id(); first_ integer; rid uuid;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = _id FOR UPDATE;
  IF c.id IS NULL OR NOT public._attendance_correction_can(c.unit_id, 'edit') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'draft' THEN RAISE EXCEPTION 'This correction is already sent'; END IF;
  IF length(c.reason) < 5 THEN RAISE EXCEPTION 'Write what the client corrected first'; END IF;
  IF jsonb_array_length(c.files) = 0 THEN RAISE EXCEPTION 'Attach the sheet the client sent first'; END IF;
  IF jsonb_array_length(c.changes) = 0 THEN RAISE EXCEPTION 'No day is changed yet'; END IF;
  why := public._attendance_correction_block(c.unit_id, c.period_start, c.period_end);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  IF c.base_print <> public._attendance_correction_print(c.unit_id, c.period_start, c.period_end) THEN
    RAISE EXCEPTION 'The attendance changed after these days were entered. Open the changed days again and save them.';
  END IF;
  SELECT * INTO u FROM public.units WHERE id = c.unit_id;
  title := 'Client correction · ' || coalesce(u.code || ' ' || u.name, 'site');
  pl := jsonb_build_object('correction_id', c.id, 'unit_id', c.unit_id, 'unit_code', u.code, 'unit_name', u.name, 'period_start', c.period_start, 'period_end', c.period_end,
    'correction_no', c.correction_no, 'days', jsonb_array_length(c.changes), 'guards', (SELECT count(DISTINCT x ->> 'candidate_id') FROM jsonb_array_elements(c.changes) x));
  UPDATE public.attendance_corrections SET status = 'submitted', submitted_at = now(),
    old_files = (SELECT coalesce(jsonb_agg(jsonb_build_object('path', k.storage_path, 'name', k.file_name) ORDER BY k.created_at), '[]'::jsonb) FROM public.attendance_card_copies k
      WHERE k.unit_id = c.unit_id AND k.period_start = c.period_start AND k.period_end = c.period_end) WHERE id = _id;
  PERFORM public._attendance_correction_event(_id, 'sent', c.reason);
  first_ := public.approval_first_step('attendance_correction');
  IF public._attendance_correction_decides() AND first_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s JOIN public.workflow_definitions d ON d.id = s.workflow_id
       WHERE d.key = 'attendance_correction' AND s.is_active AND s.step_order > first_) THEN
    INSERT INTO public.approval_requests (workflow_key, entity_type, entity_id, title, payload, reason, requested_by, status, current_step, decided_by, decision_note, decided_at)
    VALUES ('attendance_correction', 'period', c.id, title, pl, c.reason, me, 'approved', first_, me, 'Done directly by an approver', now()) RETURNING * INTO r;
    INSERT INTO public.approval_request_events (request_id, actor_id, step_order, action, note) VALUES (r.id, me, first_, 'approved', c.reason);
    UPDATE public.attendance_corrections SET request_id = r.id WHERE id = _id;
    PERFORM public._attendance_correction_apply(r);
    RETURN 'done';
  END IF;
  rid := public.approval_create('attendance_correction', 'period', c.id, title, pl, c.reason);
  UPDATE public.attendance_corrections SET request_id = rid WHERE id = _id;
  RETURN 'requested';
END $$;

CREATE OR REPLACE FUNCTION public.attendance_correction_withdraw(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.attendance_corrections;
BEGIN
  SELECT * INTO c FROM public.attendance_corrections WHERE id = _id FOR UPDATE;
  IF c.id IS NULL OR NOT public._attendance_correction_can(c.unit_id, 'edit') THEN RAISE EXCEPTION 'You do not have access to this correction' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'draft' THEN RAISE EXCEPTION 'Only a correction that is not sent can be dropped'; END IF;
  PERFORM public._attendance_correction_event(_id, 'withdrawn', '');
  UPDATE public.attendance_corrections SET status = 'withdrawn' WHERE id = _id;
END $$;

-- ── Hooks into what exists ────────────────────────────────────────────────────────────────────────────────────
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.approval_apply(public.approval_requests)'::regprocedure);
  IF position('attendance_correction' IN d) = 0 THEN
    n := replace(d, $a$  ELSIF _req.workflow_key = 'period_reopen' THEN$a$, $a$  ELSIF _req.workflow_key = 'attendance_correction' THEN
    PERFORM public._attendance_correction_apply(_req);
  ELSIF _req.workflow_key = 'period_reopen' THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_apply not patched'; END IF; EXECUTE n;
  END IF;
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'approval_on_reject';
  IF position('attendance_correction' IN d) = 0 THEN
    n := replace(d, $a$  ELSIF _req.workflow_key = 'sales_deal_approval' THEN$a$, $a$  ELSIF _req.workflow_key = 'attendance_correction' THEN
    PERFORM public._attendance_correction_back(_req, _note);
  ELSIF _req.workflow_key = 'sales_deal_approval' THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_on_reject not patched'; END IF; EXECUTE n;
  END IF;
  -- As for reopening: the approver of the step or the Super Admin decides, not the admin role.
  d := pg_get_functiondef('public.approval_decide(uuid,text,text)'::regprocedure);
  IF position('attendance_correction' IN d) = 0 THEN
    n := replace(d, $a$IF r.workflow_key = 'period_reopen' THEN$a$, $a$IF r.workflow_key IN ('period_reopen', 'attendance_correction') THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'approval_decide not patched'; END IF; EXECUTE n;
  END IF;
  IF to_regprocedure('public.approval_can_decide(uuid)') IS NOT NULL THEN
    d := pg_get_functiondef('public.approval_can_decide(uuid)'::regprocedure);
    IF position('attendance_correction' IN d) = 0 THEN
      n := replace(d, $a$r.workflow_key <> 'period_reopen'$a$, $a$r.workflow_key NOT IN ('period_reopen', 'attendance_correction')$a$);
      IF n = d THEN RAISE EXCEPTION 'approval_can_decide not patched'; END IF; EXECUTE n;
    END IF;
  END IF;
  -- The invoice lock stays; only an approved correction, while it is being written, passes for its own site and days.
  d := pg_get_functiondef('public.guard_attendance_sheet_invoice_lock()'::regprocedure);
  IF position('_attendance_correction_applying' IN d) = 0 THEN
    n := replace(d, 'if auth.uid() is null then return new; end if;', 'if auth.uid() is null or public._attendance_correction_applying(old.unit_id, old.period_start) then return new; end if;');
    IF n = d THEN RAISE EXCEPTION 'guard_attendance_sheet_invoice_lock not patched'; END IF; EXECUTE n;
  END IF;
  d := pg_get_functiondef('public.guard_payroll_run_invoice_lock()'::regprocedure);
  IF position('_attendance_correction_applying' IN d) = 0 THEN
    n := replace(d, 'if auth.uid() is null then return new; end if;', 'if auth.uid() is null or public._attendance_correction_applying(old.unit_id, old.period_start) then return new; end if;');
    IF n = d THEN RAISE EXCEPTION 'guard_payroll_run_invoice_lock not patched'; END IF; EXECUTE n;
  END IF;
  d := pg_get_functiondef('public.attendance_entries_invoice_lock()'::regprocedure);
  IF position('_attendance_correction_applying' IN d) = 0 THEN
    n := replace(d, 'IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN', $a$IF auth.uid() IS NULL OR pg_trigger_depth() > 1
     OR (coalesce(current_setting('app.attendance_correction', true), '') <> ''
         AND public._attendance_correction_applying(CASE WHEN TG_OP = 'DELETE' THEN OLD.unit_id ELSE NEW.unit_id END, CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_date ELSE NEW.entry_date END)) THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'attendance_entries_invoice_lock not patched'; END IF; EXECUTE n;
  END IF;
  -- The approver may not have Invoice edit; the line text says what it is.
  d := pg_get_functiondef('public.arrears_add_to_invoice(uuid,date,date)'::regprocedure);
  IF position('correction_id' IN d) = 0 THEN
    n := replace(d, $a$IF NOT public.current_user_module_access('invoice', 'edit') THEN$a$, $a$IF NOT public.current_user_module_access('invoice', 'edit')
     AND NOT EXISTS (SELECT 1 FROM contract_rate_arrears x WHERE x.id = _id AND public._attendance_correction_applying(x.unit_id, x.period_start)) THEN$a$);
    IF n = d THEN RAISE EXCEPTION 'arrears_add_to_invoice not patched'; END IF;
    d := n;
    n := replace(d, $a$' — rate revision'$a$, $a$CASE WHEN a.correction_id IS NULL THEN ' — rate revision' ELSE ' — attendance correction' END$a$);
    IF n = d THEN RAISE EXCEPTION 'arrears_add_to_invoice text not patched'; END IF; EXECUTE n;
  END IF;
END $do$;

REVOKE ALL ON FUNCTION public.attendance_correction_keep_log(), public.attendance_version_keep(), public.invoice_correction_line_keep(), public.attendance_card_keep_for_correction(),
  public._attendance_correction_applying(uuid, date), public._attendance_correction_decides(), public._attendance_correction_can(uuid, text),
  public._attendance_correction_rows(uuid, date, date), public._attendance_correction_side(uuid[], uuid, date, date), public._attendance_correction_print(uuid, date, date),
  public._attendance_correction_diff(jsonb, jsonb), public._attendance_correction_event(uuid, text, text, jsonb), public._attendance_correction_block(uuid, date, date),
  public._attendance_correction_write(uuid), public._attendance_correction_json(public.attendance_corrections), public._attendance_correction_missing(public.attendance_corrections),
  public._attendance_correction_apply(public.approval_requests), public._attendance_correction_back(public.approval_requests, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attendance_correction_file_ok(text, text), public.attendance_correction_state(uuid, date, date), public.attendance_correction_start(uuid, date, date),
  public.attendance_correction_save(uuid, text, jsonb, jsonb), public.attendance_correction_preview(uuid), public.attendance_correction_money(uuid, text, jsonb, jsonb, text, jsonb, jsonb),
  public.attendance_correction_submit(uuid), public.attendance_correction_withdraw(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attendance_correction_file_ok(text, text), public.attendance_correction_state(uuid, date, date), public.attendance_correction_start(uuid, date, date),
  public.attendance_correction_save(uuid, text, jsonb, jsonb), public.attendance_correction_preview(uuid), public.attendance_correction_money(uuid, text, jsonb, jsonb, text, jsonb, jsonb),
  public.attendance_correction_submit(uuid), public.attendance_correction_withdraw(uuid) TO authenticated;
