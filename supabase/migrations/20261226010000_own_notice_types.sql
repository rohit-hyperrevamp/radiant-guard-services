-- Notices about a person's OWN item (uniform code, documents to send again, answer to a hiring request) carried the
-- type of the module that sent them, so people without that module never saw them. They now use "own_…" types,
-- which the notification list never hides. Live function text is patched, nothing else in them changes.
DO $do$
DECLARE f record; d text; n text;
BEGIN
  FOR f IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
            WHERE ns.nspname = 'public' AND p.prokind = 'f'
              AND (p.proname IN ('inv_guard_handover_start', 'inv_guard_handover_verify', 'doc_review', 'rec_hire_request_decide')
                   OR p.proname LIKE 'inv\_request\_%' OR p.proname LIKE 'inv\_transfer\_%') LOOP
    d := pg_get_functiondef(f.oid);
    n := d;
    IF f.proname LIKE 'inv\_guard%' THEN
      n := regexp_replace(n, '(get_user_id_by_candidate_id\(g\)\]\s*,\s*)''inventory_issuances''', '\1''own_uniform''', 'g');
    ELSIF f.proname = 'doc_review' THEN
      n := regexp_replace(n, '(get_user_id_by_candidate_id\(who\)\s*,\s*)''document_review''', '\1''own_document''', 'g');
    ELSIF f.proname = 'rec_hire_request_decide' THEN
      n := regexp_replace(n, '(rec_notify\(req_user\s*,\s*)''recruitment''', '\1''own_hire_request''', 'gi');
    ELSE
      n := regexp_replace(n, '(inv_request_requester_users\(r\)\s*,\s*)''inventory_requests''', '\1''own_uniform_request''', 'g');
    END IF;
    IF n <> d THEN
      EXECUTE n;
    ELSIF f.proname IN ('inv_guard_handover_start', 'doc_review', 'rec_hire_request_decide') AND position('''own_' IN d) = 0 THEN
      RAISE EXCEPTION '% changed — its notice type was not updated', f.proname;
    END IF;
  END LOOP;
END $do$;
