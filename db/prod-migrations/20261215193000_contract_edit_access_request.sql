-- Sales "Clients" → Edit (owner 15-Dec: ask permission first, then edit). A Sales user asks leadership for edit
-- access to ONE contract (workflow contract_edit_access, editable in Workflow Manager). Once approved, that person
-- may change that contract's roles / structures and draft rate revisions for 7 days. Approving a new rate stays
-- with leadership (approve_contract_rate_revision is unchanged).
INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path, is_active)
VALUES ('contract_edit_access', 'Edit access to a client contract',
  'A Sales team member asks to change an existing client contract (roles, billing and salary structures, rate revisions). On approval that person can edit that one contract for 7 days; new rates still need leadership approval.',
  'client_contract', '/admin/approvals', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
SELECT d.id, 1, 'leadership', 'Leadership approval', 'Check why the contract needs to change.', 'leadership', ARRAY['leadership'], 'Allow editing'
FROM public.workflow_definitions d
WHERE d.key = 'contract_edit_access' AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

-- Approved within the last 7 days, for me, for this contract.
CREATE OR REPLACE FUNCTION public.current_user_has_contract_edit_grant(_contract uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _contract IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.approval_requests a
    WHERE a.workflow_key = 'contract_edit_access' AND a.entity_id = _contract AND a.status = 'approved'
      AND a.requested_by = public.current_user_candidate_id() AND a.decided_at > now() - interval '7 days');
$$;
REVOKE ALL ON FUNCTION public.current_user_has_contract_edit_grant(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_has_contract_edit_grant(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_request_contract_edit(_contract uuid, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.client_contracts; un public.units; rid uuid;
BEGIN
  IF NOT public.current_user_sales_sees_clients() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 5 THEN RAISE EXCEPTION 'Write why the contract needs to change'; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = _contract;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Contract not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.workflow_key = 'contract_edit_access' AND a.entity_id = _contract
             AND a.status = 'pending' AND a.requested_by = public.current_user_candidate_id()) THEN
    RAISE EXCEPTION 'Already waiting for leadership';
  END IF;
  SELECT * INTO un FROM public.units WHERE id = c.unit_id;
  rid := public.approval_create('contract_edit_access', 'client_contract', _contract,
    'Edit contract · ' || coalesce(un.name, 'client') || ' · ' || coalesce(c.contract_code, ''),
    jsonb_build_object('contract_code', c.contract_code, 'unit_code', un.code, 'unit_name', un.name,
                       'start_date', c.start_date, 'end_date', c.end_date, 'status', c.status),
    trim(_reason));
  RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.crm_request_contract_edit(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_request_contract_edit(uuid, text) TO authenticated;

-- What the Clients page shows for Edit: direct edit (Contracts access), access granted (until), waiting, or ask.
CREATE OR REPLACE FUNCTION public.crm_contract_edit_status(_contract uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'direct', public.is_admin_user() OR public.current_user_has_permission('contracts', 'resources', 'edit'),
    'granted_until', (SELECT max(a.decided_at) + interval '7 days' FROM public.approval_requests a
       WHERE a.workflow_key = 'contract_edit_access' AND a.entity_id = _contract AND a.status = 'approved'
         AND a.requested_by = public.current_user_candidate_id() AND a.decided_at > now() - interval '7 days'),
    'pending', EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.workflow_key = 'contract_edit_access'
       AND a.entity_id = _contract AND a.status = 'pending' AND a.requested_by = public.current_user_candidate_id()),
    'last_rejected', (SELECT a.decision_note FROM public.approval_requests a WHERE a.workflow_key = 'contract_edit_access'
       AND a.entity_id = _contract AND a.status = 'rejected' AND a.requested_by = public.current_user_candidate_id()
       ORDER BY a.decided_at DESC NULLS LAST LIMIT 1));
$$;
REVOKE ALL ON FUNCTION public.crm_contract_edit_status(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_contract_edit_status(uuid) TO authenticated;

-- Contract mutation guard: an approved edit grant for THIS contract allows its changes.
CREATE OR REPLACE FUNCTION public.prevent_hr_contract_mutation()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user()
     OR COALESCE(public.current_user_role_key(), '') IN ('super_admin','admin') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  -- Sales deal engine (crm_build_contract_draft / approval of sales_deal_approval) checks its own access.
  IF coalesce(current_setting('app.crm_deal', true), '') = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  -- Leadership-approved edit access to this one contract (contract_edit_access, 7 days). Never deletes a contract.
  IF TG_TABLE_NAME = 'client_contracts' THEN
    IF TG_OP = 'UPDATE' AND public.current_user_has_contract_edit_grant(NEW.id) AND NEW.id = OLD.id THEN RETURN NEW; END IF;
  ELSIF public.current_user_has_contract_edit_grant(COALESCE(NEW.contract_id, OLD.contract_id))
        AND (TG_OP <> 'UPDATE' OR NEW.contract_id = OLD.contract_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'client_contracts' THEN
    IF TG_OP = 'INSERT' AND (public.current_user_has_permission('contracts','create','edit')
        OR public.current_user_has_permission('contracts','client_contracts','edit')) THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND public.current_user_has_permission('contracts','client_contracts','edit') THEN RETURN NEW; END IF;
    IF TG_OP = 'DELETE' AND public.current_user_has_permission('contracts','client_contracts','delete') THEN RETURN OLD; END IF;
  ELSE
    -- Saving a contract re-writes untouched resource lines; allow no-op updates.
    IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
    IF public.current_user_has_permission('contracts','resources','edit') THEN RETURN COALESCE(NEW, OLD); END IF;
    IF TG_OP = 'UPDATE' AND public.current_user_has_permission('contracts','edit_existing_rates','edit') THEN RETURN NEW; END IF;
    -- Copying a contract also copies its resources.
    IF TG_OP = 'INSERT' AND public.current_user_has_permission('contracts','create','edit') THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'You do not have permission to change this contract' USING ERRCODE = '42501';
END;
$function$;

-- Rate-revision drafts (status new_rate) for a contract the user holds an edit grant for.
DROP POLICY IF EXISTS "crr insert drafts (edit access)" ON public.contract_rate_revisions;
CREATE POLICY "crr insert drafts (edit access)" ON public.contract_rate_revisions FOR INSERT TO authenticated
  WITH CHECK (status = 'new_rate' AND (SELECT public.current_user_has_contract_edit_grant(contract_id)));
DROP POLICY IF EXISTS "crr update drafts (edit access)" ON public.contract_rate_revisions;
CREATE POLICY "crr update drafts (edit access)" ON public.contract_rate_revisions FOR UPDATE TO authenticated
  USING (status = 'new_rate' AND (SELECT public.current_user_has_contract_edit_grant(contract_id)))
  WITH CHECK (status IN ('new_rate', 'discarded') AND (SELECT public.current_user_has_contract_edit_grant(contract_id)));
