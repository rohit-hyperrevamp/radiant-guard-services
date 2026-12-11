"""Rollback-first verification of 20261212160006_transport_team_dashboard_alerts."""
from transport_test_common import as_user, run

run("Transport team, dashboard and alerts", "20261212160006", r"""
-- An insurance ending in exactly 15 days on the test vehicle.
INSERT INTO public.vehicle_insurances (vehicle_id, insurance_company, policy_number, start_date, end_date, enabled)
VALUES (:'vehicle', 'Test Insurer', 'TEST-POL', (now() AT TIME ZONE 'Asia/Kolkata')::date - 350, (now() AT TIME ZONE 'Asia/Kolkata')::date + 15, true);
UPDATE public.vehicle_insurances SET enabled=false WHERE vehicle_id=:'vehicle' AND policy_number<>'TEST-POL' AND end_date > (now() AT TIME ZONE 'Asia/Kolkata')::date + 15;
""" + as_user("manager_uid") + r"""
DO $$
DECLARE reg jsonb; summ jsonb; other uuid;
BEGIN
 reg := public.transport_drivers_register();
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(reg->'drivers') d WHERE d->>'id'=current_setting('t.driver')) THEN RAISE EXCEPTION 'driver must be in the register'; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(reg->'managers') m WHERE m->>'id'=current_setting('t.manager')) THEN RAISE EXCEPTION 'Transport Manager must be named'; END IF;
 SELECT (d->>'id')::uuid INTO other FROM jsonb_array_elements(reg->'drivers') d
  WHERE NOT EXISTS (SELECT 1 FROM transport_team_members t WHERE t.driver_id=(d->>'id')::uuid AND t.manager_id=current_setting('t.manager')::uuid) LIMIT 1;
 IF other IS NOT NULL THEN
  INSERT INTO transport_team_members (manager_id, driver_id) VALUES (current_setting('t.manager')::uuid, other);
  DELETE FROM transport_team_members WHERE manager_id=current_setting('t.manager')::uuid AND driver_id=other;
 END IF;
 summ := public.transport_dashboard_summary(30);
 IF summ IS NULL OR NOT (summ ? 'expiring' AND summ ? 'owed' AND summ ? 'added' AND summ ? 'removed') THEN RAISE EXCEPTION 'summary shape: %', summ; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(summ->'expiring') x WHERE x->>'vehicle_id'=current_setting('t.vehicle') AND x->>'kind'='insurance') THEN RAISE EXCEPTION 'expiring insurance must show'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='vehicle-expiry-alerts' AND command LIKE '%send_vehicle_expiry_alerts%') THEN RAISE EXCEPTION 'daily cron missing'; END IF;
 IF public.send_vehicle_expiry_alerts() < 1 THEN RAISE EXCEPTION 'expiry alert must be sent'; END IF;
 IF public.send_vehicle_expiry_alerts() <> 0 THEN RAISE EXCEPTION 'alerts must not repeat the same day'; END IF;
 IF NOT EXISTS (SELECT 1 FROM notifications WHERE user_id=current_setting('t.manager_uid')::uuid AND type='vehicles_expiry_insurance:15') THEN RAISE EXCEPTION 'Transport Manager must get the alert'; END IF;
END $$;
""")
