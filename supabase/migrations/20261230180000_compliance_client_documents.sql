-- Compliance › Monthly Compliances: every document of a client's monthly pack (owner 30-Dec).
-- 1. compliance_register_edits: what the team typed on a generated register, per client, month and document.
--    Heading edits are carried into later months by the page; row edits belong to their own month.
-- 2. compliance_client_status: checked (stamp allowed) and sent to client, per client and month.
-- 3. compliance_files also holds a client's own papers (bank payment proof, joiner forms, other).
-- 4. compliance_stamp: the company stamp and signature printed on checked registers (admins only).

CREATE TABLE IF NOT EXISTS public.compliance_register_edits (
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  doc text NOT NULL CHECK (doc ~ '^[a-z_]{2,40}$'),
  edits jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(edits) = 'object' AND pg_column_size(edits) < 400000),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (unit_id, month, doc)
);

CREATE TABLE IF NOT EXISTS public.compliance_client_status (
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  checked_at timestamptz,
  checked_by uuid,
  -- The figures that were checked; the stamp is left off when they have changed since.
  checked_figures text NOT NULL DEFAULT '',
  sent_at timestamptz,
  sent_by uuid,
  sent_via text NOT NULL DEFAULT '',
  sent_to text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (unit_id, month)
);

CREATE TABLE IF NOT EXISTS public.compliance_stamp (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_path text NOT NULL UNIQUE CHECK (storage_path LIKE 'stamp/%'),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.compliance_files ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES public.units(id) ON DELETE RESTRICT;
ALTER TABLE public.compliance_files DROP CONSTRAINT IF EXISTS compliance_files_head_check;
ALTER TABLE public.compliance_files ADD CONSTRAINT compliance_files_head_check CHECK (head IN ('pf', 'esic', 'pt', 'gst', 'client'));
ALTER TABLE public.compliance_files DROP CONSTRAINT IF EXISTS compliance_files_kind_check;
ALTER TABLE public.compliance_files ADD CONSTRAINT compliance_files_kind_check CHECK (kind IN ('pf_challan', 'pf_ecr', 'pf_trrn', 'esic_challan', 'esic_ecr', 'pt_challan', 'pt_return', 'gst_challan', 'gst_return', 'client_payment', 'client_joiners', 'client_other'));
ALTER TABLE public.compliance_files DROP CONSTRAINT IF EXISTS compliance_files_client;
ALTER TABLE public.compliance_files ADD CONSTRAINT compliance_files_client CHECK ((head = 'client') = (unit_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS compliance_files_unit ON public.compliance_files (unit_id, month) WHERE unit_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.compliance_files_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A client's own papers do not depend on a government summary.
    IF NEW.head <> 'client' AND NOT EXISTS (SELECT 1 FROM public.compliance_downloads d WHERE d.month = NEW.month AND d.head = NEW.head) THEN
      RAISE EXCEPTION 'Download the % summary for this month first, then upload the government files.', upper(NEW.head)
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
    NEW.created_at := now();
    NEW.removed_at := NULL;
    NEW.removed_by := NULL;
    RETURN NEW;
  END IF;
  -- After upload only two things may change: remove (once), and the branch / state the file belongs to.
  IF (to_jsonb(NEW) - 'scope' - 'removed_at' - 'removed_by') IS DISTINCT FROM (to_jsonb(OLD) - 'scope' - 'removed_at' - 'removed_by') THEN
    RAISE EXCEPTION 'An uploaded file cannot be changed. Remove it and upload the right one.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This file was already removed.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := now();
    NEW.removed_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.compliance_files_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a0_owner ON public.compliance_register_edits;
CREATE TRIGGER a0_owner BEFORE INSERT OR UPDATE ON public.compliance_register_edits FOR EACH ROW EXECUTE FUNCTION public.compliance_row_owner();
CREATE OR REPLACE FUNCTION public.compliance_stamp_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.compliance_stamp_owner() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_owner ON public.compliance_stamp;
CREATE TRIGGER a0_owner BEFORE INSERT ON public.compliance_stamp FOR EACH ROW EXECUTE FUNCTION public.compliance_stamp_owner();

-- A register changed after "Checked" has to be checked again.
CREATE OR REPLACE FUNCTION public.compliance_edit_unchecks()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.edits IS DISTINCT FROM OLD.edits THEN
    UPDATE public.compliance_client_status
       SET checked_at = NULL, checked_by = NULL, checked_figures = '', updated_at = now()
     WHERE unit_id = NEW.unit_id AND month = NEW.month AND checked_at IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.compliance_edit_unchecks() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS b0_uncheck ON public.compliance_register_edits;
CREATE TRIGGER b0_uncheck AFTER INSERT OR UPDATE ON public.compliance_register_edits FOR EACH ROW EXECUTE FUNCTION public.compliance_edit_unchecks();

CREATE OR REPLACE FUNCTION public.compliance_client_mark(_unit uuid, _month date, _action text, _figures text DEFAULT '', _via text DEFAULT '', _to text DEFAULT '')
RETURNS public.compliance_client_status LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.compliance_client_status;
BEGIN
  IF NOT (public.current_user_is_backoffice() AND public.current_user_can_compliance('edit')) THEN
    RAISE EXCEPTION 'Marking a client file needs edit access to Compliance.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _action NOT IN ('check', 'uncheck', 'sent', 'unsent') THEN
    RAISE EXCEPTION 'Unknown action';
  END IF;
  IF _action = 'sent' AND NOT EXISTS (SELECT 1 FROM public.compliance_downloads d WHERE d.month = _month AND d.head = 'client' AND d.unit_id = _unit) THEN
    RAISE EXCEPTION 'Download the file first, then mark it as sent.' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.compliance_client_status (unit_id, month) VALUES (_unit, _month) ON CONFLICT DO NOTHING;
  UPDATE public.compliance_client_status s SET
    checked_at = CASE _action WHEN 'check' THEN now() WHEN 'uncheck' THEN NULL ELSE s.checked_at END,
    checked_by = CASE _action WHEN 'check' THEN auth.uid() WHEN 'uncheck' THEN NULL ELSE s.checked_by END,
    checked_figures = CASE _action WHEN 'check' THEN left(COALESCE(_figures, ''), 200) WHEN 'uncheck' THEN '' ELSE s.checked_figures END,
    sent_at = CASE _action WHEN 'sent' THEN now() WHEN 'unsent' THEN NULL ELSE s.sent_at END,
    sent_by = CASE _action WHEN 'sent' THEN auth.uid() WHEN 'unsent' THEN NULL ELSE s.sent_by END,
    sent_via = CASE _action WHEN 'sent' THEN left(COALESCE(_via, ''), 40) WHEN 'unsent' THEN '' ELSE s.sent_via END,
    sent_to = CASE _action WHEN 'sent' THEN left(btrim(COALESCE(_to, '')), 200) WHEN 'unsent' THEN '' ELSE s.sent_to END,
    updated_at = now()
  WHERE s.unit_id = _unit AND s.month = _month RETURNING * INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.compliance_client_mark(uuid, date, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compliance_client_mark(uuid, date, text, text, text, text) TO authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compliance_register_edits', 'compliance_client_status', 'compliance_stamp'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS staff_data_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_data_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.current_user_is_backoffice()))', t);
    EXECUTE format('DROP POLICY IF EXISTS compliance_read ON public.%I', t);
    EXECUTE format('CREATE POLICY compliance_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.current_user_can_compliance(''view'')))', t);
    EXECUTE format('DROP TRIGGER IF EXISTS zz_audit ON public.%I', t);
  END LOOP;
END $$;
GRANT INSERT, UPDATE ON public.compliance_register_edits TO authenticated;
DROP POLICY IF EXISTS compliance_insert ON public.compliance_register_edits;
CREATE POLICY compliance_insert ON public.compliance_register_edits FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
DROP POLICY IF EXISTS compliance_update ON public.compliance_register_edits;
CREATE POLICY compliance_update ON public.compliance_register_edits FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_compliance('edit'))) WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
GRANT INSERT ON public.compliance_stamp TO authenticated;
DROP POLICY IF EXISTS compliance_insert ON public.compliance_stamp;
CREATE POLICY compliance_insert ON public.compliance_stamp FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin_user()));
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.compliance_register_edits FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Compliance');
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.compliance_client_status FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Compliance');
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.compliance_stamp FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Compliance');

-- Only admins may place a stamp picture; everything else follows the existing upload rule.
DROP POLICY IF EXISTS "compliance stamp upload" ON storage.objects;
CREATE POLICY "compliance stamp upload" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'compliance-files' OR name NOT LIKE 'stamp/%' OR public.is_admin_user());

NOTIFY pgrst, 'reload schema';
