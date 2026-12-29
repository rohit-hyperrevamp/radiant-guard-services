-- Compliance › Monthly Challan and Monthly Compliances (owner 29-Dec).
-- 1. compliance_downloads: history of every PF / ESIC / PT / GST summary (and client file) made for a month.
-- 2. compliance_files: the government files uploaded for the month. An upload is refused until that month's
--    summary has been downloaded. Nothing is erased: a removed or replaced file stays in the history.
-- 3. compliance_client_docs: which documents each client gets, kept for the next months.
CREATE OR REPLACE FUNCTION public.current_user_can_compliance(_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user()
      OR public.current_user_module_access('payroll', _action)
      OR public.current_user_module_access('compliance', _action);
$$;
REVOKE ALL ON FUNCTION public.current_user_can_compliance(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_can_compliance(text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.compliance_downloads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  head text NOT NULL CHECK (head IN ('pf', 'esic', 'pt', 'gst', 'client')),
  format text NOT NULL CHECK (format IN ('xlsx', 'pdf', 'zip')),
  range_from date,
  range_to date,
  unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  clients integer NOT NULL DEFAULT 0,
  people integer NOT NULL DEFAULT 0,
  amount numeric NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compliance_downloads_month ON public.compliance_downloads (month, head, created_at DESC);

CREATE TABLE IF NOT EXISTS public.compliance_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  head text NOT NULL CHECK (head IN ('pf', 'esic', 'pt', 'gst')),
  kind text NOT NULL CHECK (kind IN ('pf_challan', 'pf_ecr', 'pf_trrn', 'esic_challan', 'esic_ecr', 'pt_challan', 'pt_return', 'gst_challan', 'gst_return')),
  -- ESIC branch code, or the state of a PT / GST file; '' = every client.
  scope text NOT NULL DEFAULT '',
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  pages integer NOT NULL DEFAULT 0,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- ECR only: [number, page, x, y, w, h] of every member line, so a client's pages are found at once.
  page_index jsonb,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by uuid,
  CONSTRAINT compliance_files_head_kind CHECK (split_part(kind, '_', 1) = head),
  CONSTRAINT compliance_files_path CHECK (storage_path LIKE to_char(month, 'YYYY-MM') || '/' || head || '/%')
);
CREATE INDEX IF NOT EXISTS compliance_files_month ON public.compliance_files (month, head) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.compliance_client_docs (
  unit_id uuid PRIMARY KEY REFERENCES public.units(id) ON DELETE CASCADE,
  docs text[] NOT NULL,
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.compliance_files_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.compliance_downloads d WHERE d.month = NEW.month AND d.head = NEW.head) THEN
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
DROP TRIGGER IF EXISTS a0_compliance_files_guard ON public.compliance_files;
CREATE TRIGGER a0_compliance_files_guard BEFORE INSERT OR UPDATE ON public.compliance_files
  FOR EACH ROW EXECUTE FUNCTION public.compliance_files_guard();

CREATE OR REPLACE FUNCTION public.compliance_row_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_TABLE_NAME = 'compliance_downloads' THEN
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
    NEW.created_at := now();
  ELSE
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.compliance_row_owner() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_owner ON public.compliance_downloads;
CREATE TRIGGER a0_owner BEFORE INSERT ON public.compliance_downloads FOR EACH ROW EXECUTE FUNCTION public.compliance_row_owner();
DROP TRIGGER IF EXISTS a0_owner ON public.compliance_client_docs;
CREATE TRIGGER a0_owner BEFORE INSERT OR UPDATE ON public.compliance_client_docs FOR EACH ROW EXECUTE FUNCTION public.compliance_row_owner();

DROP TRIGGER IF EXISTS zz_audit ON public.compliance_client_docs;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.compliance_client_docs
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Compliance');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compliance_downloads', 'compliance_files', 'compliance_client_docs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS staff_data_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_data_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.current_user_is_backoffice()))', t);
    EXECUTE format('DROP POLICY IF EXISTS compliance_read ON public.%I', t);
    EXECUTE format('CREATE POLICY compliance_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.current_user_can_compliance(''view'')))', t);
  END LOOP;
END $$;
-- Downloading only needs View (it is a history line); files and ticks need Edit.
DROP POLICY IF EXISTS compliance_insert ON public.compliance_downloads;
CREATE POLICY compliance_insert ON public.compliance_downloads FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_compliance('view')));
DROP POLICY IF EXISTS compliance_insert ON public.compliance_files;
CREATE POLICY compliance_insert ON public.compliance_files FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
DROP POLICY IF EXISTS compliance_update ON public.compliance_files;
CREATE POLICY compliance_update ON public.compliance_files FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_compliance('edit'))) WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
GRANT UPDATE (scope, removed_at, removed_by) ON public.compliance_files TO authenticated;
DROP POLICY IF EXISTS compliance_insert ON public.compliance_client_docs;
CREATE POLICY compliance_insert ON public.compliance_client_docs FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
DROP POLICY IF EXISTS compliance_update ON public.compliance_client_docs;
CREATE POLICY compliance_update ON public.compliance_client_docs FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_can_compliance('edit'))) WITH CHECK ((SELECT public.current_user_can_compliance('edit')));
GRANT UPDATE ON public.compliance_client_docs TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('compliance-files', 'compliance-files', false, 52428800, ARRAY['application/pdf', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "compliance files read" ON storage.objects;
CREATE POLICY "compliance files read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'compliance-files' AND public.current_user_is_backoffice() AND public.current_user_can_compliance('view'));
DROP POLICY IF EXISTS "compliance files upload" ON storage.objects;
CREATE POLICY "compliance files upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'compliance-files' AND public.current_user_is_backoffice() AND public.current_user_can_compliance('edit'));

-- Names for "downloaded by / uploaded by" (login ids only, never contact details).
CREATE OR REPLACE FUNCTION public.compliance_user_names(_ids uuid[])
RETURNS TABLE (id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT DISTINCT ON (u.id) u.id, c.full_name::text
  FROM auth.users u
  JOIN public.candidates c ON c.mobile = replace(split_part(u.email, '@', 1), 'phone-', '')
  WHERE u.id = ANY (_ids) AND public.current_user_can_compliance('view')
  ORDER BY u.id, c.is_enabled DESC, c.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.compliance_user_names(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compliance_user_names(uuid[]) TO authenticated;
