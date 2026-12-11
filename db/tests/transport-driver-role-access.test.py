"""Rollback-first verification of 20261212160007_transport_driver_role_access (driver leak fix)."""
from transport_test_common import as_user, run

run("Transport driver access", "20261212160007", as_user("driver_uid") + r"""
DO $$
DECLARE own text := 'people/' || auth.uid() || '/2026-12-12/'; mine uuid; failed boolean := false; t uuid;
BEGIN
 -- Self-service still works.
 IF jsonb_array_length(public.transport_my_vehicles()) = 0 THEN RAISE EXCEPTION 'driver must still pick vehicles'; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.transport_my_managers()) m WHERE m->>'id'=current_setting('t.manager')) THEN RAISE EXCEPTION 'driver must see his Transport Manager'; END IF;
 mine := public.transport_submit_expense(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'expense_type','washing','amount',150,'payment_mode','Cash','receipt_photo',own||'w.jpg'));
 -- The leak: only his own expenses, no fleet papers, no FASTag logins.
 IF EXISTS (SELECT 1 FROM vehicle_fuel_entries WHERE submitted_by IS DISTINCT FROM current_setting('t.driver')::uuid) THEN RAISE EXCEPTION 'driver sees other expenses'; END IF;
 IF NOT EXISTS (SELECT 1 FROM vehicle_fuel_entries WHERE id=mine) THEN RAISE EXCEPTION 'driver must see his own expense'; END IF;
 IF EXISTS (SELECT 1 FROM vehicle_fastags) OR EXISTS (SELECT 1 FROM vehicle_insurances) OR EXISTS (SELECT 1 FROM vehicles) THEN RAISE EXCEPTION 'driver sees fleet records'; END IF;
 IF public.transport_dashboard_summary(30) IS NOT NULL THEN RAISE EXCEPTION 'driver must not get the leadership card'; END IF;
 BEGIN PERFORM public.transport_review_expenses(ARRAY[mine], 'approve'); EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'driver must not review expenses'; END IF;
 IF jsonb_array_length(public.transport_vehicle_overview()) > 0 THEN RAISE EXCEPTION 'driver must not get the fleet overview'; END IF;
 -- Direct trip writes are refused; trip actions go through transport_trip_action.
 SELECT id INTO t FROM driver_trips WHERE driver_id=current_setting('t.driver')::uuid LIMIT 1;
 IF t IS NOT NULL THEN
  UPDATE driver_trips SET to_location='changed by driver' WHERE id=t;
  IF EXISTS (SELECT 1 FROM driver_trips WHERE id=t AND to_location='changed by driver') THEN RAISE EXCEPTION 'driver edited a trip row directly'; END IF;
 END IF;
END $$;
""")
