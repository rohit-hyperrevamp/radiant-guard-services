-- Transport jobs (owner 31-Dec-2026): a job is "drop only" or "round trip"; on the way the driver taps Reached, Waiting,
-- Start return and Complete. The kilometres of the saved route are kept on the job, and fuel is entered with litres, amount and slip only.

ALTER TABLE public.driver_trips
  ADD COLUMN IF NOT EXISTS trip_kind text, -- one_way | round_trip | null = a car for the day
  ADD COLUMN IF NOT EXISTS reached_at timestamptz,
  ADD COLUMN IF NOT EXISTS waiting_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_at timestamptz,
  ADD COLUMN IF NOT EXISTS route_km numeric(8,1);
ALTER TABLE public.driver_trips DROP CONSTRAINT IF EXISTS driver_trips_trip_kind_check;
ALTER TABLE public.driver_trips ADD CONSTRAINT driver_trips_trip_kind_check CHECK (trip_kind IS NULL OR trip_kind IN ('one_way', 'round_trip'));

-- Only the number of kilometres leaves driver_track_points; the route itself stays closed.
CREATE OR REPLACE FUNCTION public._driver_trip_route_km(_driver uuid, _from timestamptz, _to timestamptz)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT round((sum(public.geo_distance_m(a.lat0, a.lng0, a.lat1, a.lng1)) / 1000)::numeric, 1)
  FROM (SELECT (lag(k.lat) OVER w)::double precision lat0, (lag(k.lng) OVER w)::double precision lng0, k.lat::double precision lat1, k.lng::double precision lng1
          FROM driver_track_points k WHERE k.driver_id = _driver AND k.recorded_at BETWEEN _from AND _to
        WINDOW w AS (ORDER BY k.recorded_at)) a
  WHERE a.lat0 IS NOT NULL;
$function$;

-- Given again = the steps start over; completed = the kilometres are written down.
CREATE OR REPLACE FUNCTION public.driver_trips_ride_steps()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'pending' THEN
    NEW.reached_at := NULL; NEW.waiting_at := NULL; NEW.return_at := NULL; NEW.route_km := NULL;
  ELSIF NEW.status = 'completed' AND TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'completed' AND coalesce(NEW.started_at, NEW.accepted_at) IS NOT NULL THEN
    NEW.route_km := public._driver_trip_route_km(NEW.driver_id, coalesce(NEW.started_at, NEW.accepted_at), coalesce(NEW.completed_at, now()));
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS c_driver_trips_ride_steps ON public.driver_trips;
CREATE TRIGGER c_driver_trips_ride_steps BEFORE INSERT OR UPDATE ON public.driver_trips FOR EACH ROW EXECUTE FUNCTION public.driver_trips_ride_steps();

-- Points kept on the phone (no network) can arrive after the job was completed: its kilometres are counted again.
CREATE OR REPLACE FUNCTION public.driver_track_points_late()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE t record; km numeric;
BEGIN
  FOR t IN SELECT d.id, d.driver_id, d.route_km, coalesce(d.started_at, d.accepted_at) a, d.completed_at b FROM driver_trips d
            WHERE d.status = 'completed' AND d.completed_at > now() - interval '4 days'
              AND EXISTS (SELECT 1 FROM fresh f WHERE f.driver_id = d.driver_id AND f.recorded_at BETWEEN coalesce(d.started_at, d.accepted_at) AND d.completed_at) LOOP
    km := public._driver_trip_route_km(t.driver_id, t.a, t.b);
    IF km IS DISTINCT FROM t.route_km THEN
      PERFORM set_config('app.transport_self_service', 'on', true);
      UPDATE driver_trips SET route_km = km WHERE id = t.id;
      PERFORM set_config('app.transport_self_service', 'off', true);
    END IF;
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL; -- the route itself must always be saved
END $function$;
DROP TRIGGER IF EXISTS driver_track_points_late ON public.driver_track_points;
CREATE TRIGGER driver_track_points_late AFTER INSERT ON public.driver_track_points REFERENCING NEW TABLE AS fresh FOR EACH STATEMENT EXECUTE FUNCTION public.driver_track_points_late();

-- The driver's taps between start and complete. A second tap on the same step changes nothing.
CREATE OR REPLACE FUNCTION public.transport_ride_step(_trip uuid, _step text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE me uuid := public.current_user_candidate_id(); t record; who text; vnum text; u uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM driver_trips WHERE id = _trip FOR UPDATE;
  IF t.id IS NULL OR me IS NULL OR t.driver_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'This trip is not assigned to you' USING ERRCODE = '42501'; END IF;
  IF t.status <> 'started' THEN RAISE EXCEPTION '%', CASE t.status WHEN 'completed' THEN 'This ride is already completed' WHEN 'cancelled' THEN 'Your manager cancelled this ride' ELSE 'Start the ride first' END; END IF;
  IF _step NOT IN ('reached', 'waiting', 'return') THEN RAISE EXCEPTION 'Choose the step'; END IF;
  IF _step IN ('waiting', 'return') AND t.trip_kind IS DISTINCT FROM 'round_trip' THEN RAISE EXCEPTION 'This is a drop only. Complete it after you reach'; END IF;
  IF _step <> 'reached' AND t.reached_at IS NULL THEN RAISE EXCEPTION 'Tap Reached first'; END IF;
  IF _step = 'waiting' AND t.return_at IS NOT NULL THEN RAISE EXCEPTION 'You are already on the way back'; END IF;
  IF (_step = 'reached' AND t.reached_at IS NOT NULL) OR (_step = 'waiting' AND t.waiting_at IS NOT NULL) OR (_step = 'return' AND t.return_at IS NOT NULL) THEN RETURN _step; END IF;
  PERFORM set_config('app.transport_self_service', 'on', true);
  UPDATE driver_trips SET reached_at = CASE WHEN _step = 'reached' THEN now() ELSE reached_at END, waiting_at = CASE WHEN _step = 'waiting' THEN now() ELSE waiting_at END,
    return_at = CASE WHEN _step = 'return' THEN now() ELSE return_at END WHERE id = _trip;
  PERFORM set_config('app.transport_self_service', 'off', true);
  IF _step = 'reached' THEN -- waiting and the way back show on the page; no more messages
    SELECT full_name INTO who FROM candidates WHERE id = me;
    SELECT vehicle_number INTO vnum FROM vehicles WHERE id = t.vehicle_id;
    FOR u IN SELECT DISTINCT x FROM (SELECT t.created_by x UNION SELECT public.transport_manager_user_ids(me)) s WHERE x IS NOT NULL AND x <> auth.uid() LOOP
      PERFORM public.transport_notify(u, 'vehicles_trip_reached', 'Driver has reached', concat_ws(' · ', coalesce(who, 'Driver'), nullif(t.to_location, ''), vnum),
        '/admin/vehicles/trips?trip=' || _trip, 'driver_trip', _trip::text);
    END LOOP;
  END IF;
  RETURN _step;
END $function$;

-- Fuel: litres, amount and the slip photo are enough (the odometer reading is optional), and the expense goes to the job by itself.
CREATE OR REPLACE FUNCTION public.transport_submit_expense(_e jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id();
 own text := 'people/' || coalesce(auth.uid()::text,'-') || '/';
 kind text := lower(trim(coalesce(_e->>'expense_type','')));
 amt numeric := nullif(_e->>'amount','')::numeric;
 litres numeric := nullif(_e->>'quantity','')::numeric;
 km integer := nullif(_e->>'odometer_km','')::numeric::integer;
 mode text := coalesce(_e->>'payment_mode','');
 odo text := coalesce(_e->>'odometer_photo',''); rcpt text := coalesce(_e->>'receipt_photo','');
 veh uuid := nullif(_e->>'vehicle_id','')::uuid; trip uuid := nullif(_e->>'trip_id','')::uuid;
 vnum text; who text; new_id uuid; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; u uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again to submit' USING ERRCODE='42501'; END IF;
 IF NOT (public.transport_is_driver(me) OR public.current_user_module_access('vehicles','view')) THEN
  RAISE EXCEPTION 'Only drivers and the transport team can submit vehicle expenses' USING ERRCODE='42501';
 END IF;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=veh AND enabled IS NOT FALSE;
 IF vnum IS NULL THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 IF NOT public.transport_driver_vehicle_ok(me, veh) THEN RAISE EXCEPTION 'This vehicle is not on any of your trips. Ask your transport manager to put you on a trip with it' USING ERRCODE='42501'; END IF;
 IF kind NOT IN ('fuel','parking','washing','repair','service','toll','challan','other') THEN RAISE EXCEPTION 'Choose what the expense is for'; END IF;
 IF amt IS NULL OR round(amt, 2) <= 0 OR amt > 200000 THEN RAISE EXCEPTION 'Enter the amount paid'; END IF;
 IF lower(regexp_replace(mode,'[^A-Za-z]','','g')) NOT IN ('cash','upi','petrocard','fuelcard') THEN RAISE EXCEPTION 'Choose how it was paid'; END IF;
 IF rcpt = '' OR left(rcpt, length(own)) <> own THEN RAISE EXCEPTION 'Add a photo of the bill / receipt'; END IF;
 IF kind='fuel' THEN
  IF litres IS NULL OR litres <= 0 THEN RAISE EXCEPTION 'Enter the litres filled'; END IF;
  IF km IS NOT NULL AND km <= 0 THEN RAISE EXCEPTION 'Enter the odometer km'; END IF; -- the reading itself is optional
 END IF;
 IF odo <> '' AND left(odo, length(own)) <> own THEN odo := '';
 END IF;
 IF trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM driver_trips WHERE id=trip AND driver_id=me) THEN trip := NULL; END IF;
 -- Money spent on a job is kept with that job: the one going on now with this car, else the last one of today.
 IF trip IS NULL THEN
  SELECT t.id INTO trip FROM driver_trips t WHERE t.driver_id=me AND t.vehicle_id=veh AND t.trip_date=today AND t.status IN ('started','accepted','completed')
   ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, t.completed_at DESC NULLS LAST, t.start_time NULLS LAST LIMIT 1;
 END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO vehicle_fuel_entries (vehicle_id, entry_date, entry_time, expense_type, fuel_type, odometer_km, quantity, rate, amount,
   payment_mode, location_text, geo_lat, geo_lng, odometer_photo_url, receipt_photo_url, pump_photo_url, filling_photo_url,
   description, notes, tags, submitted_by, status, source, trip_id)
 VALUES (veh, today, (now() AT TIME ZONE 'Asia/Kolkata')::time, kind,
   CASE WHEN kind='fuel' THEN coalesce(nullif(_e->>'fuel_type',''), (SELECT fuel_type FROM vehicles WHERE id=veh), '') ELSE '' END,
   coalesce(km,0), coalesce(litres,0), CASE WHEN litres > 0 THEN round(amt/litres,2) ELSE 0 END, amt,
   mode, coalesce(_e->>'place',''), nullif(_e->>'lat','')::numeric, nullif(_e->>'lng','')::numeric, odo, rcpt, '', '',
   left(coalesce(_e->>'description',''),300), left(coalesce(_e->>'notes',''),500), '{}', me, 'submitted', 'driver_app', trip)
 RETURNING id INTO new_id;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 FOR u IN SELECT public.transport_manager_user_ids(me) LOOP
  PERFORM public.transport_notify(u, 'vehicles_expense_submitted', 'Expense to review',
   coalesce(who,'Driver') || ' · ' || initcap(kind) || ' ₹' || to_char(amt,'FM99,99,99,990.00') || ' · ' || vnum,
   '/admin/vehicles/expense-manager?status=submitted&id=' || new_id, 'vehicle_expense', new_id::text);
 END LOOP;
 RETURN new_id;
END $function$;

REVOKE ALL ON FUNCTION public._driver_trip_route_km(uuid, timestamptz, timestamptz), public.driver_trips_ride_steps(), public.driver_track_points_late() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transport_ride_step(uuid, text), public.transport_submit_expense(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_ride_step(uuid, text), public.transport_submit_expense(jsonb) TO authenticated;
