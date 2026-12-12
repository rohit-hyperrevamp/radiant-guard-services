"""Rollback-first verification of 20261212160002_transport_expenses."""
from transport_test_common import as_user, run

run("Transport expenses", "20261212160002", as_user("driver_uid") + r"""
DO $$
DECLARE own text := 'people/' || auth.uid() || '/2026-12-12/'; id1 uuid; id2 uuid; failed boolean;
BEGIN
 -- Fuel needs both photos.
 failed := false;
 BEGIN PERFORM public.transport_submit_expense(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'expense_type','fuel','amount',500,'quantity',5,'odometer_km',12345,'payment_mode','cash','receipt_photo',own||'r.jpg'));
 EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'fuel without odometer photo must be refused'; END IF;
 -- Someone else's file is refused.
 failed := false;
 BEGIN PERFORM public.transport_submit_expense(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'expense_type','parking','amount',50,'payment_mode','UPI','receipt_photo','people/someone-else/x.jpg'));
 EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'foreign proof path must be refused'; END IF;
 id1 := public.transport_submit_expense(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'expense_type','fuel','amount',500,'quantity',5,
   'odometer_km',12345,'payment_mode','cash','fuel_type','diesel','receipt_photo',own||'r.jpg','odometer_photo',own||'o.jpg'));
 id2 := public.transport_submit_expense(jsonb_build_object('vehicle_id',current_setting('t.vehicle'),'expense_type','parking','amount',40,'payment_mode','UPI','receipt_photo',own||'p.jpg'));
 PERFORM set_config('t.e1', id1::text, true); PERFORM set_config('t.e2', id2::text, true);
 IF NOT EXISTS (SELECT 1 FROM vehicle_fuel_entries WHERE id=id1 AND status='submitted' AND payment_mode='Cash' AND fuel_type='Diesel'
   AND submitted_by=current_setting('t.driver')::uuid AND rate=100) THEN RAISE EXCEPTION 'driver must read his own normalised submission'; END IF;
 failed := false;
 BEGIN PERFORM public.transport_review_expenses(ARRAY[id1], 'approve'); EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed AND (SELECT status FROM vehicle_fuel_entries WHERE id=id1) <> 'submitted' THEN RAISE EXCEPTION 'driver must not approve his own expense'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM notifications WHERE user_id=current_setting('t.manager_uid')::uuid AND type='vehicles_expense_submitted' AND entity_id=current_setting('t.e1'))
 THEN RAISE EXCEPTION 'manager must be told about the submission'; END IF;
END $$;
""" + as_user("manager_uid") + r"""
DO $$
DECLARE failed boolean := false;
BEGIN
 IF public.transport_review_expenses(ARRAY[current_setting('t.e1')::uuid], 'approve') <> 1 THEN RAISE EXCEPTION 'approve must work'; END IF;
 BEGIN PERFORM public.transport_review_expenses(ARRAY[current_setting('t.e2')::uuid], 'reject', ''); EXCEPTION WHEN others THEN failed := true; END;
 IF NOT failed THEN RAISE EXCEPTION 'reject needs a reason'; END IF;
 IF public.transport_review_expenses(ARRAY[current_setting('t.e2')::uuid], 'reject', 'No bill visible') <> 1 THEN RAISE EXCEPTION 'reject must work'; END IF;
 IF public.transport_review_expenses(ARRAY[current_setting('t.e1')::uuid], 'reimburse', '', '2026-12-12', 'UPI', 'TXN1') <> 1 THEN RAISE EXCEPTION 'reimburse must work'; END IF;
 IF (SELECT status FROM vehicle_fuel_entries WHERE id=current_setting('t.e1')::uuid) <> 'reimbursed' THEN RAISE EXCEPTION 'status must be reimbursed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM notifications WHERE user_id=current_setting('t.driver_uid')::uuid AND type LIKE 'driver_expense_%'
     AND entity_id IN (current_setting('t.e1'), current_setting('t.e2'))) <> 3 THEN RAISE EXCEPTION 'driver must be told approve, reject and reimburse'; END IF;
END $$;
""")
