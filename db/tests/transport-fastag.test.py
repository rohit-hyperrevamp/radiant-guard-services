"""Rollback-first verification of 20261212160005_transport_fastag."""
from transport_test_common import as_user, run

run("Transport FASTag", "20261212160005", r"""
-- A known FASTag with balance 1000 on the test vehicle.
INSERT INTO public.vehicle_fastags (vehicle_id, fastag_number, balance, enabled) VALUES (:'vehicle', 'TEST-TAG', 1000, true);
""" + as_user("driver_uid") + r"""
DO $$
DECLARE own text := 'people/' || auth.uid() || '/2026-12-12/'; failed boolean := false; r uuid; tag uuid;
BEGIN
 tag := (SELECT id FROM vehicle_fastags WHERE fastag_number='TEST-TAG');
 BEGIN PERFORM public.transport_log_fastag_toll(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'amount',120));
 EXCEPTION WHEN others THEN failed := true; END;
 -- (until 20261212160007 the drivers' role still grants FASTag edit)
 IF NOT failed AND NOT public.current_user_has_permission('vehicles','fastag_manager','edit') THEN RAISE EXCEPTION 'toll without screenshot must be refused for drivers'; END IF;
 PERFORM public.transport_log_fastag_toll(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'amount',120,'screenshot_path',own||'toll.jpg','toll_plaza','Khed Shivapur'));
 PERFORM set_config('t.tag', tag::text, true);
 PERFORM set_config('t.expect', CASE WHEN failed THEN '880' ELSE '760' END, true);
 r := public.transport_request_fastag_recharge(current_setting('t.vehicle')::uuid, 880, 'Low');
 IF public.transport_request_fastag_recharge(current_setting('t.vehicle')::uuid, 880, 'again') <> r THEN RAISE EXCEPTION 'one open request per vehicle'; END IF;
 PERFORM set_config('t.req', r::text, true);
 IF NOT EXISTS (SELECT 1 FROM fastag_transactions WHERE submitted_by=current_setting('t.driver')::uuid AND kind='toll') THEN RAISE EXCEPTION 'driver must read his own tolls'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT balance FROM vehicle_fastags WHERE id=current_setting('t.tag')::uuid) <> current_setting('t.expect')::numeric THEN RAISE EXCEPTION 'toll must reduce the balance'; END IF;
 IF NOT EXISTS (SELECT 1 FROM notifications WHERE user_id=current_setting('t.manager_uid')::uuid AND type='vehicles_fastag_recharge' AND entity_id=current_setting('t.req')) THEN RAISE EXCEPTION 'manager must be told'; END IF;
END $$;
""" + as_user("manager_uid") + r"""
DO $$
DECLARE failed boolean := false;
BEGIN
 IF public.transport_fastag_recharge_action(current_setting('t.req')::uuid, 'acknowledge') <> 'acknowledged' THEN RAISE EXCEPTION 'ack'; END IF;
 BEGIN PERFORM public.transport_fastag_recharge_action(current_setting('t.req')::uuid, 'recharged', 500, ''); EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'recharge needs a reference'; END IF;
 IF public.transport_fastag_recharge_action(current_setting('t.req')::uuid, 'recharged', 500, 'UTR123') <> 'recharged' THEN RAISE EXCEPTION 'recharge'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT balance FROM vehicle_fastags WHERE id=current_setting('t.tag')::uuid) <> current_setting('t.expect')::numeric + 500 THEN RAISE EXCEPTION 'recharge must add to the balance'; END IF;
 IF NOT EXISTS (SELECT 1 FROM fastag_recharge_requests q JOIN vehicle_fuel_entries e ON e.id=q.expense_id
   WHERE q.id=current_setting('t.req')::uuid AND e.expense_type='fastag' AND e.amount=500 AND e.status='approved' AND e.payment_mode='Company') THEN RAISE EXCEPTION 'recharge must be saved as a FASTag expense'; END IF;
 IF (SELECT count(*) FROM notifications WHERE user_id=current_setting('t.driver_uid')::uuid AND type IN ('driver_fastag_acknowledged','driver_fastag_recharged')) <> 2 THEN RAISE EXCEPTION 'driver must be told'; END IF;
END $$;
""")
