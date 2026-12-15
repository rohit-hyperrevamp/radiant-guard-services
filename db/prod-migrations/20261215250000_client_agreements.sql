-- Client agreement register (15-Dec): the legal agreement / work order details per client site, kept apart from
-- the operational contract period (client_contracts.start_date / end_date drive payroll, invoices and registers
-- and are never changed by this register). One site may hold several records (master agreement, schedule,
-- amendment, work order). Remarks are kept exactly as the legal team wrote them. The signed copy itself lives in
-- contract_copies (doc_kind 'agreement'); contract_copy_id links the record to it when it was uploaded.

CREATE TABLE IF NOT EXISTS public.client_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  client_name text,                 -- the client as the agreement list names it
  agreement_status text,            -- ACTIVE / CLOSED / LIVE / IN PROCESS … as written
  document_type text,               -- AGREEMENT / WO / SCHEDULE / AMENDMENT … as written
  inception_date date,              -- date the client started with Radiant (when the list gives a full date)
  inception_text text,              -- inception exactly as written (e.g. "Aug 2008", "2021", "01-02-22/05-11-22")
  valid_from date,
  valid_from_text text,
  valid_to date,
  valid_to_text text,               -- e.g. "NO EXPIRY PERIOD", "Indefinite", "LIVE FOR SCH"
  remarks text,                     -- verbatim
  file_name text,                   -- agreement file name as listed
  source_link text,                 -- where the original file sits (e.g. Google Drive link)
  contract_copy_id uuid REFERENCES public.contract_copies(id) ON DELETE SET NULL,
  source text,                      -- e.g. 'Agreement list · ALL CLIENT LIST row 6'
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_agreements_unit_idx ON public.client_agreements(unit_id);

ALTER TABLE public.client_agreements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_agreements FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_agreements TO authenticated;

-- Read: same people who read contract copies (Contracts view, or Sales with Clients), for sites whose contracts
-- they may see (all, or their own sites).
DROP POLICY IF EXISTS "client agreements read" ON public.client_agreements;
CREATE POLICY "client agreements read" ON public.client_agreements FOR SELECT TO authenticated
USING (
  ((SELECT public.current_user_module_access('contracts', 'view')) OR (SELECT public.current_user_sales_sees_clients()))
  AND ((SELECT public.current_user_sees_all_contracts())
       OR unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids()))))
);
-- Write: whoever may upload the signed agreement (Contracts edit, or Sales edit + Clients).
DROP POLICY IF EXISTS "client agreements insert" ON public.client_agreements;
CREATE POLICY "client agreements insert" ON public.client_agreements FOR INSERT TO authenticated
WITH CHECK ((SELECT public.current_user_can_upload_agreement()));
DROP POLICY IF EXISTS "client agreements update" ON public.client_agreements;
CREATE POLICY "client agreements update" ON public.client_agreements FOR UPDATE TO authenticated
USING ((SELECT public.current_user_can_upload_agreement()))
WITH CHECK ((SELECT public.current_user_can_upload_agreement()));
DROP POLICY IF EXISTS "client agreements delete" ON public.client_agreements;
CREATE POLICY "client agreements delete" ON public.client_agreements FOR DELETE TO authenticated
USING ((SELECT public.current_user_module_access('contracts', 'delete')));
DROP POLICY IF EXISTS staff_data_gate ON public.client_agreements;
CREATE POLICY staff_data_gate ON public.client_agreements AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT public.current_user_is_backoffice())) WITH CHECK ((SELECT public.current_user_is_backoffice()));

DROP TRIGGER IF EXISTS set_updated_at ON public.client_agreements;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.client_agreements
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS zz_audit ON public.client_agreements;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.client_agreements
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('contracts');
