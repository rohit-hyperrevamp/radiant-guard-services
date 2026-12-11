-- Security: 267 backup/scratch tables (dated copies of candidates, rates, salary structures, attendance…) sat in
-- the public schema without row security, readable through the public API key by anyone. None is used by the
-- app. Lock every public table that has no row security: enable RLS (no policies) and revoke API roles.
-- Service role / direct DB access is unaffected. New backups must be created the same way (or outside public).
DO $$
DECLARE t record; n int := 0;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c WHERE c.relkind IN ('r','p') AND c.relnamespace = 'public'::regnamespace AND NOT c.relrowsecurity LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t.relname);
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'locked % tables', n;
END $$;
