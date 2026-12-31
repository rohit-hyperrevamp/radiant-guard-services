-- Owner 31-Dec: once a presence check is answered, missed or cancelled, the guard's "take your duty photo now" notice is done:
-- it no longer slides in or waits in the bell. Notices to officers are not touched.
CREATE OR REPLACE FUNCTION public.presence_check_notice_done()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  UPDATE public.notifications n SET read_at = now()
   WHERE n.user_id = public.get_user_id_by_candidate(NEW.candidate_id) AND n.type = 'presence_check'
     AND n.entity_id = NEW.id::text AND n.read_at IS NULL;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.presence_check_notice_done() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_presence_check_notice_done ON public.presence_checks;
CREATE TRIGGER zz_presence_check_notice_done AFTER UPDATE OF status ON public.presence_checks
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status <> 'pending') EXECUTE FUNCTION public.presence_check_notice_done();
