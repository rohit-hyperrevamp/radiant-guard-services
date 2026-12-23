-- State-wise invoice documents (owner 23-Dec): each bundle invoice of a month keeps its real invoice,
-- proof that the client received it, or any other file, each with a note. Files live in the private
-- invoice-payments bucket under bundles/<bundle id>/<period end>/… (read = Invoice view, write = Invoice edit).
CREATE TABLE IF NOT EXISTS public.invoice_bundle_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_id uuid NOT NULL REFERENCES public.invoice_bundles(id) ON DELETE CASCADE,
  period_end date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('attendance', 'real_invoice', 'received_proof', 'other')),
  storage_path text,
  file_name text,
  note text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_bundle_documents_has_content CHECK (storage_path IS NOT NULL OR btrim(note) <> ''),
  CONSTRAINT invoice_bundle_documents_path_ok CHECK (storage_path IS NULL OR storage_path LIKE 'bundles/' || bundle_id::text || '/%')
);
CREATE INDEX IF NOT EXISTS invoice_bundle_documents_bundle_period ON public.invoice_bundle_documents (bundle_id, period_end);

DROP TRIGGER IF EXISTS zz_audit ON public.invoice_bundle_documents;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.invoice_bundle_documents
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');

ALTER TABLE public.invoice_bundle_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoice_bundle_documents_read ON public.invoice_bundle_documents;
CREATE POLICY invoice_bundle_documents_read ON public.invoice_bundle_documents FOR SELECT TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'view'::text)));
DROP POLICY IF EXISTS invoice_bundle_documents_write ON public.invoice_bundle_documents;
CREATE POLICY invoice_bundle_documents_write ON public.invoice_bundle_documents FOR ALL TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)))
  WITH CHECK ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)));

REVOKE ALL ON public.invoice_bundle_documents FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_bundle_documents TO authenticated;
