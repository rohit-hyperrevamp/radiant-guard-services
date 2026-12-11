-- Employee self-service documents with HR review, item by item.
--  * An employee uploads a missing file or types a missing detail (Aadhaar no., bank, address…) from the phone.
--  * Each item waits for review; a reviewer (Access Control employees::document_review → Approve) verifies or
--    rejects it with a note. Rejected files stop counting as received, so the item is asked for again.
--  * The employee sees every item's state (under review / verified / re-upload + note) on their dashboard.
--  * Verified details are written to the employee record (changing an existing value still goes through the
--    sensitive-change approval, guard_sensitive_employee_fields).
BEGIN;

-- 1 ── files: review state ------------------------------------------------------------------------
ALTER TABLE public.employee_document_receipts
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'submitted',
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
DO $$ BEGIN
  ALTER TABLE public.employee_document_receipts ADD CONSTRAINT employee_document_receipts_review_status_chk
    CHECK (review_status IN ('submitted','verified','rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Files HR uploaded before review existed are accepted; the employee's own upload waits for review.
UPDATE public.employee_document_receipts r SET review_status = 'verified', reviewed_at = r.created_at
WHERE r.reviewed_at IS NULL AND (r.candidate_id IS NULL OR r.uploaded_by IS DISTINCT FROM public.get_user_id_by_candidate_id(r.candidate_id));

-- Who reviews: Access Control, never a fixed role list.
CREATE OR REPLACE FUNCTION public.current_user_can_review_documents() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_admin_user() OR coalesce(public.current_user_explicit_permission('employees','document_review','approve'), false);
$$;
GRANT EXECUTE ON FUNCTION public.current_user_can_review_documents() TO authenticated;

INSERT INTO public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'employees', 'document_review', ok, ok, false, ok
FROM (SELECT key, key IN ('hr','leadership','admin','super_admin') ok FROM public.roles) r
WHERE EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_key = r.key AND p.module_key = 'employees')
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;

-- Reviewers to notify (role grants + named overrides that allow it).
CREATE OR REPLACE FUNCTION public.document_reviewer_user_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT DISTINCT public.get_user_id_by_candidate_id(c.id)
  FROM public.candidates c
  WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
    AND coalesce(
      (SELECT o.can_approve FROM public.access_overrides o WHERE o.scope_type = 'employee' AND o.scope_id = c.id
         AND o.module_key = 'employees' AND o.sub_module_key = 'document_review' LIMIT 1),
      (SELECT p.can_approve FROM public.role_permissions p WHERE p.role_key = c.role_key
         AND p.module_key = 'employees' AND p.sub_module_key = 'document_review'),
      c.role_key IN ('admin','super_admin'))
    AND public.get_user_id_by_candidate_id(c.id) IS NOT NULL;
$$;

-- Employee's own uploads wait for review; uploads by HR count as verified.
CREATE OR REPLACE FUNCTION public.document_receipts_review_defaults() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); u uuid; nm text;
BEGIN
  IF NEW.candidate_id IS NOT NULL AND NEW.candidate_id = me THEN
    NEW.review_status := 'submitted'; NEW.review_note := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL;
    SELECT full_name INTO nm FROM public.candidates WHERE id = me;
    FOR u IN SELECT public.document_reviewer_user_ids() LOOP
      IF u IS DISTINCT FROM auth.uid() AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u
           AND n.type = 'document_submitted' AND n.entity_id = me::text AND n.read_at IS NULL) THEN
        PERFORM public.rec_notify(u, 'document_submitted', 'Documents to verify · ' || coalesce(nm, 'employee'),
          coalesce(nm, 'An employee') || ' sent documents or details for verification.', '/admin/hr/recruitment/documents', me);
      END IF;
    END LOOP;
  ELSE
    NEW.review_status := 'verified'; NEW.reviewed_by := me; NEW.reviewed_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_document_receipts_review_defaults ON public.employee_document_receipts;
CREATE TRIGGER a0_document_receipts_review_defaults BEFORE INSERT ON public.employee_document_receipts
  FOR EACH ROW EXECUTE FUNCTION public.document_receipts_review_defaults();

-- Rejected files are not evidence: patch the one shared classifier.
DO $$
DECLARE src text; n0 text;
BEGIN
  SELECT pg_get_functiondef('public._document_followup_pending_rows'::regproc) INTO src;
  IF position('review_status' in src) = 0 THEN
    n0 := src;
    src := replace(src, 'from employee_document_receipts rc where rc.rec_candidate_id is not null',
                        'from employee_document_receipts rc where rc.rec_candidate_id is not null and rc.review_status <> ''rejected''');
    src := replace(src, 'from employee_document_receipts rc where rc.candidate_id is not null',
                        'from employee_document_receipts rc where rc.candidate_id is not null and rc.review_status <> ''rejected''');
    src := replace(src, 'r.letter_copy_id=d.id and r.candidate_id=c.id',
                        'r.letter_copy_id=d.id and r.candidate_id=c.id and r.review_status <> ''rejected''');
    IF (length(src) - length(n0)) <> 3 * length(' and rc.review_status <> ''rejected''') - 1 THEN
      RAISE EXCEPTION 'document classifier patch did not apply cleanly (%)', length(src) - length(n0);
    END IF;
    EXECUTE src;
  END IF;
END $$;

-- 2 ── details typed by the employee ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_detail_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  field_key text NOT NULL CHECK (field_key IN ('aadhaar_number','pan_number','bank_account','bank_ifsc','bank_name',
    'date_of_birth','present_address','permanent_address','emergency_contact')),
  value text NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','rejected','replaced')),
  review_note text,
  submitted_by uuid DEFAULT auth.uid(),
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS employee_detail_submissions_person_idx ON public.employee_detail_submissions(candidate_id, field_key, created_at DESC);
CREATE INDEX IF NOT EXISTS employee_detail_submissions_open_idx ON public.employee_detail_submissions(created_at) WHERE status = 'submitted';
ALTER TABLE public.employee_detail_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS detail_submissions_self_read ON public.employee_detail_submissions;
CREATE POLICY detail_submissions_self_read ON public.employee_detail_submissions FOR SELECT TO authenticated
  USING (candidate_id = (SELECT public.current_user_candidate_id()) OR (SELECT public.current_user_can_review_documents()));
-- Writes only through doc_submit_detail / doc_review (no insert/update policies).
DROP TRIGGER IF EXISTS zz_audit ON public.employee_detail_submissions;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.employee_detail_submissions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('employees');

CREATE OR REPLACE FUNCTION public.doc_submit_detail(_field text, _value text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); v text := trim(coalesce(_value,'')); d date; id_ uuid; u uuid; nm text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in again to send your details'; END IF;
  CASE _field
    WHEN 'aadhaar_number' THEN v := regexp_replace(v,'\D','','g'); IF v !~ '^[2-9][0-9]{11}$' THEN RAISE EXCEPTION 'Aadhaar number must be 12 digits'; END IF;
    WHEN 'pan_number' THEN v := upper(replace(v,' ','')); IF v !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN RAISE EXCEPTION 'PAN looks like ABCDE1234F'; END IF;
    WHEN 'bank_account' THEN v := regexp_replace(v,'\s','','g'); IF v !~ '^[0-9]{6,18}$' THEN RAISE EXCEPTION 'Bank account number must be 6–18 digits'; END IF;
    WHEN 'bank_ifsc' THEN v := upper(replace(v,' ','')); IF v !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'IFSC looks like SBIN0001234'; END IF;
    WHEN 'emergency_contact' THEN v := right(regexp_replace(v,'\D','','g'), 10); IF v !~ '^[6-9][0-9]{9}$' THEN RAISE EXCEPTION 'Give a 10-digit mobile number'; END IF;
    WHEN 'date_of_birth' THEN
      BEGIN d := v::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Give the date of birth'; END;
      IF d > (current_date - interval '18 years')::date OR d < (current_date - interval '75 years')::date THEN RAISE EXCEPTION 'Check the date of birth'; END IF;
      v := d::text;
    WHEN 'bank_name' THEN IF length(v) < 3 THEN RAISE EXCEPTION 'Give the bank name'; END IF;
    WHEN 'present_address', 'permanent_address' THEN IF length(v) < 10 THEN RAISE EXCEPTION 'Give the full address with city and PIN code'; END IF;
    ELSE RAISE EXCEPTION 'This detail cannot be sent from here';
  END CASE;
  UPDATE public.employee_detail_submissions SET status = 'replaced' WHERE candidate_id = me AND field_key = _field AND status = 'submitted';
  INSERT INTO public.employee_detail_submissions(candidate_id, field_key, value) VALUES (me, _field, v) RETURNING id INTO id_;
  SELECT full_name INTO nm FROM public.candidates WHERE id = me;
  FOR u IN SELECT public.document_reviewer_user_ids() LOOP
    IF u IS DISTINCT FROM auth.uid() AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u
         AND n.type = 'document_submitted' AND n.entity_id = me::text AND n.read_at IS NULL) THEN
      PERFORM public.rec_notify(u, 'document_submitted', 'Documents to verify · ' || coalesce(nm, 'employee'),
        coalesce(nm, 'An employee') || ' sent documents or details for verification.', '/admin/hr/recruitment/documents', me);
    END IF;
  END LOOP;
  RETURN id_;
END $$;
GRANT EXECUTE ON FUNCTION public.doc_submit_detail(text, text) TO authenticated;

-- 3 ── review queue + decision --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.document_review_items()
RETURNS TABLE(kind text, id uuid, candidate_id uuid, full_name text, code text, item_key text, value text,
              file_path text, file_name text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT * FROM (
    SELECT 'file'::text, r.id, r.candidate_id, c.full_name, c.employee_code, r.document_key, NULL::text, r.file_path, r.file_name, r.created_at
    FROM public.employee_document_receipts r JOIN public.candidates c ON c.id = r.candidate_id
    WHERE r.review_status = 'submitted'
    UNION ALL
    SELECT 'detail', s.id, s.candidate_id, c.full_name, c.employee_code, s.field_key, s.value, NULL, NULL, s.created_at
    FROM public.employee_detail_submissions s JOIN public.candidates c ON c.id = s.candidate_id
    WHERE s.status = 'submitted') q
  WHERE public.current_user_can_review_documents()
  ORDER BY 10 ASC;
$$;
GRANT EXECUTE ON FUNCTION public.document_review_items() TO authenticated;

CREATE OR REPLACE FUNCTION public.doc_review(_kind text, _id uuid, _accept boolean, _note text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); r public.employee_document_receipts; s public.employee_detail_submissions;
        who uuid; label text; col text; msg text;
BEGIN
  IF NOT public.current_user_can_review_documents() THEN RAISE EXCEPTION 'You cannot verify documents (Access Control → Employees → Verify documents)'; END IF;
  IF NOT _accept AND coalesce(trim(_note),'') = '' THEN RAISE EXCEPTION 'Write what is wrong so the employee can fix it'; END IF;
  IF _kind = 'file' THEN
    SELECT * INTO r FROM public.employee_document_receipts WHERE id = _id FOR UPDATE;
    IF r.id IS NULL OR r.review_status <> 'submitted' THEN RAISE EXCEPTION 'Already reviewed'; END IF;
    IF r.candidate_id = me THEN RAISE EXCEPTION 'Someone else has to verify your own documents'; END IF;
    UPDATE public.employee_document_receipts SET review_status = CASE WHEN _accept THEN 'verified' ELSE 'rejected' END,
      review_note = nullif(trim(_note),''), reviewed_by = me, reviewed_at = now() WHERE id = _id;
    who := r.candidate_id; label := r.document_key;
  ELSIF _kind = 'detail' THEN
    SELECT * INTO s FROM public.employee_detail_submissions WHERE id = _id FOR UPDATE;
    IF s.id IS NULL OR s.status <> 'submitted' THEN RAISE EXCEPTION 'Already reviewed'; END IF;
    IF s.candidate_id = me THEN RAISE EXCEPTION 'Someone else has to verify your own details'; END IF;
    IF _accept THEN
      col := CASE s.field_key WHEN 'aadhaar_number' THEN 'aadhaar_number' WHEN 'pan_number' THEN 'pan_number'
        WHEN 'bank_account' THEN 'bank_account_number' WHEN 'bank_ifsc' THEN 'bank_ifsc' WHEN 'bank_name' THEN 'bank_name'
        WHEN 'date_of_birth' THEN 'date_of_birth' WHEN 'present_address' THEN 'present_address1'
        WHEN 'permanent_address' THEN 'permanent_address1' WHEN 'emergency_contact' THEN 'emergency_contact_mobile' END;
      BEGIN
        IF col = 'date_of_birth' THEN
          UPDATE public.candidates SET date_of_birth = s.value::date WHERE id = s.candidate_id;
        ELSE
          EXECUTE format('UPDATE public.candidates SET %I = $1 WHERE id = $2', col) USING s.value, s.candidate_id;
        END IF;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'This % is already on another employee''s record — reject it with a note', replace(s.field_key, '_', ' ');
      END;
    END IF;
    UPDATE public.employee_detail_submissions SET status = CASE WHEN _accept THEN 'verified' ELSE 'rejected' END,
      review_note = nullif(trim(_note),''), reviewed_by = me, reviewed_at = now() WHERE id = _id;
    who := s.candidate_id; label := s.field_key;
  ELSE RAISE EXCEPTION 'Unknown item';
  END IF;
  label := initcap(replace(replace(label, 'signed_', 'signed '), '_', ' '));
  msg := CASE WHEN _accept THEN label || ' is verified.' ELSE label || ' needs to be sent again: ' || trim(_note) END;
  PERFORM public.rec_notify(public.get_user_id_by_candidate_id(who), 'document_review',
    CASE WHEN _accept THEN 'Verified · ' ELSE 'Please re-send · ' END || label, msg, '/admin/profile', who);
  RETURN CASE WHEN _accept THEN 'verified' ELSE 'rejected' END;
END $$;
GRANT EXECUTE ON FUNCTION public.doc_review(text, uuid, boolean, text) TO authenticated;

-- 4 ── the employee's own checklist: what is needed, what is under review, verified, or to re-send ------
CREATE OR REPLACE FUNCTION public.my_document_items() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH me AS (SELECT public.current_user_candidate_id() id)
  SELECT jsonb_build_object(
    'files', coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
        SELECT DISTINCT ON (r.document_key) r.document_key AS key, r.review_status AS status, r.review_note AS note,
               r.created_at, r.reviewed_at, r.file_name
        FROM public.employee_document_receipts r, me WHERE r.candidate_id = me.id
        ORDER BY r.document_key, r.created_at DESC) x), '[]'::jsonb),
    'details', coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
        SELECT DISTINCT ON (s.field_key) s.field_key AS key, s.status, s.review_note AS note, s.created_at, s.reviewed_at
        FROM public.employee_detail_submissions s, me WHERE s.candidate_id = me.id AND s.status <> 'replaced'
        ORDER BY s.field_key, s.created_at DESC) x), '[]'::jsonb));
$$;
GRANT EXECUTE ON FUNCTION public.my_document_items() TO authenticated;

-- 5 ── reviewers see "N items to verify" in the pending tracker --------------------------------------
DO $$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef('public.pending_overview'::regproc) INTO src;
  IF position('document_review_items' in src) = 0 THEN
    IF position('ORDER BY 8 ASC;' in src) = 0 THEN RAISE EXCEPTION 'pending_overview shape changed'; END IF;
    src := replace(src, 'ORDER BY 8 ASC;', $r$UNION ALL
  SELECT 'documents'::text, '00000000-0000-0000-0000-000000000000'::uuid,
    q.n || CASE WHEN q.n = 1 THEN ' document or detail to verify' ELSE ' documents or details to verify' END,
    'Employee documents', 'Verify'::text, ARRAY[]::text[], 0, q.oldest, '/admin/hr/recruitment/documents'::text,
    true, false, false, NULL::timestamptz
  FROM (SELECT count(*)::int n, min(d.created_at) oldest FROM public.document_review_items() d) q
  WHERE q.n > 0
  ORDER BY 8 ASC;$r$);
    EXECUTE src;
  END IF;
END $$;

COMMIT;
