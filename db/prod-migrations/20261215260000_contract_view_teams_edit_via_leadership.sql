-- Contracts for HR, Finance, Accounts and Sales (owner 15-Dec):
--  * the whole HR, Finance, Accounts and Sales & Marketing departments VIEW contracts (incl. billing), clients and
--    organizations — department rows in Access Control, so new joiners get it too;
--  * nobody in these teams edits a contract directly any more: "Edit" asks leadership (workflow
--    contract_edit_access, 7-day grant on that one contract) — the existing Sales flow, now open to every
--    Contracts viewer;
--  * the old role-only limits (HR executives / accounts saw only their own sites' contracts, clients and
--    organizations, and HR executives could never write contracts) yield to Contracts view / an approved grant.
-- Backup: _bak_contract_teams_access_20261215 (access_overrides rows touched).

CREATE TABLE IF NOT EXISTS public._bak_contract_teams_access_20261215 AS
SELECT o.* FROM public.access_overrides o
WHERE o.module_key IN ('contracts', 'organizations')
  AND ((o.scope_type = 'department' AND o.scope_id IN (SELECT id FROM public.departments WHERE name IN ('HR','Finance','Accounts','Sales & Marketing')))
    OR (o.scope_type = 'designation' AND o.department_id IN (SELECT id FROM public.departments WHERE name IN ('HR','Finance','Accounts','Sales & Marketing')))
    OR (o.scope_type = 'employee' AND o.scope_id IN (SELECT c.id FROM public.candidates c JOIN public.departments d ON d.id = c.department_id
                                                   WHERE d.name IN ('HR','Finance','Accounts','Sales & Marketing'))));
ALTER TABLE public._bak_contract_teams_access_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_contract_teams_access_20261215 FROM anon, authenticated;

-- 1. Department rows: view only.
DELETE FROM public.access_overrides o
 WHERE o.scope_type = 'department' AND o.module_key IN ('contracts','organizations')
   AND o.scope_id IN (SELECT id FROM public.departments WHERE name IN ('HR','Finance','Accounts','Sales & Marketing'));
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'department', d.id, NULL, m.module_key, m.sub_key, true, false, false, false
FROM public.departments d
CROSS JOIN (VALUES ('contracts',''), ('contracts','client_contracts'), ('contracts','export'),
                   ('organizations',''), ('organizations','organization_manager'), ('organizations','unit_manager'),
                   ('organizations','branch_manager'), ('organizations','state_manager')) AS m(module_key, sub_key)
WHERE d.name IN ('HR','Finance','Accounts','Sales & Marketing');

-- 2. Designation / employee rows inside these departments: no direct contract/organization edit; never less than view.
UPDATE public.access_overrides o SET can_edit = false, can_delete = false, can_approve = false, can_view = true
 WHERE o.module_key IN ('contracts','organizations')
   AND ((o.scope_type = 'designation' AND o.department_id IN (SELECT id FROM public.departments WHERE name IN ('HR','Finance','Accounts','Sales & Marketing')))
     OR (o.scope_type = 'employee' AND o.scope_id IN (SELECT c.id FROM public.candidates c JOIN public.departments d ON d.id = c.department_id
                                                    WHERE d.name IN ('HR','Finance','Accounts','Sales & Marketing'))));

-- 3. Role-only site limits yield to Contracts view (read) / an approved edit grant (write).
ALTER POLICY "Authenticated read client_contracts" ON public.client_contracts
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive')
         OR (SELECT public.current_user_module_access('contracts','view'))
         OR unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids()))));
ALTER POLICY "Authenticated update client_contracts" ON public.client_contracts
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(id))
  WITH CHECK ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(id));
ALTER POLICY "accounts scope contracts" ON public.client_contracts
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'accounts')
         OR (SELECT public.current_user_module_access('contracts','view'))
         OR unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids()))));

ALTER POLICY "Authenticated read contract_resources" ON public.contract_resources
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive')
         OR (SELECT public.current_user_module_access('contracts','view'))
         OR contract_id IN (SELECT client_contracts.id FROM public.client_contracts));
ALTER POLICY "Authenticated update contract_resources" ON public.contract_resources
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(contract_id))
  WITH CHECK ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(contract_id));
ALTER POLICY "Authenticated write contract_resources" ON public.contract_resources
  WITH CHECK ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(contract_id));
ALTER POLICY "Authenticated delete contract_resources" ON public.contract_resources
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive') OR public.current_user_has_contract_edit_grant(contract_id));

ALTER POLICY "Authenticated read customers" ON public.customers
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'hr_executive')
         OR (SELECT public.current_user_module_access('organizations','view'))
         OR id IN (SELECT u.customer_id FROM public.units u WHERE u.id IN (SELECT unnest((SELECT public.current_user_unit_ids())))));
ALTER POLICY "accounts scope customers" ON public.customers
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'accounts')
         OR (SELECT public.current_user_module_access('organizations','view'))
         OR id IN (SELECT u.customer_id FROM public.units u WHERE u.id IN (SELECT unnest((SELECT public.current_user_unit_ids())))));

-- Units: HR executives / accounts with Organizations view read every client site (writes unchanged).
CREATE POLICY "Organization viewers read units" ON public.units FOR SELECT TO authenticated
  USING (COALESCE((SELECT public.current_user_role_key()), '') IN ('hr_executive','accounts')
         AND (SELECT public.current_user_module_access('organizations','view')));
ALTER POLICY "accounts scope units" ON public.units
  USING ((COALESCE((SELECT public.current_user_role_key()), '') <> 'accounts')
         OR (SELECT public.current_user_module_access('organizations','view'))
         OR id IN (SELECT unnest((SELECT public.current_user_unit_ids()))));

-- 4. Ask-to-edit is open to every Contracts viewer (was Sales only).
CREATE OR REPLACE FUNCTION public.crm_request_contract_edit(_contract uuid, _reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c public.client_contracts; un public.units; rid uuid;
BEGIN
  IF NOT (public.current_user_sales_sees_clients() OR coalesce(public.current_user_module_access('contracts','view'), false)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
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
END $function$;

-- 5. Units read for the four teams follows their department (branch limits of the sales role do not apply here).
DROP POLICY IF EXISTS "Organization viewers read units" ON public.units;
CREATE POLICY "Contract teams read units" ON public.units FOR SELECT TO authenticated
  USING ((SELECT public.current_user_module_access('organizations','view'))
         AND EXISTS (SELECT 1 FROM public.candidates c JOIN public.departments d ON d.id = c.department_id
                     WHERE c.id = (SELECT public.current_user_candidate_id())
                       AND d.name IN ('HR','Finance','Accounts','Sales & Marketing')));
-- Sanskruti (HR) keeps her own Contracts row set; it now includes Client Contracts view.
