-- A Sales deal draft belongs to the site the deal created (crm_lead_contracts.unit_id); approval
-- activates exactly that site and client. The contract editor's site list showed only active sites,
-- so editing PROS-0005 (LEAD1016 HR, new inactive site CLI9940) silently moved it to an unrelated
-- active site (UN4466 HR_Delhi, organisation Hyperrevamp). Lock the site and put PROS-0005 back.
CREATE OR REPLACE FUNCTION public.crm_draft_keep_site()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE lc record;
BEGIN
  IF NEW.unit_id IS NOT DISTINCT FROM OLD.unit_id THEN RETURN NEW; END IF;
  SELECT l.unit_id, u.code, u.name, d.lead_code INTO lc
    FROM crm_lead_contracts l JOIN units u ON u.id = l.unit_id LEFT JOIN crm_leads d ON d.id = l.lead_id
   WHERE l.contract_id = NEW.id LIMIT 1;
  IF lc.unit_id IS NOT NULL AND NEW.unit_id IS DISTINCT FROM lc.unit_id THEN
    RAISE EXCEPTION 'This contract is the Sales draft of % for site % (%). Its site cannot be changed here — change the site in the lead and press "Build again".',
      coalesce(lc.lead_code, 'a lead'), lc.name, lc.code;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_draft_keep_site() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_crm_draft_keep_site ON public.client_contracts;
CREATE TRIGGER a0_crm_draft_keep_site BEFORE UPDATE OF unit_id ON public.client_contracts
  FOR EACH ROW EXECUTE FUNCTION public.crm_draft_keep_site();

UPDATE public.client_contracts SET unit_id = 'aa5abb73-4b86-4e7c-aaa5-cdd6f8ce41e2', updated_at = now()
 WHERE id = '2e4fa9a1-66fc-4b83-9dfc-9615d0ffa62a' AND unit_id = '82d60f59-ad57-4675-a1bc-0a0b85c01713';
