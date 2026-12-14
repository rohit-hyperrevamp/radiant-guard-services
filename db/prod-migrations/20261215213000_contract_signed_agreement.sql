-- Signed agreement (owner 15-Dec): besides the contract copy / rate card, every client contract can hold the
-- agreement our team sent and the client signed. Same table (contract_copies.doc_kind) and private bucket;
-- Contracts editors and Sales (edit) may upload agreements (path agreements/<contract>/…). Shown on the
-- contract (Client Contracts), the Sales client page and the prospect once its contract draft exists.
ALTER TABLE public.contract_copies ADD COLUMN IF NOT EXISTS doc_kind text NOT NULL DEFAULT 'contract';
ALTER TABLE public.contract_copies ADD COLUMN IF NOT EXISTS signed_on date;
DO $$ BEGIN
  ALTER TABLE public.contract_copies ADD CONSTRAINT contract_copies_doc_kind CHECK (doc_kind IN ('contract','agreement'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.contract_copies ALTER COLUMN created_by SET DEFAULT auth.uid();

CREATE OR REPLACE FUNCTION public.current_user_can_upload_agreement() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(public.current_user_module_access('contracts', 'edit'), false)
      OR (coalesce(public.current_user_module_access('sales_marketing', 'edit'), false) AND public.current_user_sales_sees_clients());
$$;
REVOKE ALL ON FUNCTION public.current_user_can_upload_agreement() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_upload_agreement() TO authenticated;

DROP POLICY IF EXISTS "contract agreements write" ON public.contract_copies;
CREATE POLICY "contract agreements write" ON public.contract_copies FOR INSERT TO authenticated
  WITH CHECK (doc_kind = 'agreement' AND storage_path LIKE 'agreements/%' AND (SELECT public.current_user_can_upload_agreement())
              AND EXISTS (SELECT 1 FROM public.client_contracts cc WHERE cc.id = contract_copies.contract_id));
DROP POLICY IF EXISTS "contract agreements files write" ON storage.objects;
CREATE POLICY "contract agreements files write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'contract-copies' AND name LIKE 'agreements/%' AND (SELECT public.current_user_can_upload_agreement()));
-- Sales users who can see clients read contract documents only for contracts they can see (existing read policy
-- already covers current_user_sales_sees_clients()).
