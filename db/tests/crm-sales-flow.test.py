"""Rollback-first verification of the Sales & Marketing (CRM) end-to-end flow.

Runs the three 2026121214xxxx CRM migrations inside one transaction, checks the schema/guards,
then simulates the whole flow with real people (as `authenticated` with their JWT claims):
rep creates a lead → logs a call → proposal → sent → client accepts → builds the contract draft
(twice: rebuild replaces) → sends to leadership; leadership sees it, alerts the rep, approves →
client/site/contract live, deal Won, recruitment openings; rep acknowledges the alert; another rep
cannot see the lead. Always ROLLBACK; --apply commits only the migrations + schema checks.
"""
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
url = os.environ.get("RADIANT_PROD_DB_URL")
if not url:
    raise SystemExit("Production connection is unavailable")

MIGRATIONS = [
    "20261212140000_crm_sales_schema.sql",
    "20261212140100_crm_sales_rpcs.sql",
    "20261212140200_crm_deal_approval.sql",
]


def body(name: str) -> str:
    sql = (ROOT / "db/prod-migrations" / name).read_text()
    # The outer test transaction owns BEGIN / COMMIT.
    return re.sub(r"^(BEGIN|COMMIT);\s*$", "", sql, flags=re.M)


schema_checks = r"""
DO $$
BEGIN
  IF (SELECT count(*) FROM public.crm_stages WHERE is_active) <> 7 THEN RAISE EXCEPTION 'expected 7 active stages'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_leads l JOIN public.crm_stages s ON s.key = l.stage_key WHERE NOT s.is_active) THEN
    RAISE EXCEPTION 'a lead still sits on a retired stage'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'rbac_guard' AND tgrelid = 'public.crm_activities'::regclass) THEN RAISE EXCEPTION 'activities guard missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'rbac_guard' AND tgrelid = 'public.crm_lead_requirements'::regclass) THEN RAISE EXCEPTION 'requirements guard missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'zz_audit' AND tgrelid = 'public.crm_leads'::regclass) THEN RAISE EXCEPTION 'lead audit missing'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.crm_alerts'::regclass) THEN RAISE EXCEPTION 'alerts without RLS'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.crm_lead_contracts'::regclass) THEN RAISE EXCEPTION 'drafts link without RLS'; END IF;
  IF has_table_privilege('anon', 'public.crm_alerts', 'SELECT') THEN RAISE EXCEPTION 'anon reads alerts'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workflow_definitions d JOIN public.workflow_steps s ON s.workflow_id = d.id WHERE d.key = 'sales_deal_approval' AND s.is_active) THEN
    RAISE EXCEPTION 'deal workflow not seeded'; END IF;
  IF position('sales_deal_approval' in pg_get_functiondef('public.approval_apply(approval_requests)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'apply branch missing'; END IF;
  IF position('sales_deal_approval' in pg_get_functiondef('public.approval_on_reject(approval_requests,text)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'reject branch missing'; END IF;
  IF position('sales_deal_approval' in pg_get_functiondef('public.pending_overview()'::regprocedure)) = 0 THEN RAISE EXCEPTION 'pending link missing'; END IF;
  IF has_function_privilege('anon', 'public.crm_create_lead(jsonb,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'anon may create leads'; END IF;
  IF has_function_privilege('authenticated', 'public.crm_apply_deal(approval_requests)', 'EXECUTE') THEN RAISE EXCEPTION 'apply callable directly'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = l.owner_id)) THEN
    RAISE EXCEPTION 'owner_id is not a person'; END IF;
END $$;
"""

fixtures = r"""
DO $$
DECLARE rep record; boss record; other record; des uuid; win uuid; src uuid;
BEGIN
  SELECT c.id, u.id uid, u.email INTO rep FROM public.candidates c JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE c.role_key = 'sales' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) ORDER BY c.created_at LIMIT 1;
  SELECT c.id, u.id uid, u.email INTO boss FROM public.candidates c JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE c.role_key = 'leadership' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) ORDER BY c.created_at LIMIT 1;
  SELECT c.id, u.id uid, u.email INTO other FROM public.candidates c JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE c.role_key = 'sales' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true) AND c.id <> rep.id ORDER BY c.created_at LIMIT 1;
  IF rep.id IS NULL OR boss.id IS NULL THEN RAISE EXCEPTION 'test people missing'; END IF;
  -- The test rep works through the Sales role rows (no personal overrides for this module).
  DELETE FROM public.access_overrides o USING public.candidates c
   WHERE c.id IN (rep.id, coalesce(other.id, rep.id)) AND o.module_key = 'sales_marketing'
     AND ((o.scope_type = 'employee' AND o.scope_id = c.id) OR (o.scope_type = 'designation' AND o.scope_id = c.designation_id)
       OR (o.scope_type = 'department' AND o.scope_id = c.department_id));
  SELECT cr.id, cr.designation_id INTO src, des FROM public.contract_resources cr JOIN public.client_contracts cc ON cc.id = cr.contract_id
   JOIN public.designations d ON d.id = cr.designation_id
   WHERE cc.status = 'active' AND cc.record_type = 'client' AND jsonb_array_length(cr.components) > 0 AND d.billable
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cr.employer_contributions || cr.benefits) e WHERE e->>'name' ILIKE 'billing rate adjustment%')
   ORDER BY cr.updated_at DESC LIMIT 1;
  SELECT id INTO win FROM public.payroll_windows ORDER BY created_at LIMIT 1;
  PERFORM set_config('crmtest.rep', rep.id::text, true);
  PERFORM set_config('crmtest.rep_claims', json_build_object('sub', rep.uid, 'role', 'authenticated', 'email', rep.email)::text, true);
  PERFORM set_config('crmtest.boss', boss.id::text, true);
  PERFORM set_config('crmtest.boss_claims', json_build_object('sub', boss.uid, 'role', 'authenticated', 'email', boss.email)::text, true);
  PERFORM set_config('crmtest.other_claims', coalesce(json_build_object('sub', other.uid, 'role', 'authenticated', 'email', other.email)::text, ''), true);
  PERFORM set_config('crmtest.des', des::text, true);
  PERFORM set_config('crmtest.src', src::text, true);
  PERFORM set_config('crmtest.win', win::text, true);
END $$;
"""

as_rep = "SELECT set_config('request.jwt.claims', current_setting('crmtest.rep_claims'), true);\nSET LOCAL ROLE authenticated;\n"
as_boss = "RESET ROLE;\nSELECT set_config('request.jwt.claims', current_setting('crmtest.boss_claims'), true);\nSET LOCAL ROLE authenticated;\n"

rep_flow = r"""
DO $$
DECLARE lead uuid; q uuid; st text; ok boolean; drafts jsonb; cid uuid; n int; rid uuid;
        des uuid := current_setting('crmtest.des')::uuid; src uuid := current_setting('crmtest.src')::uuid;
        tag text := 'ZZ CRM Test ' || to_char(clock_timestamp(), 'HH24MISSMS');
BEGIN
  IF NOT (public.crm_me()->>'can_crm')::boolean THEN RAISE EXCEPTION 'rep has no sales access'; END IF;
  IF (public.crm_me()->>'view_all')::boolean THEN RAISE EXCEPTION 'rep must not see every lead'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_rate_templates(des)) THEN RAISE EXCEPTION 'rep cannot see rate cards to price from'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_owner_options()) THEN RAISE EXCEPTION 'owner picker empty'; END IF;
  lead := public.crm_create_lead(jsonb_build_object('company_name', tag, 'contact_name', 'Test Contact', 'city', 'Pune', 'state', 'Maharashtra',
    'contact_email', 'buyer@example.com'),
    jsonb_build_array(jsonb_build_object('designation_id', des, 'quantity', 2, 'shift_hours', 12, 'site_name', 'Main Gate')));
  PERFORM set_config('crmtest.lead', lead::text, true);
  PERFORM set_config('crmtest.tag', tag, true);
  IF (SELECT owner_id FROM public.crm_leads WHERE id = lead) IS DISTINCT FROM current_setting('crmtest.rep')::uuid THEN RAISE EXCEPTION 'owner is not the rep'; END IF;
  IF (SELECT count(*) FROM public.crm_lead_requirements WHERE lead_id = lead) <> 1 THEN RAISE EXCEPTION 'requirement not saved'; END IF;

  PERFORM public.crm_log_activity(lead, 'call', 'interested', 'Wants 2 guards', now() + interval '2 days');
  SELECT stage_key INTO st FROM public.crm_leads WHERE id = lead;
  IF st <> 'contacted' THEN RAISE EXCEPTION 'interested call should move to contacted, got %', st; END IF;

  ok := false;
  BEGIN PERFORM public.crm_set_stage(lead, 'won', ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'manual Won must be refused'; END IF;

  q := public.crm_save_proposal(lead, NULL, jsonb_build_array(jsonb_build_object('designation_id', des, 'quantity', 2, 'shift_hours', 12,
     'paid_days', 26, 'gross_salary', 20000, 'billing_rate', 30000, 'site_name', 'Main Gate', 'source_resource_id', src)), current_date + 30, 'test');
  PERFORM public.crm_mark_proposal_sent(q, 'buyer@example.com', 'email');
  ok := false;
  BEGIN PERFORM public.crm_submit_for_approval(lead, ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'submit before acceptance must be refused'; END IF;
  PERFORM public.crm_client_response(q, 'accepted', 'OK by phone');
  ok := false;
  BEGIN PERFORM public.crm_submit_for_approval(lead, ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'submit before the draft must be refused'; END IF;

  FOR n IN 1..2 LOOP  -- second build replaces the first
    drafts := public.crm_build_contract_draft(lead, q,
      jsonb_build_object('start_date', current_date + 7, 'payroll_window_id', current_setting('crmtest.win'), 'gst_option', 'csgst'),
      jsonb_build_object('new', jsonb_build_object('name', tag, 'address', '1 Test Road', 'city', 'Pune', 'state', 'Maharashtra', 'pincode', '411001')),
      jsonb_build_array(jsonb_build_object('site_name', 'Main Gate', 'new', jsonb_build_object('name', tag || ' Main Gate', 'city', 'Pune', 'state', 'Maharashtra'))));
  END LOOP;
  IF jsonb_array_length(drafts) <> 1 THEN RAISE EXCEPTION 'expected one draft'; END IF;
  cid := (drafts->0->>'contract_id')::uuid;
  PERFORM set_config('crmtest.contract', cid::text, true);
  RESET ROLE;  -- inspect master data as owner
  IF (SELECT count(*) FROM public.units WHERE name = tag || ' Main Gate') <> 1 THEN RAISE EXCEPTION 'rebuild left duplicate sites'; END IF;
  IF (SELECT count(*) FROM public.customers WHERE name = tag) <> 1 THEN RAISE EXCEPTION 'rebuild left duplicate organisations'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.client_contracts WHERE id = cid AND record_type = 'prospect' AND approval_status = 'pending'
                 AND status = 'inactive' AND prospect_code ~ '^PROS-[0-9]{4,}$') THEN RAISE EXCEPTION 'draft contract shape wrong'; END IF;
  IF (SELECT status::text FROM public.units WHERE name = tag || ' Main Gate') <> 'inactive' THEN RAISE EXCEPTION 'new site must wait for approval'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contract_resources cr JOIN public.contract_resources s ON s.id = src
                 WHERE cr.contract_id = cid AND cr.quantity = 2 AND cr.shift_hours = 12 AND cr.components = s.components
                   AND cr.employer_contributions = s.employer_contributions AND cr.benefits = s.benefits
                   AND cr.billing_day_base_id IS NOT DISTINCT FROM s.billing_day_base_id) THEN
    RAISE EXCEPTION 'rate card not copied verbatim'; END IF;
END $$;
"""

rep_submit = r"""
DO $$
DECLARE rid uuid; ok boolean := false; lead uuid := current_setting('crmtest.lead')::uuid;
BEGIN
  IF (SELECT count(*) FROM public.crm_leads WHERE id = lead) <> 1 THEN RAISE EXCEPTION 'rep cannot read own lead'; END IF;
  rid := public.crm_submit_for_approval(lead, 'Please approve');
  PERFORM set_config('crmtest.req', rid::text, true);
  BEGIN PERFORM public.approval_decide(rid, 'approve', ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'rep approved own deal'; END IF;
  ok := false;
  BEGIN PERFORM public.crm_save_proposal(lead, NULL, '[]'::jsonb, NULL, ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'proposal editable while waiting'; END IF;
END $$;
"""

boss_flow = r"""
DO $$
DECLARE lead uuid := current_setting('crmtest.lead')::uuid; rid uuid := current_setting('crmtest.req')::uuid; cid uuid := current_setting('crmtest.contract')::uuid;
        res text; st jsonb;
BEGIN
  IF NOT (public.crm_me()->>'view_all')::boolean THEN RAISE EXCEPTION 'leadership should see every lead'; END IF;
  IF (SELECT count(*) FROM public.crm_leads WHERE id = lead) <> 1 THEN RAISE EXCEPTION 'leadership cannot read the lead'; END IF;
  st := public.crm_deal_state(lead);
  IF NOT (st->'approval'->>'can_decide')::boolean THEN RAISE EXCEPTION 'leadership cannot decide: %', st->'approval'; END IF;
  PERFORM public.crm_alert_rep(lead, 'no_activity', 'Please call the client today');
  res := public.approval_decide(rid, 'approve', 'Good price');
  IF res <> 'approved' THEN RAISE EXCEPTION 'unexpected decision %', res; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.client_contracts WHERE id = cid AND approval_status = 'approved' AND status = 'active'
                 AND record_type = 'client' AND contract_code ~ '^CON[0-9]+$' AND prospect_stage = 'closed' AND approved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'contract not live'; END IF;
  IF (SELECT count(*) FROM public.client_contracts WHERE contract_code = (SELECT contract_code FROM public.client_contracts WHERE id = cid)) <> 1 THEN
    RAISE EXCEPTION 'contract code reused'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.units un JOIN public.client_contracts cc ON cc.unit_id = un.id JOIN public.customers cu ON cu.id = un.customer_id
                 WHERE cc.id = cid AND un.status = 'active' AND cu.status = 'active') THEN RAISE EXCEPTION 'client / site not activated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_leads l JOIN public.crm_stages s ON s.key = l.stage_key WHERE l.id = lead AND s.is_won AND l.won_at IS NOT NULL
                 AND l.converted_contract_id = cid) THEN RAISE EXCEPTION 'lead not won'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rec_openings WHERE crm_lead_id = lead AND positions = 2 AND status = 'open' AND unit_id IS NOT NULL AND billing_class = 'billable') THEN
    RAISE EXCEPTION 'recruitment opening missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = (current_setting('crmtest.rep_claims')::jsonb->>'sub')::uuid
                 AND type = 'crm_alert' AND created_at >= now() - interval '1 minute') THEN RAISE EXCEPTION 'rep not alerted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = (current_setting('crmtest.rep_claims')::jsonb->>'sub')::uuid
                 AND title LIKE 'Approved:%' AND created_at >= now() - interval '1 minute') THEN RAISE EXCEPTION 'rep not told about approval'; END IF;
END $$;
"""

rep_ack = r"""
DO $$
DECLARE a uuid; lead uuid := current_setting('crmtest.lead')::uuid;
BEGIN
  SELECT id INTO a FROM public.crm_alerts WHERE lead_id = lead;
  IF a IS NULL THEN RAISE EXCEPTION 'rep cannot see the alert'; END IF;
  PERFORM public.crm_ack_alert(a, 'Called');
  IF (SELECT acknowledged_at FROM public.crm_alerts WHERE id = a) IS NULL THEN RAISE EXCEPTION 'ack not saved'; END IF;
END $$;
"""

rep_flow2 = r"""
DO $$
DECLARE lead uuid; q uuid; des uuid := current_setting('crmtest.des')::uuid; src uuid := current_setting('crmtest.src')::uuid;
        tag text := current_setting('crmtest.tag') || ' B';
BEGIN
  lead := public.crm_create_lead(jsonb_build_object('company_name', tag), '[]'::jsonb);
  q := public.crm_save_proposal(lead, NULL, jsonb_build_array(jsonb_build_object('designation_id', des, 'quantity', 1, 'billing_rate', 25000, 'source_resource_id', src)), NULL, '');
  PERFORM public.crm_mark_proposal_sent(q, '', 'whatsapp');
  PERFORM public.crm_client_response(q, 'accepted', '');
  PERFORM public.crm_build_contract_draft(lead, q, jsonb_build_object('start_date', current_date, 'payroll_window_id', current_setting('crmtest.win')),
    jsonb_build_object('new', jsonb_build_object('name', tag)), jsonb_build_array(jsonb_build_object('site_name', '', 'new', jsonb_build_object('name', tag || ' Site'))));
  PERFORM set_config('crmtest.lead2', lead::text, true);
  PERFORM set_config('crmtest.req2', public.crm_submit_for_approval(lead, '')::text, true);
END $$;
"""

boss_reject = r"""
DO $$
DECLARE ok boolean := false; lead uuid := current_setting('crmtest.lead2')::uuid;
BEGIN
  BEGIN PERFORM public.approval_decide(current_setting('crmtest.req2')::uuid, 'reject', ''); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'send back without a reason must be refused'; END IF;
  PERFORM public.approval_decide(current_setting('crmtest.req2')::uuid, 'reject', 'Price too low');
  IF NOT EXISTS (SELECT 1 FROM public.crm_activities WHERE lead_id = lead AND subject = 'Leadership sent it back' AND details = 'Price too low') THEN
    RAISE EXCEPTION 'send-back not on the timeline'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_leads l JOIN public.crm_stages s ON s.key = l.stage_key WHERE l.id = lead AND s.is_won) THEN RAISE EXCEPTION 'sent-back deal won'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
                 WHERE lc.lead_id = lead AND cc.approval_status = 'pending') THEN RAISE EXCEPTION 'draft should stay pending'; END IF;
END $$;
"""

other_check = r"""
DO $$
BEGIN
  IF current_setting('crmtest.other_claims') = '' THEN RETURN; END IF;
  PERFORM set_config('request.jwt.claims', current_setting('crmtest.other_claims'), true);
  IF (SELECT count(*) FROM public.crm_leads WHERE id = current_setting('crmtest.lead')::uuid) <> 0 THEN RAISE EXCEPTION 'another rep sees the lead'; END IF;
  IF (SELECT count(*) FROM public.crm_activities WHERE lead_id = current_setting('crmtest.lead')::uuid) <> 0 THEN RAISE EXCEPTION 'another rep sees the timeline'; END IF;
END $$;
"""

apply = "--apply" in sys.argv
migrations = "BEGIN; SET LOCAL statement_timeout='180s';\n" + "".join(body(m) for m in MIGRATIONS) + schema_checks
# --apply commits the migrations only; the simulated flow (test people, a test client) always rolls back.
script = migrations if apply else (
    migrations
    + fixtures
    + as_rep + rep_flow
    + as_rep + rep_submit
    + as_boss + boss_flow
    + as_rep + rep_ack
    + as_rep + rep_flow2
    + as_boss + boss_reject
    + "SET LOCAL ROLE authenticated;\n" + other_check
    + "RESET ROLE;\n"
)
finish = "COMMIT;" if apply else "ROLLBACK;"
result = subprocess.run(
    ["psql", url, "-X", "-v", "ON_ERROR_STOP=1"], input=script + finish, text=True,
    env={**os.environ, "PGCONNECT_TIMEOUT": "15"}, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
)
if result.returncode:
    raise SystemExit("CRM sales flow verification failed: " + result.stderr[-2000:])
print("CRM migrations applied (schema checks passed)" if apply else "CRM sales flow verified end to end; rolled back")
