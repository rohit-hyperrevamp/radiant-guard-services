-- "Approval needed" notices stayed unread on every approver's bell and My pending list after someone had already
-- decided the request (or it moved to the next step). They are marked read as soon as nothing is left to do.
CREATE INDEX IF NOT EXISTS notifications_unread_approval_idx ON public.notifications (entity_id)
  WHERE read_at IS NULL AND type LIKE 'approval:%';

CREATE OR REPLACE FUNCTION public.approval_close_step_notices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.notifications n SET read_at = now()
   WHERE n.read_at IS NULL AND n.type LIKE 'approval:%' AND n.entity_id = NEW.id::text
     AND n.title LIKE 'Approval needed: %';
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.approval_close_step_notices() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zy_close_step_notices ON public.approval_requests;
CREATE TRIGGER zy_close_step_notices AFTER UPDATE OF status, current_step ON public.approval_requests
  FOR EACH ROW WHEN (OLD.status = 'pending' AND (NEW.status <> 'pending' OR NEW.current_step IS DISTINCT FROM OLD.current_step))
  EXECUTE FUNCTION public.approval_close_step_notices();

-- Notices left over from requests already decided.
UPDATE public.notifications n SET read_at = now()
  FROM public.approval_requests r
 WHERE n.read_at IS NULL AND n.type LIKE 'approval:%' AND n.title LIKE 'Approval needed: %'
   AND n.entity_id = r.id::text AND r.status <> 'pending';

-- The same for a sales alert once the rep acknowledged it.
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
