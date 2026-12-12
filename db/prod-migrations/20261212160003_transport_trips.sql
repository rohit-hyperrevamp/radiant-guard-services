-- Trips: purpose list, optional client/site, passengers, planned time; only
-- free drivers and vehicles can be booked; the driver Accepts / Declines
-- (reason) / Starts / Completes on his phone and the manager is told each step.
ALTER TABLE public.driver_trips
 ADD COLUMN IF NOT EXISTS purpose_kind text NOT NULL DEFAULT 'other',
 ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS passengers text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS start_time time,
 ADD COLUMN IF NOT EXISTS end_time time,
 ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
 ADD COLUMN IF NOT EXISTS declined_at timestamptz,
 ADD COLUMN IF NOT EXISTS decline_reason text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS started_at timestamptz,
 ADD COLUMN IF NOT EXISTS start_km integer,
 ADD COLUMN IF NOT EXISTS end_km integer,
 ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

UPDATE public.driver_trips SET status='accepted', accepted_at=coalesce(accepted_at, acknowledged_at) WHERE status='acknowledged';
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='driver_trips_status_check') THEN
  ALTER TABLE public.driver_trips ADD CONSTRAINT driver_trips_status_check
   CHECK (status IN ('pending','accepted','declined','started','completed','cancelled'));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='driver_trips_purpose_kind_check') THEN
  ALTER TABLE public.driver_trips ADD CONSTRAINT driver_trips_purpose_kind_check
   CHECK (purpose_kind IN ('client_visit','site_visit','office_work','pickup','staff_transport','other'));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='driver_trips_km_check') THEN
  ALTER TABLE public.driver_trips ADD CONSTRAINT driver_trips_km_check
   CHECK ((start_km IS NULL OR start_km > 0) AND (end_km IS NULL OR end_km > 0) AND (start_km IS NULL OR end_km IS NULL OR end_km >= start_km));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS driver_trips_driver_date_idx ON public.driver_trips (driver_id, trip_date DESC);
CREATE INDEX IF NOT EXISTS driver_trips_vehicle_date_idx ON public.driver_trips (vehicle_id, trip_date DESC);
CREATE INDEX IF NOT EXISTS driver_trips_unit_idx ON public.driver_trips (unit_id, trip_date DESC) WHERE unit_id IS NOT NULL;

-- Time windows overlap? A missing start means from midnight, a missing end
-- means until the end of the day (a trip with no time books the whole day).
CREATE OR REPLACE FUNCTION public.transport_times_overlap(_s1 time, _e1 time, _s2 time, _e2 time)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(_s1,'00:00'::time) < coalesce(_e2,'23:59:59'::time) AND coalesce(_s2,'00:00'::time) < coalesce(_e1,'23:59:59'::time);
$$;

CREATE OR REPLACE FUNCTION public.driver_trips_check_free()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE clash record;
BEGIN
 IF TG_OP='INSERT' AND NEW.created_by IS NULL THEN NEW.created_by := auth.uid(); END IF;
 IF NEW.end_time IS NOT NULL AND NEW.start_time IS NOT NULL AND NEW.end_time <= NEW.start_time THEN
  RAISE EXCEPTION 'The trip must end after it starts';
 END IF;
 IF NEW.status NOT IN ('pending','accepted','started') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
   AND NEW.trip_date IS NOT DISTINCT FROM OLD.trip_date AND NEW.start_time IS NOT DISTINCT FROM OLD.start_time
   AND NEW.end_time IS NOT DISTINCT FROM OLD.end_time AND OLD.status IN ('pending','accepted','started') THEN RETURN NEW; END IF;
 IF NEW.vehicle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vehicles WHERE id=NEW.vehicle_id AND enabled IS NOT FALSE) THEN
  RAISE EXCEPTION 'This vehicle is not in use any more — choose another';
 END IF;
 SELECT t.id, t.driver_id, t.vehicle_id, t.to_location INTO clash FROM driver_trips t
 WHERE t.id <> NEW.id AND t.trip_date=NEW.trip_date AND t.status IN ('pending','accepted','started')
   AND (t.driver_id=NEW.driver_id OR (NEW.vehicle_id IS NOT NULL AND t.vehicle_id=NEW.vehicle_id))
   AND public.transport_times_overlap(t.start_time, t.end_time, NEW.start_time, NEW.end_time)
 LIMIT 1;
 IF clash.id IS NOT NULL THEN
  RAISE EXCEPTION '% already has a trip at that time (to %)',
   CASE WHEN clash.driver_id=NEW.driver_id THEN 'This driver' ELSE 'This vehicle' END, coalesce(nullif(clash.to_location,''),'another place')
   USING ERRCODE='23P01';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_driver_trips_check_free ON public.driver_trips;
CREATE TRIGGER a_driver_trips_check_free BEFORE INSERT OR UPDATE ON public.driver_trips
 FOR EACH ROW EXECUTE FUNCTION public.driver_trips_check_free();
DROP TRIGGER IF EXISTS driver_trips_set_updated_at ON public.driver_trips;
CREATE TRIGGER driver_trips_set_updated_at BEFORE UPDATE ON public.driver_trips FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS rbac_guard ON public.driver_trips;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.driver_trips
 FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','trips');
DROP TRIGGER IF EXISTS zz_audit ON public.driver_trips;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.driver_trips
 FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Trips');

-- Writes: Trips editors only. Drivers act through transport_trip_action.
DROP POLICY IF EXISTS driver_trips_insert ON public.driver_trips;
CREATE POLICY driver_trips_insert ON public.driver_trips FOR INSERT TO authenticated WITH CHECK (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','trips','edit')));
DROP POLICY IF EXISTS driver_trips_update ON public.driver_trips;
CREATE POLICY driver_trips_update ON public.driver_trips FOR UPDATE TO authenticated
 USING ((select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','trips','edit')))
 WITH CHECK ((select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','trips','edit')));
DROP POLICY IF EXISTS driver_trips_select ON public.driver_trips;
CREATE POLICY driver_trips_select ON public.driver_trips FOR SELECT TO authenticated USING (
 driver_id = (select public.current_user_candidate_id())
 OR (select public.is_admin_user())
 OR (select public.current_user_has_permission('vehicles','trips','view')));

CREATE OR REPLACE FUNCTION public.transport_purpose_label(_k text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE _k WHEN 'client_visit' THEN 'Client visit' WHEN 'site_visit' THEN 'Site visit' WHEN 'office_work' THEN 'Office work'
  WHEN 'pickup' THEN 'Airport / station pickup' WHEN 'staff_transport' THEN 'Staff transport' ELSE 'Other' END;
$$;

-- The driver is told about a new trip (link opens that trip on his phone) and
-- about a cancelled one.
CREATE OR REPLACE FUNCTION public.notify_driver_trip_assigned()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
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
 ELSIF TG_OP='UPDATE' AND NEW.status='pending' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id) THEN
  PERFORM public.transport_notify(_user,'driver_trip','New trip — please accept',_msg,'/admin/dashboard?trip=' || NEW.id,'driver_trip',NEW.id::text);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS driver_trips_notify ON public.driver_trips;
CREATE TRIGGER driver_trips_notify AFTER INSERT OR UPDATE OF status, driver_id ON public.driver_trips
 FOR EACH ROW EXECUTE FUNCTION public.notify_driver_trip_assigned();

-- Driver actions on his own trip; managers may cancel. Managers (the person
-- who booked it and the driver's transport managers) are told each step.
CREATE OR REPLACE FUNCTION public.transport_trip_action(_trip uuid, _action text, _reason text DEFAULT '', _km integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id(); t record; who text; vnum text; nxt text; u uuid; msg text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM driver_trips WHERE id=_trip FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Trip not found'; END IF;
 IF _action='cancel' THEN
  IF NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','trips','edit')) THEN RAISE EXCEPTION 'You cannot cancel trips' USING ERRCODE='42501'; END IF;
  IF t.status NOT IN ('pending','accepted','started') THEN RAISE EXCEPTION 'This trip is already %', t.status; END IF;
  UPDATE driver_trips SET status='cancelled', cancelled_at=now(), notes=CASE WHEN trim(coalesce(_reason,''))<>'' THEN trim(notes || E'\nCancelled: ' || trim(_reason)) ELSE notes END WHERE id=_trip;
  RETURN 'cancelled';
 END IF;
 IF t.driver_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'This trip is not assigned to you' USING ERRCODE='42501'; END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 IF _action='accept' AND t.status='pending' THEN
  UPDATE driver_trips SET status='accepted', accepted_at=now(), acknowledged_at=now() WHERE id=_trip; nxt := 'accepted';
 ELSIF _action='decline' AND t.status IN ('pending','accepted') THEN
  IF length(trim(coalesce(_reason,''))) < 3 THEN RAISE EXCEPTION 'Tell your manager why you cannot take this trip'; END IF;
  UPDATE driver_trips SET status='declined', declined_at=now(), decline_reason=left(trim(_reason),300) WHERE id=_trip; nxt := 'declined';
 ELSIF _action='start' AND t.status IN ('pending','accepted') THEN
  IF _km IS NOT NULL AND _km <= 0 THEN RAISE EXCEPTION 'Enter the odometer km'; END IF;
  UPDATE driver_trips SET status='started', started_at=now(), start_km=_km, accepted_at=coalesce(accepted_at,now()), acknowledged_at=coalesce(acknowledged_at,now()) WHERE id=_trip; nxt := 'started';
 ELSIF _action='complete' AND t.status IN ('accepted','started') THEN
  IF _km IS NOT NULL AND (_km <= 0 OR (t.start_km IS NOT NULL AND _km < t.start_km)) THEN
   RAISE EXCEPTION 'End km cannot be less than start km (%)', t.start_km;
  END IF;
  UPDATE driver_trips SET status='completed', completed_at=now(), end_km=_km WHERE id=_trip; nxt := 'completed';
 ELSE
  RAISE EXCEPTION 'This trip is %; you cannot % it now', t.status, _action;
 END IF;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=t.vehicle_id;
 msg := concat_ws(' · ', coalesce(who,'Driver'), coalesce(nullif(t.to_location,''),'trip'), vnum, to_char(t.trip_date,'DD Mon'))
   || CASE WHEN nxt='declined' THEN ' — ' || trim(_reason) ELSE '' END;
 FOR u IN SELECT DISTINCT x FROM (SELECT t.created_by x UNION SELECT public.transport_manager_user_ids(me)) s WHERE x IS NOT NULL AND x <> auth.uid() LOOP
  PERFORM public.transport_notify(u, 'vehicles_trip_' || nxt,
   CASE nxt WHEN 'accepted' THEN 'Trip accepted' WHEN 'declined' THEN 'Trip declined — reassign' WHEN 'started' THEN 'Trip started' ELSE 'Trip completed' END,
   msg, '/admin/vehicles/trips?trip=' || _trip, 'driver_trip', _trip::text);
 END LOOP;
 RETURN nxt;
END $$;
REVOKE ALL ON FUNCTION public.transport_trip_action(uuid,text,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_trip_action(uuid,text,text,integer) TO authenticated;

-- Booking choices for a date/time: every driver with today's attendance and any
-- clashing trip, every vehicle in use with any clashing trip.
CREATE OR REPLACE FUNCTION public.transport_trip_options(_date date, _start time DEFAULT NULL, _end time DEFAULT NULL, _trip uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','trips','edit')) THEN
  RAISE EXCEPTION 'You cannot book trips' USING ERRCODE='42501';
 END IF;
 WITH busy AS (
  SELECT t.driver_id, t.vehicle_id, t.to_location, t.start_time, t.end_time FROM driver_trips t
  WHERE t.trip_date=_date AND t.status IN ('pending','accepted','started') AND t.id IS DISTINCT FROM _trip
    AND public.transport_times_overlap(t.start_time, t.end_time, _start, _end)
 ), drv AS (
  SELECT c.id, c.full_name, c.employee_code, c.mobile,
   CASE WHEN _date <> today THEN NULL
        ELSE EXISTS (SELECT 1 FROM self_attendance_punches p WHERE p.candidate_id=c.id AND p.punch_date=_date AND p.check_in_at IS NOT NULL)
          OR EXISTS (SELECT 1 FROM attendance_entries e LEFT JOIN attendance_codes a ON a.code=e.code WHERE e.candidate_id=c.id AND e.entry_date=_date AND coalesce(a.counts_as_present,false)) END present,
   (SELECT coalesce(nullif(b.to_location,''),'another trip') || coalesce(' ' || to_char(b.start_time,'HH24:MI'),'') FROM busy b WHERE b.driver_id=c.id LIMIT 1) busy_with
  FROM candidates c WHERE c.id IN (SELECT public.transport_driver_ids())
 ), veh AS (
  SELECT v.id, v.vehicle_number, coalesce(v.name,'') name,
   (SELECT coalesce(nullif(b.to_location,''),'another trip') || coalesce(' ' || to_char(b.start_time,'HH24:MI'),'') FROM busy b WHERE b.vehicle_id=v.id LIMIT 1) busy_with
  FROM vehicles v WHERE v.enabled IS NOT FALSE
 )
 SELECT jsonb_build_object(
  'drivers', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY (d.busy_with IS NOT NULL), (d.present IS FALSE), d.full_name) FROM drv d),'[]'::jsonb),
  'vehicles', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY (v.busy_with IS NOT NULL), v.vehicle_number) FROM veh v),'[]'::jsonb)) INTO out;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.transport_trip_options(date,time,time,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_trip_options(date,time,time,uuid) TO authenticated;

-- Client / site names for the trip form (names and codes only).
CREATE OR REPLACE FUNCTION public.transport_trip_places()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE WHEN auth.uid() IS NOT NULL AND (public.is_admin_user() OR public.current_user_has_permission('vehicles','trips','view'))
 THEN jsonb_build_object(
  'customers', coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'code',c.code) ORDER BY c.name) FROM customers c WHERE c.status::text='active'),'[]'::jsonb),
  'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'code',u.code,'customer_id',u.customer_id) ORDER BY u.name) FROM units u WHERE u.status::text='active'),'[]'::jsonb))
 ELSE jsonb_build_object('customers','[]'::jsonb,'units','[]'::jsonb) END;
$$;
REVOKE ALL ON FUNCTION public.transport_trip_places() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_trip_places() TO authenticated;

-- Old picker (all drivers, no availability) now follows Trips edit.
CREATE OR REPLACE FUNCTION public.vehicle_trip_drivers()
RETURNS TABLE(id uuid, full_name text, employee_code text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT c.id, c.full_name, c.employee_code FROM candidates c
 WHERE (SELECT auth.uid()) IS NOT NULL AND ((SELECT public.is_admin_user()) OR (SELECT public.current_user_has_permission('vehicles','trips','edit')))
   AND c.id IN (SELECT public.transport_driver_ids()) ORDER BY c.full_name, c.id;
$$;

-- Driver map: each driver's trip for the day (destination, purpose, vehicle)
-- rides along in work_map_people so the hover card can show it.
CREATE OR REPLACE FUNCTION public.work_map_people(_mode text DEFAULT 'radar'::text, _date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH me AS MATERIALIZED (
 SELECT (select auth.uid()) uid,(select current_user_candidate_id()) cid,(select is_admin_user()) admin,
 (select current_user_module_access('field_sense','view')) radar,
 (select current_user_module_access('vehicles','view')) vehicles,
 (select current_user_explicit_permission('dashboard','w_driver_team','view')) driver_widget,
 (select current_user_explicit_permission('attendance','all_units','view')) all_units,
 (select current_user_unit_ids()) units,(select guard_absence_access_allowed()) active
), roster AS MATERIALIZED (
 SELECT c.id,c.full_name,c.employee_code,c.role_key,c.unit_id,
 CASE WHEN _mode='transport' THEN 'driver' WHEN c.role_key='field_officer' THEN 'field_officer' ELSE 'guard' END kind
 FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id CROSS JOIN me
 WHERE me.uid IS NOT NULL AND me.active AND c.is_enabled AND c.status IN ('active','approved') AND (c.role_key='field_officer' OR EXISTS(SELECT 1 FROM units home WHERE home.id=c.unit_id AND home.status='active'))
 AND ((_mode='radar' AND (me.admin OR me.radar) AND
   (c.role_key='field_officer' OR ((c.role_key IN ('guard','security_guard') OR (NOT c.non_billable AND c.role_key IS NULL)) AND
    (me.admin OR me.all_units IS TRUE OR c.reports_to=me.cid OR c.unit_id=ANY(me.units) OR EXISTS(SELECT 1 FROM candidate_units cu WHERE cu.candidate_id=c.id AND cu.unit_id=ANY(me.units)) OR EXISTS(SELECT 1 FROM candidate_reporting_managers cm WHERE cm.candidate_id=c.id AND cm.manager_id=me.cid)))))
 OR (_mode='transport' AND (me.admin OR (me.vehicles AND me.driver_widget IS DISTINCT FROM false)) AND c.id IN (SELECT current_user_transport_team_ids())))
), marks AS (
 SELECT e.candidate_id,bool_or(coalesce(a.counts_as_present,false) OR e.ot_hours>0 OR e.code IN ('ED','OT')) present
 FROM attendance_entries e JOIN roster r ON r.id=e.candidate_id LEFT JOIN attendance_codes a ON a.code=e.code
 WHERE e.entry_date=_date GROUP BY e.candidate_id
), people AS MATERIALIZED (
 SELECT r.id,r.full_name,r.employee_code,r.kind,p.check_in_at,p.check_out_at,
 (p.check_in_at IS NOT NULL OR coalesce(m.present,false)) present,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lat ELSE p.last_lat END lat,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_lng ELSE p.last_lng END lng,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_accuracy ELSE p.last_accuracy END accuracy,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN p.check_in_at ELSE p.last_seen_at END located_at,
 CASE WHEN r.kind='guard' OR p.last_seen_at IS NULL OR p.last_lat IS NULL OR p.last_lng IS NULL OR abs(p.last_lat)>90 OR abs(p.last_lng)>180 THEN 'check_in' ELSE 'telemetry' END location_source,u.name unit_name,
 tr.trip_id,tr.trip_status,tr.trip_from,tr.trip_to,tr.trip_purpose,tr.trip_purpose_kind,tr.trip_start,tr.vehicle_number
 FROM roster r LEFT JOIN marks m ON m.candidate_id=r.id LEFT JOIN self_attendance_punches p ON p.candidate_id=r.id AND p.punch_date=_date LEFT JOIN units u ON u.id=coalesce(p.unit_id,r.unit_id)
 LEFT JOIN LATERAL (SELECT t.id trip_id,t.status trip_status,t.from_location trip_from,t.to_location trip_to,t.purpose trip_purpose,t.purpose_kind trip_purpose_kind,t.start_time trip_start,v.vehicle_number
   FROM driver_trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id
   WHERE _mode='transport' AND t.driver_id=r.id AND t.trip_date=_date AND t.status IN ('started','accepted','pending','completed')
   ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END, t.start_time NULLS LAST, t.created_at LIMIT 1) tr ON true
)
SELECT jsonb_build_object('total',(SELECT count(*) FROM people),'present',(SELECT count(*) FROM people WHERE present),'onDuty',(SELECT count(*) FROM people WHERE check_in_at IS NOT NULL AND check_out_at IS NULL),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.full_name,p.id) FROM people p WHERE _mode='transport' OR p.check_in_at IS NOT NULL),'[]'::jsonb));
$function$;

NOTIFY pgrst, 'reload schema';
