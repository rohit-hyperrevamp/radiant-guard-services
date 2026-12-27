-- People, joining to leaving: faults found by running the whole journey (28-Dec-2026). Safe to run twice.

-- 1. An offer without a reporting manager could never be approved: the notice loop turned '' into a uuid
--    while the query was planned, before its own WHERE could skip it.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.rec_onboard_do(uuid)'::regprocedure);
  n := replace(d, $a$select (o->>'reports_to')::uuid x where nullif(o->>'reports_to','') is not null$a$,
                  $b$select nullif(o->>'reports_to','')::uuid x where nullif(o->>'reports_to','') is not null$b$);
  IF n <> d THEN EXECUTE n; END IF;
END $do$;

-- 2. A draft or sent-back joiner could be switched straight to "approved" by the person who added them
--    (one policy let them see the draft, another accepted the new status), skipping both approval steps.
CREATE OR REPLACE FUNCTION public.candidates_no_skip_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(current_setting('app.approval_engine', true), '') = 'on' OR public.is_admin_user() THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Send this joiner for approval first.' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.candidates_no_skip_approval() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS a0_candidates_no_skip_approval ON public.candidates;
CREATE TRIGGER a0_candidates_no_skip_approval BEFORE UPDATE OF status ON public.candidates FOR EACH ROW
  WHEN (OLD.status IN ('draft', 'rejected') AND NEW.status IN ('approved', 'active'))
  EXECUTE FUNCTION public.candidates_no_skip_approval();

-- 3. "Documents or details to send" also counted the details already sent and waiting with HR.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  IF position('waiting with HR' in d) = 0 THEN
    n := replace(d, $a$    missing_keys := ARRAY(SELECT k FROM unnest(missing_keys) k WHERE NOT k = ANY (rejected_keys));$a$,
$b$    missing_keys := ARRAY(SELECT k FROM unnest(missing_keys) k WHERE NOT k = ANY (rejected_keys)
      AND NOT EXISTS (SELECT 1 FROM public.employee_detail_submissions s  -- waiting with HR
                       WHERE s.candidate_id = me AND s.field_key = k AND s.status = 'submitted'));$b$);
    IF n = d THEN RAISE EXCEPTION 'my_pending_items has changed: update this migration'; END IF;
    EXECUTE n;
  END IF;
END $do$;

-- 4. HR may remove the copies of an ID card or Form VII made from an older layout (letters that were issued stay).
DROP POLICY IF EXISTS "People ops remove old card and form copies" ON public.employee_signed_documents;
CREATE POLICY "People ops remove old card and form copies" ON public.employee_signed_documents FOR DELETE TO authenticated
  USING (public.current_user_is_people_ops() AND doc_type IN ('id_card', 'form_vii') AND issued_at IS NULL);

-- 5. The next employee ID was the highest ID the approving person could see: someone who sees only their own
--    sites handed out an ID another employee already has. It is now read over everyone.
ALTER FUNCTION public.set_employee_code() SECURITY DEFINER;
ALTER FUNCTION public.set_employee_code() SET search_path = public;

-- 6. A field officer could never finish an exit: the database refuses to save a row the officer may not read
--    afterwards, and a person who has left was not readable. The kit had moved by then, the exit stayed open.
--    Officers now read people who left their own sites in the last 90 days.
DROP POLICY IF EXISTS "Field officers read recent leavers of their sites" ON public.candidates;
CREATE POLICY "Field officers read recent leavers of their sites" ON public.candidates FOR SELECT TO authenticated
  USING (status = 'inactive' AND offboarded_at > now() - interval '90 days'
    AND (SELECT public.current_user_role_key()) = 'field_officer'
    AND unit_id IN (SELECT unnest((SELECT public.current_user_unit_ids()))));

-- 7. Employment letters (offer, appointment, confirmation, relieving…) share one document type and every save keeps
--    its own copy, but one copy per employee was allowed: the second letter failed with "duplicate key".
--    Generated papers (ID card, Form VII) stay one per version.
DROP INDEX IF EXISTS public.uq_esd_candidate_doc_version;
CREATE UNIQUE INDEX IF NOT EXISTS uq_esd_candidate_generated_doc
  ON public.employee_signed_documents (candidate_id, doc_type, version)
  WHERE doc_type <> 'appointment_letter';
