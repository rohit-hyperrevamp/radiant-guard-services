-- Sales & Marketing (CRM) end-to-end — 1/3: schema, stages, row security, guards, seeds.
--
-- * Simpler stages for reps: New → Contacted → Meeting / Survey → Proposal → Negotiation → Won / Lost.
--   Old keys stay as (inactive) rows so history keeps its foreign keys; open leads on old keys move
--   to the nearest new stage (the stage trigger logs each move on the lead's timeline).
-- * Owner is a real person: crm_leads.owner_id = candidates.id (back-filled from created_by / owner_name).
-- * Row security: a rep sees leads they own or created; `sales_marketing::view_all` (explicit Access
--   Control row), Admin and Super Admin see every lead; deal approvers see the deal waiting on them.
--   Delete needs Delete permission. Children (requirements, activities, proposals) follow their lead.
-- * Won is set only by the approval engine (sales_deal_approval) — never by hand.
-- * Guards: rbac_guard on requirements/activities, zz_audit on leads/proposals/requirements/alerts.
-- * Trusted engine flag `app.crm_deal` (transaction-local, set only inside the CRM security-definer
--   RPCs) lets the contract draft / approval write customers, units, contracts and openings for a rep
--   or approver without broad Contracts/Organizations edit rights. Nothing else sets it.
BEGIN;

-- 1 ── stages ------------------------------------------------------------------------------------
ALTER TABLE public.crm_stages ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'pipeline';
INSERT INTO public.crm_stages (key, label, sort_order, probability, is_won, is_lost, is_active, phase) VALUES
  ('new', 'New', 10, 10, false, false, true, 'lead'),
  ('contacted', 'Contacted', 20, 20, false, false, true, 'pipeline'),
  ('meeting_scheduled', 'Meeting / Survey', 30, 35, false, false, true, 'pipeline'),
  ('quote_sent', 'Proposal', 40, 55, false, false, true, 'pipeline'),
  ('negotiation', 'Negotiation', 50, 75, false, false, true, 'pipeline'),
  ('won', 'Won', 90, 100, true, false, true, 'closed'),
  ('lost', 'Lost', 100, 0, false, true, true, 'closed')
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order,
  probability = EXCLUDED.probability, is_won = EXCLUDED.is_won, is_lost = EXCLUDED.is_lost,
  is_active = true, phase = EXCLUDED.phase;
UPDATE public.crm_stages SET is_active = false, phase = 'pipeline'
WHERE key IN ('qualified', 'site_survey', 'quote_signed', 'on_hold');

-- 2 ── columns -----------------------------------------------------------------------------------
ALTER TABLE public.crm_leads
  ADD COLUMN IF NOT EXISTS gstin text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_by_candidate uuid,
  ADD COLUMN IF NOT EXISTS last_activity_at timestamptz,
  ADD COLUMN IF NOT EXISTS won_at timestamptz,
  ADD COLUMN IF NOT EXISTS lost_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_request_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
ALTER TABLE public.crm_lead_requirements
  ADD COLUMN IF NOT EXISTS site_name text NOT NULL DEFAULT '';
ALTER TABLE public.crm_activities
  ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS next_follow_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS actor_id uuid;
ALTER TABLE public.crm_quotes
  ADD COLUMN IF NOT EXISTS client_response_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS client_response_at timestamptz,
  ADD COLUMN IF NOT EXISTS sent_to text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sent_via text NOT NULL DEFAULT '';
ALTER TABLE public.crm_quotes DROP CONSTRAINT IF EXISTS crm_quotes_status_check;
ALTER TABLE public.crm_quotes ADD CONSTRAINT crm_quotes_status_check
  CHECK (status IN ('draft', 'sent', 'changes', 'signed', 'rejected'));
ALTER TABLE public.crm_quote_lines
  ADD COLUMN IF NOT EXISTS site_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS structure jsonb,
  ADD COLUMN IF NOT EXISTS source_resource_id uuid;
-- Recruitment openings remember the client site and the deal they came from.
ALTER TABLE public.rec_openings
  ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS crm_lead_id uuid REFERENCES public.crm_leads(id) ON DELETE SET NULL;

-- Contract drafts built for a deal (one per site).
CREATE TABLE IF NOT EXISTS public.crm_lead_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.client_contracts(id) ON DELETE CASCADE,
  unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  site_name text NOT NULL DEFAULT '',
  quote_id uuid REFERENCES public.crm_quotes(id) ON DELETE SET NULL,
  created_unit boolean NOT NULL DEFAULT false,
  created_customer boolean NOT NULL DEFAULT false,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id)
);
CREATE INDEX IF NOT EXISTS crm_lead_contracts_lead_idx ON public.crm_lead_contracts(lead_id);

-- Leadership "alert" to a rep, acknowledged by the rep.
CREATE TABLE IF NOT EXISTS public.crm_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'other',
  message text NOT NULL DEFAULT '',
  sent_by uuid,
  sent_to uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  ack_note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS crm_alerts_to_idx ON public.crm_alerts(sent_to, acknowledged_at);
CREATE INDEX IF NOT EXISTS crm_alerts_lead_idx ON public.crm_alerts(lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_leads_owner_idx ON public.crm_leads(owner_id);
CREATE INDEX IF NOT EXISTS crm_activities_actor_idx ON public.crm_activities(actor_id, created_at);

-- 3 ── owner back-fill ---------------------------------------------------------------------------
-- created_by is an auth user id; owner_id becomes a candidate id.
UPDATE public.crm_leads l SET created_by_candidate = c.id
FROM auth.users u JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
WHERE l.created_by_candidate IS NULL AND u.id = l.created_by;
-- owner_id written by the old page was the auth id: translate it.
UPDATE public.crm_leads l SET owner_id = c.id
FROM auth.users u JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
WHERE u.id = l.owner_id AND NOT EXISTS (SELECT 1 FROM public.candidates x WHERE x.id = l.owner_id);
-- Free-text owner names: only an exact, unique, working staff match.
UPDATE public.crm_leads l SET owner_id = m.id
FROM (SELECT lower(trim(full_name)) nm, (array_agg(id))[1] id FROM public.candidates
      WHERE status IN ('active', 'approved') AND coalesce(is_enabled, true) AND trim(full_name) <> ''
      GROUP BY 1 HAVING count(*) = 1) m
WHERE l.owner_id IS NULL AND trim(l.owner_name) <> '' AND lower(trim(l.owner_name)) = m.nm;
UPDATE public.crm_leads SET owner_id = created_by_candidate WHERE owner_id IS NULL AND created_by_candidate IS NOT NULL;
UPDATE public.crm_leads l SET owner_id = NULL WHERE owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = l.owner_id);
UPDATE public.crm_leads l SET owner_name = c.full_name FROM public.candidates c WHERE c.id = l.owner_id AND l.owner_name = '';
ALTER TABLE public.crm_leads DROP CONSTRAINT IF EXISTS crm_leads_owner_id_fkey;
ALTER TABLE public.crm_leads ADD CONSTRAINT crm_leads_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.candidates(id) ON DELETE SET NULL;
UPDATE public.crm_leads SET last_activity_at = coalesce(
  (SELECT max(a.created_at) FROM public.crm_activities a WHERE a.lead_id = crm_leads.id AND a.activity_type <> 'stage_change'), created_at)
WHERE last_activity_at IS NULL;

-- 4 ── access helpers ----------------------------------------------------------------------------
-- Everyone's leads: explicit Access Control row sales_marketing::view_all, or Admin / Super Admin.
CREATE OR REPLACE FUNCTION public.crm_view_all()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('admin', 'super_admin')
      OR coalesce(public.current_user_explicit_permission('sales_marketing', 'view_all', 'view'), false);
$$;

CREATE OR REPLACE FUNCTION public.crm_can_delete_leads()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR coalesce(public.current_user_role_key(), '') IN ('admin', 'super_admin')
      OR coalesce(public.current_user_action_allowed('sales_marketing', 'prospects', 'delete'), false);
$$;

-- The person is an approver of the deal approval currently waiting for this lead.
CREATE OR REPLACE FUNCTION public.crm_is_deal_approver(_lead uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.approval_requests r
    JOIN public.workflow_definitions d ON d.key = r.workflow_key
    JOIN public.workflow_steps s ON s.workflow_id = d.id AND s.step_order = r.current_step
    WHERE r.workflow_key = 'sales_deal_approval' AND r.entity_id = _lead AND r.status = 'pending'
      AND public.workflow_step_matches(s.id, public.current_user_candidate_id()));
$$;

CREATE OR REPLACE FUNCTION public.crm_lead_visible(_lead uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_leads l
    WHERE l.id = _lead AND public.current_user_can_crm()
      AND (public.crm_view_all() OR l.owner_id = public.current_user_candidate_id() OR l.created_by = auth.uid()))
    OR public.crm_is_deal_approver(_lead);
$$;

CREATE OR REPLACE FUNCTION public.crm_quote_visible(_quote uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.crm_quotes q WHERE q.id = _quote AND public.crm_lead_visible(q.lead_id));
$$;
REVOKE ALL ON FUNCTION public.crm_view_all(), public.crm_can_delete_leads(), public.crm_is_deal_approver(uuid),
  public.crm_lead_visible(uuid), public.crm_quote_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_view_all(), public.crm_can_delete_leads(), public.crm_is_deal_approver(uuid),
  public.crm_lead_visible(uuid), public.crm_quote_visible(uuid) TO authenticated, service_role;

-- 5 ── row security ------------------------------------------------------------------------------
DROP POLICY IF EXISTS crm_leads_all ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_select ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_insert ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_update ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_delete ON public.crm_leads;
CREATE POLICY crm_leads_select ON public.crm_leads FOR SELECT TO authenticated USING (
  ((SELECT public.current_user_can_crm()) AND ((SELECT public.crm_view_all())
      OR owner_id = (SELECT public.current_user_candidate_id()) OR created_by = (SELECT auth.uid())))
  OR public.crm_is_deal_approver(id));
CREATE POLICY crm_leads_insert ON public.crm_leads FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_can_crm()));
CREATE POLICY crm_leads_update ON public.crm_leads FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_crm()) AND ((SELECT public.crm_view_all())
      OR owner_id = (SELECT public.current_user_candidate_id()) OR created_by = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.current_user_can_crm()));
CREATE POLICY crm_leads_delete ON public.crm_leads FOR DELETE TO authenticated
  USING ((SELECT public.current_user_can_crm()) AND (SELECT public.crm_can_delete_leads()) AND ((SELECT public.crm_view_all())
      OR owner_id = (SELECT public.current_user_candidate_id()) OR created_by = (SELECT auth.uid())));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_lead_requirements', 'crm_activities', 'crm_quotes'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_all', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.crm_lead_visible(lead_id)) WITH CHECK ((SELECT public.current_user_can_crm()) AND public.crm_lead_visible(lead_id))', t || '_all', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS crm_quote_lines_all ON public.crm_quote_lines;
CREATE POLICY crm_quote_lines_all ON public.crm_quote_lines FOR ALL TO authenticated
  USING (public.crm_quote_visible(quote_id)) WITH CHECK ((SELECT public.current_user_can_crm()) AND public.crm_quote_visible(quote_id));

ALTER TABLE public.crm_lead_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lead_contracts FROM anon;
GRANT SELECT ON public.crm_lead_contracts TO authenticated;
GRANT ALL ON public.crm_lead_contracts TO service_role;
DROP POLICY IF EXISTS crm_lead_contracts_select ON public.crm_lead_contracts;
CREATE POLICY crm_lead_contracts_select ON public.crm_lead_contracts FOR SELECT TO authenticated USING (public.crm_lead_visible(lead_id));

ALTER TABLE public.crm_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_alerts FROM anon;
GRANT SELECT ON public.crm_alerts TO authenticated;
GRANT ALL ON public.crm_alerts TO service_role;
DROP POLICY IF EXISTS crm_alerts_select ON public.crm_alerts;
CREATE POLICY crm_alerts_select ON public.crm_alerts FOR SELECT TO authenticated USING (
  sent_to = (SELECT public.current_user_candidate_id()) OR sent_by = (SELECT public.current_user_candidate_id())
  OR ((SELECT public.current_user_can_crm()) AND (SELECT public.crm_view_all())));
-- Same staff gate as other CRM tables.
DROP POLICY IF EXISTS guard_absence_access_gate ON public.crm_alerts;
CREATE POLICY guard_absence_access_gate ON public.crm_alerts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.crm_lead_contracts;
CREATE POLICY guard_absence_access_gate ON public.crm_lead_contracts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));

-- 6 ── trusted engine flag on the contract / master-data guards ----------------------------------
CREATE OR REPLACE FUNCTION public.prevent_hr_contract_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user()
     OR COALESCE(public.current_user_role_key(), '') IN ('super_admin','admin') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  -- Sales deal engine (crm_build_contract_draft / approval of sales_deal_approval) checks its own access.
  IF coalesce(current_setting('app.crm_deal', true), '') = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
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

CREATE OR REPLACE FUNCTION public.enforce_rbac_table_permission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _act text := CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'edit' END;
        _mode text := COALESCE(TG_ARGV[2], 'all'); _col text; _me text[];
BEGIN
  IF auth.uid() IS NULL OR public.is_admin_user() THEN RETURN COALESCE(NEW, OLD); END IF;
  -- Sales deal engine writes (contract draft, approved deal) check access themselves.
  IF coalesce(current_setting('app.crm_deal', true), '') = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND _mode = 'create_delete' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND _mode LIKE 'participant:%' THEN
    _me := ARRAY[auth.uid()::text, public.current_user_candidate_id()::text];
    FOREACH _col IN ARRAY string_to_array(substr(_mode, 13), ',') LOOP
      IF (to_jsonb(OLD) ->> _col) = ANY(_me) OR (to_jsonb(NEW) ->> _col) = ANY(_me) THEN RETURN NEW; END IF;
    END LOOP;
  END IF;
  IF public.current_user_action_allowed(TG_ARGV[0], TG_ARGV[1], _act) IS FALSE THEN
    RAISE EXCEPTION 'You do not have % access here', _act USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;

-- 7 ── lead triggers -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_leads_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE won boolean; lost boolean;
BEGIN
  IF tg_op = 'INSERT' THEN
    IF new.lead_code IS NULL OR new.lead_code = '' THEN
      new.lead_code := 'LEAD' || nextval('public.crm_lead_seq');
    END IF;
    new.created_by := coalesce(new.created_by, auth.uid());
    new.created_by_candidate := coalesce(new.created_by_candidate, public.current_user_candidate_id());
    new.owner_id := coalesce(new.owner_id, new.created_by_candidate);
    new.last_activity_at := coalesce(new.last_activity_at, now());
  END IF;
  IF tg_op = 'INSERT' OR new.stage_key IS DISTINCT FROM old.stage_key THEN
    SELECT is_won, is_lost INTO won, lost FROM public.crm_stages WHERE key = new.stage_key;
    IF coalesce(won, false) AND coalesce(current_setting('app.crm_deal', true), '') <> 'on' THEN
      RAISE EXCEPTION 'A deal becomes Won only when leadership approves it — press "Send to leadership"';
    END IF;
    IF tg_op = 'UPDATE' THEN new.stage_changed_at := now(); END IF;
    IF coalesce(won, false) THEN new.won_at := coalesce(new.won_at, now()); new.lost_at := NULL; END IF;
    IF coalesce(lost, false) THEN new.lost_at := now(); ELSIF tg_op = 'UPDATE' AND NOT coalesce(won, false) THEN new.lost_at := NULL; END IF;
  END IF;
  IF tg_op = 'UPDATE' AND new.owner_id IS DISTINCT FROM old.owner_id AND new.owner_id IS NOT NULL THEN
    SELECT full_name INTO new.owner_name FROM public.candidates WHERE id = new.owner_id;
  ELSIF tg_op = 'INSERT' AND new.owner_id IS NOT NULL AND coalesce(new.owner_name, '') = '' THEN
    SELECT full_name INTO new.owner_name FROM public.candidates WHERE id = new.owner_id;
  END IF;
  new.owner_name := coalesce(new.owner_name, '');
  new.updated_at := now();
  RETURN new;
END $$;

-- A won deal is history (its contract is live): it cannot be deleted.
CREATE OR REPLACE FUNCTION public.crm_leads_before_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.crm_stages s WHERE s.key = old.stage_key AND s.is_won) THEN
    RAISE EXCEPTION 'A won deal cannot be deleted';
  END IF;
  RETURN old;
END $$;
DROP TRIGGER IF EXISTS trg_crm_leads_before_delete ON public.crm_leads;
CREATE TRIGGER trg_crm_leads_before_delete BEFORE DELETE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_leads_before_delete();

-- Old stage keys → simplified stages (the after-trigger logs each move).
UPDATE public.crm_leads SET stage_key = 'contacted' WHERE stage_key IN ('qualified', 'on_hold');
UPDATE public.crm_leads SET stage_key = 'meeting_scheduled' WHERE stage_key = 'site_survey';
UPDATE public.crm_leads SET stage_key = 'negotiation' WHERE stage_key = 'quote_signed';

-- 8 ── guard + audit triggers --------------------------------------------------------------------
DROP TRIGGER IF EXISTS rbac_guard ON public.crm_lead_requirements;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.crm_lead_requirements
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('sales_marketing', 'prospects');
DROP TRIGGER IF EXISTS rbac_guard ON public.crm_activities;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.crm_activities
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('sales_marketing', 'prospects');
DROP TRIGGER IF EXISTS zz_audit ON public.crm_leads;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Sales & Marketing');
DROP TRIGGER IF EXISTS zz_audit ON public.crm_quotes;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.crm_quotes
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Sales & Marketing');
DROP TRIGGER IF EXISTS zz_audit ON public.crm_lead_requirements;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.crm_lead_requirements
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Sales & Marketing');
DROP TRIGGER IF EXISTS zz_audit ON public.crm_alerts;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.crm_alerts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Sales & Marketing');
DROP TRIGGER IF EXISTS zz_audit ON public.crm_lead_contracts;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.crm_lead_contracts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Sales & Marketing');

-- 9 ── workflow + access seeds (data; editable in Workflow Manager / Access Control) --------------
INSERT INTO public.workflow_definitions (key, name, description, entity_type, route_path, is_active)
VALUES ('sales_deal_approval', 'Sales deal approval',
  'A rep sends a client-accepted proposal with its contract draft. On final approval the client and site are activated, the contract goes live, the deal is marked Won and job openings are created for recruitment.',
  'crm_lead', '/admin/sales/prospects', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
SELECT d.id, 1, 'leadership', 'Leadership approval', 'Check the price, the sites and the contract draft.', 'leadership', ARRAY['leadership'], 'Approve deal'
FROM public.workflow_definitions d
WHERE d.key = 'sales_deal_approval'
  AND NOT EXISTS (SELECT 1 FROM public.workflow_steps s WHERE s.workflow_id = d.id);

-- Leadership sees every rep's leads; Sales role works its own. Rows only where none exist.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT v.role_key, 'sales_marketing', v.sub, v.cv, v.ce, v.cd, false
FROM (VALUES
  ('leadership', '', true, true, true), ('leadership', 'dashboard', true, true, false),
  ('leadership', 'prospects', true, true, true), ('leadership', 'quotes', true, true, false),
  ('leadership', 'view_all', true, false, false),
  ('sales', '', true, true, false), ('sales', 'dashboard', true, false, false),
  ('sales', 'prospects', true, true, false), ('sales', 'quotes', true, true, false)
) AS v(role_key, sub, cv, ce, cd)
WHERE EXISTS (SELECT 1 FROM public.roles r WHERE r.key = v.role_key)
  AND NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_key = v.role_key AND p.module_key = 'sales_marketing')
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;

COMMIT;
