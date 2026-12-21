-- Invoice bundles (owner 22-Dec): a saved set of client sites billed on ONE invoice each month —
-- e.g. BFL "Maharashtra · Permanent · SGL" under BFL's GSTIN 27AABCB1518L1ZS. The invoice register
-- shows Sites | Bundles; a bundle shows how many of its sites are invoiced / ready / pending and
-- generates one final invoice for all of them through the normal generate_final_invoice (one number,
-- final_invoice_units links every site, so locks, reopen, payments and registers keep working).
-- A site belongs to at most one bundle; sites with no bundle keep one invoice per site.

CREATE TABLE IF NOT EXISTS public.invoice_bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  party_name text NOT NULL DEFAULT '',
  party_address text NOT NULL DEFAULT '',
  client_gstin text,
  billing_state text NOT NULL,
  deployment text CHECK (deployment IN ('permanent', 'temporary')),
  location_category text,
  client_token text,
  notes text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_bundles_gstin_ok CHECK (client_gstin IS NULL OR client_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
);

CREATE TABLE IF NOT EXISTS public.invoice_bundle_units (
  unit_id uuid PRIMARY KEY REFERENCES public.units(id) ON DELETE CASCADE,
  bundle_id uuid NOT NULL REFERENCES public.invoice_bundles(id) ON DELETE CASCADE,
  note text NOT NULL DEFAULT '',
  added_by uuid DEFAULT auth.uid(),
  added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_bundle_units_bundle ON public.invoice_bundle_units (bundle_id);

-- One invoice never spans states: a site joins only a bundle of its own billing state.
CREATE OR REPLACE FUNCTION public.invoice_bundle_unit_state_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE bs text; us text; nm text;
BEGIN
  SELECT b.billing_state INTO bs FROM public.invoice_bundles b WHERE b.id = NEW.bundle_id;
  SELECT coalesce(u.billing_state, ''), coalesce(u.code || ' ' || u.name, u.name) INTO us, nm FROM public.units u WHERE u.id = NEW.unit_id;
  IF lower(btrim(coalesce(us, ''))) <> lower(btrim(coalesce(bs, ''))) THEN
    RAISE EXCEPTION '% bills in % — it cannot join a % bundle (one invoice never spans states).', nm, coalesce(nullif(us, ''), 'no state'), bs;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS a0_invoice_bundle_unit_state ON public.invoice_bundle_units;
CREATE TRIGGER a0_invoice_bundle_unit_state BEFORE INSERT OR UPDATE ON public.invoice_bundle_units
  FOR EACH ROW EXECUTE FUNCTION public.invoice_bundle_unit_state_check();

DROP TRIGGER IF EXISTS set_invoice_bundles_updated_at ON public.invoice_bundles;
CREATE TRIGGER set_invoice_bundles_updated_at BEFORE UPDATE ON public.invoice_bundles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS zz_audit ON public.invoice_bundles;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.invoice_bundles
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');
DROP TRIGGER IF EXISTS zz_audit ON public.invoice_bundle_units;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.invoice_bundle_units
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Invoice');

ALTER TABLE public.invoice_bundles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_bundle_units ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoice_bundles_read ON public.invoice_bundles;
CREATE POLICY invoice_bundles_read ON public.invoice_bundles FOR SELECT TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'view'::text)));
DROP POLICY IF EXISTS invoice_bundles_write ON public.invoice_bundles;
CREATE POLICY invoice_bundles_write ON public.invoice_bundles FOR ALL TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)))
  WITH CHECK ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)));
DROP POLICY IF EXISTS invoice_bundle_units_read ON public.invoice_bundle_units;
CREATE POLICY invoice_bundle_units_read ON public.invoice_bundle_units FOR SELECT TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'view'::text)));
DROP POLICY IF EXISTS invoice_bundle_units_write ON public.invoice_bundle_units;
CREATE POLICY invoice_bundle_units_write ON public.invoice_bundle_units FOR ALL TO authenticated
  USING ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)))
  WITH CHECK ((SELECT public.current_user_module_access('invoice'::text, 'edit'::text)));

REVOKE ALL ON public.invoice_bundles, public.invoice_bundle_units FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_bundles, public.invoice_bundle_units TO authenticated;
REVOKE ALL ON FUNCTION public.invoice_bundle_unit_state_check() FROM PUBLIC, anon, authenticated;
