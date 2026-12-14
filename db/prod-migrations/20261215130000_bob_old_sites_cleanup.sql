-- Owner 15-Dec: Bank of Baroda Kalyani Nagar (CLI1035) and Kharadi (CLI1036) are old site IDs, inactive at the
-- client. They stay inactive with their contracts. Their September final invoices MH-DEC26-27-2900 / 2901
-- (issued 1-Dec, no IRN) duplicated the real ones on the new IDs CLI4624 / CLI4623 (MH-DEC26-27-3191 / 2953,
-- matching Tally SEP26-27BOMA3164 / 3169 and the saved attendance) — removed. The numbers stay in the register
-- marked cancelled so the series keeps its trail.
BEGIN;
CREATE TABLE IF NOT EXISTS public._bak_bob_old_invoices_20261215 AS
  SELECT 'final_invoices' AS t, to_jsonb(f) AS row FROM public.final_invoices f
   WHERE f.id IN ('ff62f7df-fa46-48b3-aba4-510763768833', '29b011a5-dbe1-4917-8546-04aff02f73a6')
  UNION ALL SELECT 'final_invoice_units', to_jsonb(u) FROM public.final_invoice_units u
   WHERE u.final_invoice_id IN ('ff62f7df-fa46-48b3-aba4-510763768833', '29b011a5-dbe1-4917-8546-04aff02f73a6')
  UNION ALL SELECT 'invoice_number_registry', to_jsonb(r) FROM public.invoice_number_registry r
   WHERE r.id IN ('364aca4b-1ffd-46b7-aebf-0564042e464c', '098640f9-2c0f-4336-a9f7-96ea7085006d')
  UNION ALL SELECT 'units', to_jsonb(x) FROM public.units x WHERE x.code IN ('CLI1035', 'CLI1036')
  UNION ALL SELECT 'client_contracts', to_jsonb(c) FROM public.client_contracts c WHERE c.contract_code IN ('CON16501', 'CON16502');
ALTER TABLE public._bak_bob_old_invoices_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_bob_old_invoices_20261215 FROM anon, authenticated;

DELETE FROM public.final_invoice_units WHERE final_invoice_id IN ('ff62f7df-fa46-48b3-aba4-510763768833', '29b011a5-dbe1-4917-8546-04aff02f73a6');
DELETE FROM public.final_invoices WHERE id IN ('ff62f7df-fa46-48b3-aba4-510763768833', '29b011a5-dbe1-4917-8546-04aff02f73a6');
UPDATE public.invoice_number_registry
   SET remarks = 'CANCELLED 15-Dec-2026 — duplicate of MH-DEC26-27-3191 (CLI4624 Kalyani Nagar); old site CLI1035 inactive', updated_at = now()
 WHERE id = '364aca4b-1ffd-46b7-aebf-0564042e464c';
UPDATE public.invoice_number_registry
   SET remarks = 'CANCELLED 15-Dec-2026 — duplicate of MH-DEC26-27-2953 (CLI4623 Kharadi); old site CLI1036 inactive', updated_at = now()
 WHERE id = '098640f9-2c0f-4336-a9f7-96ea7085006d';

UPDATE public.units SET status = 'inactive', updated_at = now() WHERE code IN ('CLI1035', 'CLI1036') AND status <> 'inactive';
UPDATE public.client_contracts SET status = 'inactive', updated_at = now() WHERE contract_code IN ('CON16501', 'CON16502') AND status <> 'inactive';
COMMIT;
