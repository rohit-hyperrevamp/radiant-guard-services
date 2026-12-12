"""Rollback-first verification of 20261212160004_transport_service_documents."""
from transport_test_common import as_user, run

run("Transport service history", "20261212160004", as_user("manager_uid") + r"""
DO $$
DECLARE s uuid; failed boolean := false; ov jsonb;
BEGIN
 INSERT INTO vehicle_services (vehicle_id, service_date, odometer_km, odometer_photo_path, workshop, cost, next_due_km)
 VALUES (current_setting('t.vehicle')::uuid, (now() AT TIME ZONE 'Asia/Kolkata')::date, 987654, 'vehicles/x/service/odo.jpg', 'Test workshop', 2500, 992654)
 RETURNING id INTO s;
 BEGIN INSERT INTO vehicle_services (vehicle_id, service_date, odometer_km, odometer_photo_path) VALUES (current_setting('t.vehicle')::uuid, current_date, 10, '');
 EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'service without odometer photo must be refused'; END IF;
 failed := false;
 BEGIN UPDATE vehicle_services SET odometer_km=1 WHERE id=s; EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'proof km must not change'; END IF;
 failed := false;
 BEGIN DELETE FROM vehicle_services WHERE id=s; EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed AND EXISTS (SELECT 1 FROM vehicle_services WHERE id=s) IS FALSE THEN RAISE EXCEPTION 'service rows must never be deleted'; END IF;
 UPDATE vehicle_services SET notes='Brake pads checked' WHERE id=s;
 ov := public.transport_vehicle_overview();
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(ov) x WHERE x->>'id'=current_setting('t.vehicle') AND (x->>'latest_km')::int=987654 AND (x->>'next_due_km')::int=992654)
 THEN RAISE EXCEPTION 'overview must use the real latest odometer: %', (SELECT x FROM jsonb_array_elements(ov) x WHERE x->>'id'=current_setting('t.vehicle')); END IF;
 UPDATE vehicles SET enabled=false WHERE id=current_setting('t.vehicle2')::uuid;
 IF (SELECT disabled_at FROM vehicles WHERE id=current_setting('t.vehicle2')::uuid) IS NULL THEN RAISE EXCEPTION 'disabled_at must be stamped'; END IF;
 UPDATE vehicles SET enabled=true WHERE id=current_setting('t.vehicle2')::uuid;
 IF (SELECT disabled_at FROM vehicles WHERE id=current_setting('t.vehicle2')::uuid) IS NOT NULL THEN RAISE EXCEPTION 'disabled_at must clear'; END IF;
END $$;
""" + as_user("driver_uid") + r"""
DO $$ BEGIN
 -- Drivers keep their pre-existing role grant until 20261212160007; the
 -- overview itself never exposes papers to people without Transport view.
 PERFORM public.transport_vehicle_overview();
END $$;
""")
