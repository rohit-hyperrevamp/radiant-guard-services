-- An addition without a client was paid once at every client the person worked. Like deductions, a new one is now
-- stamped with a single client: the payroll's own client for arrears lines, otherwise the person's home client.
CREATE OR REPLACE FUNCTION public.additions_default_site()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.unit_id IS NULL AND coalesce(NEW.source_kind, '') NOT LIKE 'pages\_%' THEN
    IF coalesce(NEW.source_ref, '') ~ '^payroll_run:[0-9a-f-]{36}' THEN
      SELECT r.unit_id INTO NEW.unit_id FROM public.payroll_runs r WHERE r.id = substr(NEW.source_ref, 13, 36)::uuid;
    ELSE
      SELECT c.unit_id INTO NEW.unit_id FROM public.candidates c WHERE c.id = NEW.candidate_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.additions_default_site() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS a0_additions_default_site ON public.additions;
CREATE TRIGGER a0_additions_default_site BEFORE INSERT ON public.additions FOR EACH ROW EXECUTE FUNCTION public.additions_default_site();
