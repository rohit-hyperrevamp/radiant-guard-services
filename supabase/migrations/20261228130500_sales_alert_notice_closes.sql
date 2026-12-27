-- A sales alert notice is marked read once the rep acknowledged the alert.
-- (Approval notices: see 20261228161000_decided_approvals_clear_their_notices.sql.)
CREATE OR REPLACE FUNCTION public.crm_alert_close_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.notifications n SET read_at = now()
   WHERE n.user_id = public.get_user_id_by_candidate(NEW.sent_to) AND n.created_at >= OLD.created_at AND n.read_at IS NULL
     AND n.type = 'crm_alert' AND n.entity_id = NEW.lead_id::text AND n.title LIKE 'Alert · %';
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.crm_alert_close_notice() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zy_close_alert_notice ON public.crm_alerts;
CREATE TRIGGER zy_close_alert_notice AFTER UPDATE OF acknowledged_at ON public.crm_alerts
  FOR EACH ROW WHEN (OLD.acknowledged_at IS NULL AND NEW.acknowledged_at IS NOT NULL)
  EXECUTE FUNCTION public.crm_alert_close_notice();
