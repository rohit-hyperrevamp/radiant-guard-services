-- Drivers can claim fuel/expenses, tolls and recharges only for vehicles from their own trips (QA 12-Dec: any of 26 vehicles was pickable).
-- Backup of previous definitions: scratchpad bkp_driver_vehicle_fns.sql
-- Drivers act only on vehicles from their own trips (last 30 days or upcoming); anyone with
-- Transport view (the transport team) may act on every vehicle. Same rule for the vehicle
-- list, fuel/expense claims, FASTag tolls and recharge requests.
CREATE OR REPLACE FUNCTION public.transport_driver_vehicle_ok(_cid uuid, _vehicle uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT public.current_user_module_access('vehicles','view')
  OR EXISTS (SELECT 1 FROM driver_trips t
             WHERE t.driver_id = _cid AND t.vehicle_id = _vehicle
               AND t.status NOT IN ('declined','cancelled')
               AND t.trip_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30);
$function$;
REVOKE ALL ON FUNCTION public.transport_driver_vehicle_ok(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.transport_driver_vehicle_ok(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.transport_my_vehicles()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 WITH me AS (SELECT public.current_user_candidate_id() cid),
 ok AS (SELECT 1 FROM me WHERE auth.uid() IS NOT NULL AND (public.transport_is_driver(me.cid) OR public.current_user_module_access('vehicles','view'))),
 mine AS (
  SELECT t.vehicle_id, min(t.trip_date) d FROM driver_trips t, me
  WHERE t.driver_id=me.cid AND t.vehicle_id IS NOT NULL
    AND t.status IN ('pending','acknowledged','accepted','started')
    AND t.trip_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 1
  GROUP BY t.vehicle_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id', v.id, 'vehicle_number', v.vehicle_number, 'name', coalesce(v.name,''), 'fuel_type', coalesce(v.fuel_type,''),
   'on_my_trip', m.vehicle_id IS NOT NULL,
   -- A FASTag account keeps the balance itself (tolls and recharges update it). Without one, start
   -- from the balance the driver last read from a toll message and apply later recharges/tolls.
   'fastag_balance', coalesce(
     (SELECT f.balance FROM vehicle_fastags f WHERE f.vehicle_id=v.id AND f.enabled IS NOT FALSE ORDER BY f.updated_at DESC LIMIT 1),
     (SELECT a.balance_after + coalesce((
         SELECT sum(CASE WHEN y.kind='recharge' THEN y.amount ELSE -y.amount END)
         FROM fastag_transactions y
         WHERE y.vehicle_id=v.id AND (y.happened_at, y.created_at) > (a.happened_at, a.created_at)), 0)
      FROM fastag_transactions a
      WHERE a.vehicle_id=v.id AND a.balance_after IS NOT NULL
      ORDER BY a.happened_at DESC, a.created_at DESC LIMIT 1))
  ) ORDER BY (m.vehicle_id IS NULL), m.d, v.vehicle_number), '[]'::jsonb)
 FROM vehicles v LEFT JOIN mine m ON m.vehicle_id=v.id
 WHERE v.enabled IS NOT FALSE AND EXISTS (SELECT 1 FROM ok)
   -- Drivers see only vehicles from their own trips; the transport team sees every vehicle.
   AND public.transport_driver_vehicle_ok((SELECT cid FROM me), v.id);
$function$
;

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
 IF amt IS NULL OR amt <= 0 OR amt > 200000 THEN RAISE EXCEPTION 'Enter the amount paid'; END IF;
 IF lower(regexp_replace(mode,'[^A-Za-z]','','g')) NOT IN ('cash','upi','petrocard','fuelcard') THEN RAISE EXCEPTION 'Choose how it was paid'; END IF;
 IF rcpt = '' OR left(rcpt, length(own)) <> own THEN RAISE EXCEPTION 'Add a photo of the bill / receipt'; END IF;
 IF kind='fuel' THEN
  IF litres IS NULL OR litres <= 0 THEN RAISE EXCEPTION 'Enter the litres filled'; END IF;
  IF km IS NULL OR km <= 0 THEN RAISE EXCEPTION 'Enter the odometer km'; END IF;
  IF odo = '' OR left(odo, length(own)) <> own THEN RAISE EXCEPTION 'Add a photo of the odometer'; END IF;
 ELSIF odo <> '' AND left(odo, length(own)) <> own THEN odo := '';
 END IF;
 IF trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM driver_trips WHERE id=trip AND driver_id=me) THEN trip := NULL; END IF;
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
END $function$
;

CREATE OR REPLACE FUNCTION public.transport_log_fastag_toll(_t jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); own text := 'people/' || coalesce(auth.uid()::text,'-') || '/';
 veh uuid := nullif(_t->>'vehicle_id','')::uuid; amt numeric := nullif(_t->>'amount','')::numeric;
 bal numeric := nullif(_t->>'balance_after','')::numeric; shot text := coalesce(_t->>'screenshot_path','');
 at timestamptz := coalesce(nullif(_t->>'happened_at','')::timestamptz, now());
 manager boolean := public.is_admin_user() OR public.current_user_has_permission('vehicles','fastag_manager','edit');
 tag uuid; new_id uuid; trip uuid := nullif(_t->>'trip_id','')::uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 IF NOT (manager OR public.transport_is_driver(me)) THEN RAISE EXCEPTION 'Only drivers and the transport team can add tolls' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM vehicles WHERE id=veh AND enabled IS NOT FALSE) THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 IF NOT manager AND NOT public.transport_driver_vehicle_ok(me, veh) THEN RAISE EXCEPTION 'This vehicle is not on any of your trips. Ask your transport manager to put you on a trip with it' USING ERRCODE='42501'; END IF;
 IF amt IS NULL OR amt <= 0 OR amt > 50000 THEN RAISE EXCEPTION 'Enter the toll amount'; END IF;
 IF at > now() + interval '10 minutes' THEN RAISE EXCEPTION 'The toll time cannot be in the future'; END IF;
 IF NOT manager AND (shot='' OR left(shot,length(own)) <> own) THEN RAISE EXCEPTION 'Add the toll message screenshot'; END IF;
 IF trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM driver_trips WHERE id=trip AND (driver_id=me OR manager)) THEN trip := NULL; END IF;
 tag := public.transport_current_fastag(veh);
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO fastag_transactions (vehicle_id, fastag_id, kind, amount, happened_at, toll_plaza, balance_after, screenshot_path, submitted_by, trip_id)
 VALUES (veh, tag, 'toll', amt, at, left(coalesce(_t->>'toll_plaza',''),120), bal, shot, me, trip) RETURNING id INTO new_id;
 IF tag IS NOT NULL THEN
  UPDATE vehicle_fastags SET balance = coalesce(bal, greatest(coalesce(balance,0) - amt, 0)) WHERE id=tag;
 END IF;
 PERFORM set_config('app.transport_self_service','off',true);
 RETURN new_id;
END $function$
;

CREATE OR REPLACE FUNCTION public.transport_request_fastag_recharge(_vehicle uuid, _balance numeric DEFAULT NULL::numeric, _note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); new_id uuid; vnum text; who text; u uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 IF NOT (public.transport_is_driver(me) OR public.current_user_module_access('vehicles','view')) THEN RAISE EXCEPTION 'Only drivers can ask for a recharge' USING ERRCODE='42501'; END IF;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=_vehicle AND enabled IS NOT FALSE;
 IF vnum IS NULL THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 IF NOT public.transport_driver_vehicle_ok(me, _vehicle) THEN RAISE EXCEPTION 'This vehicle is not on any of your trips. Ask your transport manager to put you on a trip with it' USING ERRCODE='42501'; END IF;
 SELECT id INTO new_id FROM fastag_recharge_requests WHERE vehicle_id=_vehicle AND status IN ('requested','acknowledged') LIMIT 1;
 IF new_id IS NOT NULL THEN RETURN new_id; END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO fastag_recharge_requests (vehicle_id, fastag_id, requested_by, balance_seen, note)
 VALUES (_vehicle, public.transport_current_fastag(_vehicle), me, _balance, left(coalesce(_note,''),300)) RETURNING id INTO new_id;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 FOR u IN SELECT public.transport_manager_user_ids(me) LOOP
  PERFORM public.transport_notify(u, 'vehicles_fastag_recharge', 'FASTag recharge needed',
   vnum || ' · asked by ' || coalesce(who,'driver') || coalesce(' · balance ₹' || to_char(_balance,'FM99,99,990'),''),
   '/admin/vehicles/fastags?tab=requests&id=' || new_id, 'fastag_recharge', new_id::text);
 END LOOP;
 RETURN new_id;
END $function$
;
