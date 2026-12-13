-- Formula masters (Allowance / Cost Component / Deduction Type managers):
--  1. Writes need Access Control edit/delete on the Control Center page (or admin). Before this,
--     any signed-in user could change a master formula through the API.
--  2. Deduction types are audited like the other two masters.
--  3. apply_master_formula_change: the one way a changed master formula reaches existing
--     contracts. Each chosen contract role gets a dated rate revision (old rate until the day
--     before, new rate from the chosen date) in ONE transaction; months already invoiced or
--     with processed payroll are refused, so issued numbers never move.

CREATE OR REPLACE FUNCTION public.enforce_formula_master_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _act text := CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'edit' END;
BEGIN
  -- Database jobs and migrations (no signed-in user) and admins pass.
  IF auth.uid() IS NULL OR public.is_admin_user() THEN RETURN COALESCE(NEW, OLD); END IF;
  -- Money masters: Access Control must GRANT the action (no row = no access).
  IF public.current_user_action_allowed(TG_ARGV[0], TG_ARGV[1], _act) IS NOT TRUE THEN
    RAISE EXCEPTION 'You do not have % access to %', _act, TG_ARGV[2] USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS rbac_guard ON public.cost_components;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.cost_components
  FOR EACH ROW EXECUTE FUNCTION public.enforce_formula_master_permission('control_center', 'cost_component_manager', 'Cost Component Manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.allowance_types;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.allowance_types
  FOR EACH ROW EXECUTE FUNCTION public.enforce_formula_master_permission('control_center', 'allowance_manager', 'Allowance Manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.deduction_types;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.deduction_types
  FOR EACH ROW EXECUTE FUNCTION public.enforce_formula_master_permission('control_center', 'deduction_type_manager', 'Deduction Type Manager');

DROP TRIGGER IF EXISTS zz_audit ON public.deduction_types;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.deduction_types
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Deduction Type Manager');

-- Why a contract role cannot take a formula change from _from (NULL = it can).
CREATE OR REPLACE FUNCTION public.formula_change_block_reason(_resource_id uuid, _from date)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH r AS (
    SELECT cr.id, c.unit_id, c.start_date, c.end_date
      FROM contract_resources cr JOIN client_contracts c ON c.id = cr.contract_id
     WHERE cr.id = _resource_id
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM r) THEN 'Contract role not found'
    WHEN (SELECT end_date FROM r) IS NOT NULL AND (SELECT end_date FROM r) < _from
      THEN 'Contract ends on ' || to_char((SELECT end_date FROM r), 'DD Mon YYYY') || ', before the change date'
    WHEN EXISTS (
      SELECT 1 FROM final_invoice_units fu
       WHERE fu.unit_id = (SELECT unit_id FROM r) AND fu.period_end >= _from)
      THEN 'Invoice already generated for ' || (
        SELECT to_char(max(fu.period_end), 'Mon YYYY') FROM final_invoice_units fu
         WHERE fu.unit_id = (SELECT unit_id FROM r) AND fu.period_end >= _from)
    WHEN EXISTS (
      SELECT 1 FROM payroll_runs pr
       WHERE pr.unit_id = (SELECT unit_id FROM r) AND pr.payroll_status = 'processed' AND pr.period_end >= _from)
      THEN 'Payroll already processed for ' || (
        SELECT to_char(max(pr.period_end), 'Mon YYYY') FROM payroll_runs pr
         WHERE pr.unit_id = (SELECT unit_id FROM r) AND pr.payroll_status = 'processed' AND pr.period_end >= _from)
    WHEN EXISTS (SELECT 1 FROM contract_rate_revisions v WHERE v.resource_id = _resource_id AND v.status = 'new_rate')
      THEN 'Has a rate change waiting for approval'
    WHEN EXISTS (SELECT 1 FROM contract_rate_revisions v WHERE v.resource_id = _resource_id AND v.status = 'approved' AND v.effective_from >= _from)
      THEN 'Already has a newer rate starting ' || (
        SELECT to_char(max(v.effective_from), 'DD Mon YYYY') FROM contract_rate_revisions v
         WHERE v.resource_id = _resource_id AND v.status = 'approved' AND v.effective_from >= _from)
    ELSE NULL END;
$$;

-- Batch check for the Apply screen: one row per role that cannot take the change.
CREATE OR REPLACE FUNCTION public.formula_change_blocks(_resource_ids uuid[], _from date)
RETURNS TABLE(resource_id uuid, reason text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT id, public.formula_change_block_reason(id, _from)
    FROM unnest(_resource_ids) AS id
   WHERE public.formula_change_block_reason(id, _from) IS NOT NULL;
$$;

-- _items: [{resource_id, components, benefits, deductions, employer_contributions}] already
-- evaluated exactly like the contract editor's Save. All or nothing.
CREATE OR REPLACE FUNCTION public.apply_master_formula_change(_items jsonb, _from date, _label text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE it jsonb; res contract_resources; c client_contracts; why text; rev_id uuid; n integer := 0;
BEGIN
  IF NOT public.current_user_can_edit_contract_rates() THEN
    RAISE EXCEPTION 'Only people allowed to revise contract rates can change existing contracts' USING ERRCODE = '42501';
  END IF;
  IF _from IS NULL THEN RAISE EXCEPTION 'Choose the date the change starts from'; END IF;
  IF jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'No contracts chosen';
  END IF;

  FOR it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    SELECT * INTO res FROM contract_resources WHERE id = (it->>'resource_id')::uuid FOR UPDATE;
    IF res.id IS NULL THEN RAISE EXCEPTION 'Contract role % not found', it->>'resource_id'; END IF;
    SELECT * INTO c FROM client_contracts WHERE id = res.contract_id;
    why := public.formula_change_block_reason(res.id, _from);
    IF why IS NOT NULL THEN
      RAISE EXCEPTION '%: %', COALESCE(c.contract_code, res.contract_id::text), why;
    END IF;
    IF jsonb_typeof(it->'components') <> 'array' OR jsonb_typeof(it->'deductions') <> 'array'
       OR jsonb_typeof(it->'employer_contributions') <> 'array' OR jsonb_typeof(it->'benefits') <> 'array' THEN
      RAISE EXCEPTION '%: incomplete rate lines', COALESCE(c.contract_code, res.contract_id::text);
    END IF;

    INSERT INTO contract_rate_revisions (
      contract_id, resource_id, status, gross, components, benefits, deductions, employer_contributions,
      payroll_day_base_id, billing_day_base_id, shift_hours, created_by
    ) VALUES (
      res.contract_id, res.id, 'new_rate',
      (SELECT COALESCE(sum((x->>'amount')::numeric), 0) FROM jsonb_array_elements(it->'components') x),
      it->'components', it->'benefits', it->'deductions', it->'employer_contributions',
      res.payroll_day_base_id, res.billing_day_base_id, res.shift_hours, auth.uid()
    ) RETURNING id INTO rev_id;

    PERFORM public.approve_contract_rate_revision(rev_id, _from, COALESCE(c.end_date, DATE '2099-12-31'));
    n := n + 1;
  END LOOP;

  INSERT INTO system_logs (user_id, module, action, entity_type, entity_label, details, source, status)
  VALUES (auth.uid(), 'Control Center', 'apply_formula_change', 'contract_rate_revisions',
          COALESCE(_label, 'Formula change'), jsonb_build_object('roles', n, 'from', _from), 'app', 'success');
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.apply_master_formula_change(jsonb, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_master_formula_change(jsonb, date, text) TO authenticated;
REVOKE ALL ON FUNCTION public.formula_change_blocks(uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.formula_change_blocks(uuid[], date) TO authenticated;
REVOKE ALL ON FUNCTION public.formula_change_block_reason(uuid, date) FROM PUBLIC, anon;
