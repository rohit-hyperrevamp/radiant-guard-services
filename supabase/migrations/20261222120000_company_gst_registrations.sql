-- Company GST registrations (owner 22-Dec): Radiant's own GSTINs, one per state, kept on the GST
-- billing branches (the rows invoices already read through resolveGstBillingBranch). Company Settings
-- edits them only through these functions; the default registration is mirrored onto
-- org_settings.company_gstin / company_state / company_state_code, so every reader stays in step.

-- One registration per state (one default is already enforced by branches_one_default_gst_registration).
CREATE UNIQUE INDEX IF NOT EXISTS branches_one_gst_registration_per_state
  ON public.branches (lower(btrim(gst_state_name))) WHERE is_gst_billing_branch;

-- The default registration is the company GSTIN, wherever it is edited (Company Settings or Branches).
CREATE OR REPLACE FUNCTION public.sync_company_gstin_from_default_branch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_gst_default AND NEW.is_gst_billing_branch THEN
    UPDATE public.org_settings
       SET company_gstin = NEW.gstin,
           company_state = NEW.gst_state_name,
           company_state_code = NEW.gst_state_code
     WHERE company_gstin IS DISTINCT FROM NEW.gstin
        OR company_state IS DISTINCT FROM NEW.gst_state_name
        OR company_state_code IS DISTINCT FROM NEW.gst_state_code;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS zz_sync_company_gstin ON public.branches;
CREATE TRIGGER zz_sync_company_gstin
  AFTER INSERT OR UPDATE OF gstin, gst_state_name, gst_state_code, is_gst_default, is_gst_billing_branch
  ON public.branches FOR EACH ROW EXECUTE FUNCTION public.sync_company_gstin_from_default_branch();

CREATE OR REPLACE FUNCTION public.company_gst_registration_save(
  _branch_id uuid,
  _gstin text,
  _state_name text,
  _registered_address text DEFAULT NULL,
  _corporate_address text DEFAULT NULL,
  _is_default boolean DEFAULT false
) RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  g text := upper(btrim(coalesce(_gstin, '')));
  st text := btrim(coalesce(_state_name, ''));
  pan text;
  had_default boolean;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Only admins can change the company GST registrations.' USING ERRCODE = '42501';
  END IF;
  IF g !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'GSTIN % is not a valid GST number (15 characters, e.g. 27AAECR2832A1ZT).', g;
  END IF;
  IF st = '' THEN RAISE EXCEPTION 'Choose the state of this GST number.'; END IF;
  SELECT upper(btrim(s.pan)) INTO pan FROM public.org_settings s LIMIT 1;
  IF coalesce(pan, '') <> '' AND substr(g, 3, 10) <> pan THEN
    RAISE EXCEPTION 'GSTIN % does not carry the company PAN %.', g, pan;
  END IF;
  IF EXISTS (SELECT 1 FROM public.branches b WHERE b.is_gst_billing_branch AND b.id <> _branch_id
             AND lower(btrim(b.gst_state_name)) = lower(st)) THEN
    RAISE EXCEPTION 'There is already a GST number for %.', st;
  END IF;
  SELECT is_gst_default INTO had_default FROM public.branches WHERE id = _branch_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Branch not found.'; END IF;
  IF had_default AND NOT _is_default THEN
    RAISE EXCEPTION 'Choose another default GST number first — one registration is always the default.';
  END IF;
  IF _is_default THEN
    UPDATE public.branches SET is_gst_default = false WHERE is_gst_default AND id <> _branch_id;
  END IF;
  UPDATE public.branches
     SET gstin = g,
         gst_state_name = st,
         gst_state_code = substr(g, 1, 2),
         registered_address = nullif(btrim(coalesce(_registered_address, '')), ''),
         corporate_address = nullif(btrim(coalesce(_corporate_address, '')), ''),
         is_gst_billing_branch = true,
         is_gst_default = _is_default OR NOT EXISTS (SELECT 1 FROM public.branches x WHERE x.is_gst_default AND x.id <> _branch_id)
   WHERE id = _branch_id;
END $function$;

CREATE OR REPLACE FUNCTION public.company_gst_registration_remove(_branch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Only admins can change the company GST registrations.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.branches WHERE id = _branch_id AND is_gst_default) THEN
    RAISE EXCEPTION 'This is the default GST number — make another one the default first.';
  END IF;
  -- The branch stays; it simply stops billing under its own GSTIN (invoices fall back to the default).
  UPDATE public.branches SET is_gst_billing_branch = false WHERE id = _branch_id;
END $function$;

REVOKE ALL ON FUNCTION public.company_gst_registration_save(uuid, text, text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.company_gst_registration_remove(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_company_gstin_from_default_branch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.company_gst_registration_save(uuid, text, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.company_gst_registration_remove(uuid) TO authenticated;
