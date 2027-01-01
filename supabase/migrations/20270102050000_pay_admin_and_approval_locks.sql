-- 2-Jan review (round 4): who may change office pay, who may switch off an admin, closed-month rates, waiting approvals.

-- 1. Office pay: nobody changes their own; only people who may add office staff (employees::non_billable) or edit payroll write it.
CREATE OR REPLACE FUNCTION public.employee_wages_write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE who uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.candidate_id ELSE NEW.candidate_id END;
BEGIN
  IF auth.uid() IS NULL OR public.current_user_is_super_admin() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF who = public.current_user_candidate_id() OR (TG_OP = 'UPDATE' AND OLD.candidate_id = public.current_user_candidate_id()) THEN
    RAISE EXCEPTION 'You cannot change your own salary. Ask HR or the Super Admin.' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('employees', 'non_billable', 'edit'), false)
      OR public.current_user_module_access('payroll', 'edit')) THEN
    RAISE EXCEPTION 'You cannot change office salaries. HR or Payroll does this.' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.employee_wages_write_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_own_pay_guard ON public.employee_wages;
CREATE TRIGGER a0_own_pay_guard BEFORE INSERT OR UPDATE OR DELETE ON public.employee_wages FOR EACH ROW EXECUTE FUNCTION public.employee_wages_write_guard();

-- 2. Admin rights end the moment the record is switched off (an open session keeps nothing).
CREATE OR REPLACE FUNCTION public.is_admin_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT c.role_key IN ('admin', 'super_admin') AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
    FROM public.candidates c WHERE c.mobile = public.current_user_mobile()
    ORDER BY (c.status = 'active' AND coalesce(c.is_enabled, true)) DESC, (c.status = 'active') DESC, coalesce(c.is_enabled, true) DESC,
      c.updated_at DESC NULLS LAST, c.created_at DESC NULLS LAST LIMIT 1), false);
$$;
CREATE OR REPLACE FUNCTION public.current_user_is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT c.role_key = 'super_admin' AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
    FROM public.candidates c WHERE c.mobile = public.current_user_mobile()
    ORDER BY (c.status = 'active' AND coalesce(c.is_enabled, true)) DESC, (c.status = 'active') DESC, coalesce(c.is_enabled, true) DESC,
      c.updated_at DESC NULLS LAST, c.created_at DESC NULLS LAST LIMIT 1), false);
$$;

DO $patch$
DECLARE d text; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    -- only an admin switches an admin on or off
    ('guard_candidate_access_fields', $a$  IF auth.uid() IS NULL OR public.is_admin_user()
     OR COALESCE(public.current_user_role_key(), '') IN ('super_admin','admin') THEN
    RETURN NEW;
  END IF;$a$, $b$  IF auth.uid() IS NULL OR public.is_admin_user() THEN
    RETURN NEW;
  END IF;
  IF OLD.role_key IN ('super_admin','admin') AND (NEW.is_enabled IS DISTINCT FROM OLD.is_enabled
     OR NEW.status IS DISTINCT FROM OLD.status OR NEW.no_hire IS DISTINCT FROM OLD.no_hire) THEN
    RAISE EXCEPTION 'Only an admin can switch an Admin on or off' USING ERRCODE = '42501';
  END IF;$b$),
    -- the approver's "yes" covers exactly the rate that was sent
    ('request_closed_month_rate_change', $a$'shift_hours', rev.shift_hours)),$a$, $b$'shift_hours', rev.shift_hours,
        'salary_structure', rev.salary_structure, 'ot_basis', rev.ot_basis, 'ot_multiplier', rev.ot_multiplier, 'ot_formula', rev.ot_formula,
        'ot_hourly_rate', rev.ot_hourly_rate, 'ot_hourly_esic', rev.ot_hourly_esic, 'ot_esi', rev.ot_esi, 'round_off_final', rev.round_off_final,
        'invoice_ed_rate_formula', rev.invoice_ed_rate_formula, 'billing_wo_paid', rev.billing_wo_paid, 'salary_wo_paid', rev.salary_wo_paid)),$b$),
    ('contract_rate_backdate_apply', $a$  info := public.rate_change_closed_info(rev.resource_id, (p ->> 'from')::date, _to);$a$, $b$  IF p -> 'rate' ? 'salary_structure' THEN
    UPDATE contract_rate_revisions t SET salary_structure = x.salary_structure, ot_basis = x.ot_basis, ot_multiplier = x.ot_multiplier,
      ot_formula = x.ot_formula, ot_hourly_rate = x.ot_hourly_rate, ot_hourly_esic = x.ot_hourly_esic, ot_esi = x.ot_esi,
      round_off_final = x.round_off_final, invoice_ed_rate_formula = x.invoice_ed_rate_formula,
      billing_wo_paid = x.billing_wo_paid, salary_wo_paid = x.salary_wo_paid
    FROM jsonb_populate_record(rev, p -> 'rate') x WHERE t.id = rev.id;
  END IF;
  info := public.rate_change_closed_info(rev.resource_id, (p ->> 'from')::date, _to);
  IF (info ->> 'first_open')::date > (p ->> 'first_open')::date THEN
    RAISE EXCEPTION 'Another month was closed after this was sent. Send it back, so the arrears are worked out again.';
  END IF;$b$)
  ) v(fn, a, b) LOOP
    SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE proname = r.fn AND pronamespace = 'public'::regnamespace;
    IF (length(d) - length(replace(d, r.a, ''))) <> length(r.a) THEN RAISE EXCEPTION '% is not as expected', r.fn; END IF;
    EXECUTE replace(d, r.a, r.b);
  END LOOP;
END $patch$;

-- 3. A step that has requests waiting cannot be switched off, moved or removed.
CREATE OR REPLACE FUNCTION public.workflow_step_waiting(_step uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT count(*)::int FROM workflow_steps s JOIN workflow_definitions d ON d.id = s.workflow_id
    JOIN approval_requests r ON r.workflow_key = d.key AND r.current_step = s.step_order AND r.status = 'pending' WHERE s.id = _step;
$$;
REVOKE ALL ON FUNCTION public.workflow_step_waiting(uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.workflow_step_keep_waiting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n int;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.step_order IS NOT DISTINCT FROM OLD.step_order AND (NEW.is_active OR NOT OLD.is_active) THEN RETURN NEW; END IF;
  n := public.workflow_step_waiting(OLD.id);
  IF n > 0 THEN RAISE EXCEPTION '% waiting at "%". Decide them first, then change this step.', CASE WHEN n = 1 THEN '1 request is' ELSE n || ' requests are' END, OLD.name; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.workflow_step_keep_waiting() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_keep_waiting ON public.workflow_steps;
CREATE TRIGGER a0_keep_waiting BEFORE UPDATE OR DELETE ON public.workflow_steps FOR EACH ROW EXECUTE FUNCTION public.workflow_step_keep_waiting();

-- New order in one go: all steps move or none (row security of workflow_steps decides who may).
CREATE OR REPLACE FUNCTION public.workflow_steps_reorder(_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $$
BEGIN
  UPDATE workflow_steps s SET step_order = -x.o FROM unnest(_ids) WITH ORDINALITY x(id, o) WHERE s.id = x.id AND s.step_order <> x.o;
  UPDATE workflow_steps s SET step_order = x.o FROM unnest(_ids) WITH ORDINALITY x(id, o) WHERE s.id = x.id AND s.step_order = -x.o;
  IF EXISTS (SELECT 1 FROM unnest(_ids) WITH ORDINALITY x(id, o) LEFT JOIN workflow_steps s ON s.id = x.id WHERE s.step_order IS DISTINCT FROM x.o) THEN
    RAISE EXCEPTION 'The steps could not be moved' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.workflow_steps_reorder(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workflow_steps_reorder(uuid[]) TO authenticated;
