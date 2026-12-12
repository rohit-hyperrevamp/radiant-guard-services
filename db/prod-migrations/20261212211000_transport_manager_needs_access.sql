-- A Transport Manager must be able to open Transport (Access Control view on `vehicles`):
-- otherwise every claim/trip notice to them is hidden and their team waits on nobody (QA 12-Dec).
-- Backup of the previous definition: scratchpad bkp_transport_team_member_check.sql
CREATE OR REPLACE FUNCTION public.transport_team_member_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
 IF NEW.manager_id = NEW.driver_id THEN RAISE EXCEPTION 'A manager cannot be in his own driver team'; END IF;
 IF NOT EXISTS (SELECT 1 FROM candidates WHERE id=NEW.manager_id AND is_enabled AND status IN ('active','approved')) THEN
  RAISE EXCEPTION 'Choose an active employee as Transport Manager';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.effective_permissions_for(NEW.manager_id) e
                WHERE e.module_key = 'vehicles' AND coalesce(e.sub_module_key, '') = '' AND e.can_view) THEN
  RAISE EXCEPTION 'This person cannot open Transport, so they would never see their drivers'' claims or trips. Give them Transport access in Access Control first';
 END IF;
 RETURN NEW;
END $function$;
