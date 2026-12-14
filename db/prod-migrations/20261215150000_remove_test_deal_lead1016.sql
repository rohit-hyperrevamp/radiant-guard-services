-- Owner 15-Dec: LEAD1016 "HR" was the owner's own end-to-end test of the Sales → contract → approval flow
-- (approved as CON16730, site CLI9940, client HR, opening for 2 guards). Remove it all. Backup kept.
BEGIN;
CREATE TABLE IF NOT EXISTS public._bak_test_deal_lead1016_20261215 AS
  SELECT 'crm_leads' t, to_jsonb(x) r FROM crm_leads x WHERE id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51'
  UNION ALL SELECT 'crm_activities', to_jsonb(x) FROM crm_activities x WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51'
  UNION ALL SELECT 'crm_quotes', to_jsonb(x) FROM crm_quotes x WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51'
  UNION ALL SELECT 'crm_quote_lines', to_jsonb(x) FROM crm_quote_lines x WHERE quote_id = 'a17f1e50-c1a0-4eff-9682-60c11d4e8ae2'
  UNION ALL SELECT 'crm_lead_requirements', to_jsonb(x) FROM crm_lead_requirements x WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51'
  UNION ALL SELECT 'crm_lead_contracts', to_jsonb(x) FROM crm_lead_contracts x WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51'
  UNION ALL SELECT 'rec_openings', to_jsonb(x) FROM rec_openings x WHERE id = '9f3f1b9e-1e97-457c-8059-cd9eb9a34898'
  UNION ALL SELECT 'approval_requests', to_jsonb(x) FROM approval_requests x WHERE id = 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65'
  UNION ALL SELECT 'approval_request_events', to_jsonb(x) FROM approval_request_events x WHERE request_id = 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65'
  UNION ALL SELECT 'contract_resources', to_jsonb(x) FROM contract_resources x WHERE contract_id = '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a'
  UNION ALL SELECT 'client_contracts', to_jsonb(x) FROM client_contracts x WHERE id = '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a'
  UNION ALL SELECT 'units', to_jsonb(x) FROM units x WHERE id = 'aa5abb73-4b86-4e7c-aaa5-cdd6f8ce41e2'
  UNION ALL SELECT 'customers', to_jsonb(x) FROM customers x WHERE id = '62048220-7f6c-4cb3-bfe8-9dc1eac05e35'
  UNION ALL SELECT 'notifications', to_jsonb(x) FROM notifications x
   WHERE entity_id IN ('9efaf34f-2ff0-4312-b2e7-222b760c6f51', 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65', '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a', '9f3f1b9e-1e97-457c-8059-cd9eb9a34898')
      OR link LIKE '%9efaf34f-2ff0-4312-b2e7-222b760c6f51%' OR link LIKE '%eac1d6a1-3915-49a1-aeac-b0afcdb41b65%';
ALTER TABLE public._bak_test_deal_lead1016_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_test_deal_lead1016_20261215 FROM anon, authenticated;

DELETE FROM notifications
 WHERE entity_id IN ('9efaf34f-2ff0-4312-b2e7-222b760c6f51', 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65', '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a', '9f3f1b9e-1e97-457c-8059-cd9eb9a34898')
    OR link LIKE '%9efaf34f-2ff0-4312-b2e7-222b760c6f51%' OR link LIKE '%eac1d6a1-3915-49a1-aeac-b0afcdb41b65%';
DELETE FROM rec_openings WHERE id = '9f3f1b9e-1e97-457c-8059-cd9eb9a34898';
UPDATE crm_leads SET converted_contract_id = NULL, approval_request_id = NULL, unit_id = NULL, customer_id = NULL WHERE id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
DELETE FROM crm_lead_contracts WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
DELETE FROM approval_request_events WHERE request_id = 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65';
DELETE FROM approval_requests WHERE id = 'eac1d6a1-3915-49a1-aeac-b0afcdb41b65';
DELETE FROM crm_quote_lines WHERE quote_id = 'a17f1e50-c1a0-4eff-9682-60c11d4e8ae2';
DELETE FROM crm_quotes WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
DELETE FROM crm_activities WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
DELETE FROM crm_lead_requirements WHERE lead_id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
-- Owner approved 15-Dec: real won deals stay protected; the guard is paused only for this test lead, inside this transaction.
ALTER TABLE crm_leads DISABLE TRIGGER trg_crm_leads_before_delete;
DELETE FROM crm_leads WHERE id = '9efaf34f-2ff0-4312-b2e7-222b760c6f51';
ALTER TABLE crm_leads ENABLE TRIGGER trg_crm_leads_before_delete;
DELETE FROM contract_resources WHERE contract_id = '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a';
DELETE FROM client_contracts WHERE id = '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a';
DELETE FROM units WHERE id = 'aa5abb73-4b86-4e7c-aaa5-cdd6f8ce41e2';
DELETE FROM customers WHERE id = '62048220-7f6c-4cb3-bfe8-9dc1eac05e35';
COMMIT;
