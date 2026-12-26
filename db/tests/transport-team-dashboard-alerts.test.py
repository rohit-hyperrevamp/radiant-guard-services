"""Drivers register, leadership card, and the daily insurance / PUC alert (one digest a day per person)."""
from transport_test_common import run

run("Transport team, dashboard and alerts", r"""
INSERT INTO public.vehicle_insurances(vehicle_id,insurance_company,policy_number,start_date,end_date,enabled) VALUES (tt.fill('{v1}')::uuid,'Test Insurer','TEST-POL',tt.fill('{today}')::date-350,tt.fill('{today}')::date+15,true);
SELECT tt.chk('register lists the driver with his manager','Test manager',tt.act('manager',$q$SELECT d->'managers'->0->>'full_name' FROM jsonb_array_elements(public.transport_drivers_register()->'drivers') d WHERE d->>'id'='{driver}'$q$));
SELECT tt.chk('leadership card has every figure','true',tt.act('manager',$q$SELECT public.transport_dashboard_summary(30) ?& ARRAY['active','added','removed','expiring','to_review','owed','recharges_open']$q$));
SELECT tt.chk('insurance ending in 15 days shows','insurance',tt.act('manager',$q$SELECT x->>'kind' FROM jsonb_array_elements(public.transport_dashboard_summary(30)->'expiring') x WHERE x->>'vehicle_id'='{v1}'$q$));
SELECT tt.put('n', public.send_vehicle_expiry_alerts()::text);
SELECT tt.chk('manager gets the alert','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{manager_uid}' AND type LIKE 'vehicles\_expiry\_insurance:%'$q$));
SELECT tt.chk('driver and people without Transport do not','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id IN ('{driver_uid}','{nobody_uid}') AND type LIKE 'vehicles\_expiry\_%'$q$));
SELECT tt.chk('not repeated the same day','0',public.send_vehicle_expiry_alerts()::text);
""")
