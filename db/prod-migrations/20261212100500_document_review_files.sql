-- Document reviewers (employees::document_review) can open the employee follow-up files they verify.
DROP POLICY IF EXISTS document_followup_reviewer_read ON storage.objects;
CREATE POLICY document_followup_reviewer_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'recruitment' AND split_part(name, '/', 1) = 'followup' AND (SELECT public.current_user_can_review_documents()));
