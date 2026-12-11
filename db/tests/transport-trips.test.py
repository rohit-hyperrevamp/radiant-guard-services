"""Rollback-first verification of 20261212160003_transport_trips."""
from transport_test_common import as_user, run

run("Transport trips", "20261212160003", as_user("manager_uid") + r"""
DO $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Kolkata')::date; t1 uuid; failed boolean := false; opts jsonb;
BEGIN
 INSERT INTO driver_trips (driver_id, vehicle_id, trip_date, start_time, end_time, from_location, to_location, purpose_kind, purpose, passengers)
 VALUES (current_setting('t.driver')::uuid, current_setting('t.vehicle')::uuid, d, '10:00', '12:00', 'Office', 'Test site', 'site_visit', 'Check', 'Mr A')
 RETURNING id INTO t1;
 PERFORM set_config('t.trip', t1::text, true);
 BEGIN
  INSERT INTO driver_trips (driver_id, vehicle_id, trip_date, start_time, end_time, to_location, purpose_kind)
  VALUES (current_setting('t.driver')::uuid, current_setting('t.vehicle2')::uuid, d, '11:00', '13:00', 'Clash', 'other');
 EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'overlapping driver trip must be refused'; END IF;
 failed := false;
 BEGIN
  INSERT INTO driver_trips (driver_id, vehicle_id, trip_date, start_time, end_time, to_location, purpose_kind)
  SELECT c, current_setting('t.vehicle')::uuid, d, '11:30', NULL, 'Clash', 'other' FROM public.transport_driver_ids() c WHERE c <> current_setting('t.driver')::uuid LIMIT 1;
 EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'overlapping vehicle trip must be refused'; END IF;
 -- A later trip that does not overlap is fine.
 INSERT INTO driver_trips (driver_id, vehicle_id, trip_date, start_time, end_time, to_location, purpose_kind)
 VALUES (current_setting('t.driver')::uuid, current_setting('t.vehicle')::uuid, d, '12:00', '13:00', 'After', 'office_work');
 opts := public.transport_trip_options(d, '10:30', '11:00', NULL);
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(opts->'drivers') x WHERE x->>'id'=current_setting('t.driver') AND x->>'busy_with' LIKE 'Test site%') THEN RAISE EXCEPTION 'busy driver must show his clash'; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(opts->'vehicles') x WHERE x->>'id'=current_setting('t.vehicle') AND x->>'busy_with' IS NOT NULL) THEN RAISE EXCEPTION 'busy vehicle must show'; END IF;
 IF jsonb_array_length(public.transport_trip_places()->'units') = 0 THEN RAISE EXCEPTION 'sites must be offered'; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.work_map_people('transport', d)->'rows') r WHERE r->>'id'=current_setting('t.driver') AND r ? 'trip_to') THEN
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.work_map_people('transport', d)->'rows') r WHERE r->>'id'=current_setting('t.driver')) THEN RAISE EXCEPTION 'map rows must carry the trip'; END IF;
 END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM notifications WHERE user_id=current_setting('t.driver_uid')::uuid AND type='driver_trip' AND link='/admin/dashboard?trip=' || current_setting('t.trip')) THEN
  RAISE EXCEPTION 'driver must get a deep link to the new trip'; END IF;
END $$;
""" + as_user("driver_uid") + r"""
DO $$
DECLARE t uuid := current_setting('t.trip')::uuid; failed boolean := false;
BEGIN
 IF public.transport_trip_action(t, 'accept') <> 'accepted' THEN RAISE EXCEPTION 'accept'; END IF;
 IF public.transport_trip_action(t, 'start', '', 1000) <> 'started' THEN RAISE EXCEPTION 'start'; END IF;
 failed := false;
 BEGIN PERFORM public.transport_trip_action(t, 'complete', '', 900); EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'end km below start km must be refused'; END IF;
 IF public.transport_trip_action(t, 'complete', '', 1040) <> 'completed' THEN RAISE EXCEPTION 'complete'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM notifications WHERE user_id=current_setting('t.manager_uid')::uuid AND entity_id=current_setting('t.trip') AND type LIKE 'vehicles_trip_%') < 3 THEN
  RAISE EXCEPTION 'manager must be told accept / start / complete'; END IF;
END $$;
""")
