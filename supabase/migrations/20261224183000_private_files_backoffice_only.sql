-- Private file stores were open to every signed-in person. Employee ID scans, attendance proofs and
-- vendor invoices are now for back-office staff (and whoever uploaded the file); policy documents
-- stay readable by all, but only back-office staff change them or the logos. Screens show employee
-- photos through saved signed links, so nobody loses a picture.
CREATE POLICY staff_files_read_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (
  bucket_id NOT IN ('candidate-files','vendor-invoices','attendance-uploads','attendance-review-proofs')
  OR owner_id = (SELECT auth.uid())::text
  OR (SELECT public.current_user_is_backoffice())
);
CREATE POLICY staff_files_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING (
  bucket_id NOT IN ('candidate-files','vendor-invoices','attendance-uploads','attendance-review-proofs','policy-documents','org-logos')
  OR (bucket_id = 'candidate-files' AND owner_id = (SELECT auth.uid())::text)
  OR (SELECT public.current_user_is_backoffice())
);
CREATE POLICY staff_files_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (
  bucket_id NOT IN ('candidate-files','vendor-invoices','attendance-uploads','attendance-review-proofs','policy-documents','org-logos')
  OR (bucket_id = 'candidate-files' AND owner_id = (SELECT auth.uid())::text)
  OR (SELECT public.current_user_is_backoffice())
);
CREATE POLICY staff_files_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (
  bucket_id NOT IN ('vendor-invoices','attendance-uploads','attendance-review-proofs','policy-documents','org-logos')
  OR (SELECT public.current_user_is_backoffice())
);
