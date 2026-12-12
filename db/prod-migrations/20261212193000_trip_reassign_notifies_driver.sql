-- Reassigning a declined trip updates that trip back to 'pending' (page fix). Tell the driver
-- again even when the same driver is chosen: notify whenever a trip becomes pending.
CREATE OR REPLACE FUNCTION public.notify_driver_trip_assigned()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _user uuid; _vehicle text; _msg text;
BEGIN
 _user := public.get_user_id_by_candidate(NEW.driver_id);
 IF _user IS NULL THEN RETURN NEW; END IF;
 SELECT coalesce(vehicle_number,'') INTO _vehicle FROM vehicles WHERE id=NEW.vehicle_id;
 _msg := concat_ws(' · ',
   public.transport_purpose_label(NEW.purpose_kind),
   coalesce(nullif(NEW.from_location,''),'Office') || ' → ' || coalesce(nullif(NEW.to_location,''),'Destination'),
   nullif(_vehicle,''),
   to_char(NEW.trip_date,'DD Mon') || coalesce(' ' || to_char(NEW.start_time,'HH12:MI AM'),''));
 IF TG_OP='INSERT' AND NEW.status='pending' THEN
  PERFORM public.transport_notify(_user,'driver_trip','New trip — please accept',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
 ELSIF TG_OP='UPDATE' AND NEW.status='cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
  PERFORM public.transport_notify(_user,'driver_trip_cancelled','Trip cancelled',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
 ELSIF TG_OP='UPDATE' AND NEW.status='pending' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR OLD.status IS DISTINCT FROM 'pending') THEN
  PERFORM public.transport_notify(_user,'driver_trip','New trip — please accept',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
 END IF;
 RETURN NEW;
END $function$

;
