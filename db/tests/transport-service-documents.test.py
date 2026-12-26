"""Service history is kept as proof; the overview uses the real latest odometer."""
from transport_test_common import run

run("Transport service history", r"""
SELECT tt.put('s', tt.act('manager',$q$INSERT INTO vehicle_services(vehicle_id,service_date,odometer_km,odometer_photo_path,workshop,cost,next_due_km) VALUES('{v1}','{today}',987654,'vehicles/x/service/odo.jpg','Test workshop',2500,992654) RETURNING id$q$));
SELECT tt.chk('manager saves a service','________-%',tt.fill('{s}'));
SELECT tt.chk('no odometer photo','ERR: %check constraint%',tt.act('manager',$q$INSERT INTO vehicle_services(vehicle_id,service_date,odometer_km,odometer_photo_path) VALUES('{v1}','{today}',10,'')$q$));
SELECT tt.chk('proof km cannot change','ERR: Saved service proof%',tt.act('manager',$q$UPDATE vehicle_services SET odometer_km=1 WHERE id='{s}'$q$));
SELECT tt.chk('a note can','1 rows',tt.act('manager',$q$UPDATE vehicle_services SET notes='Brakes checked' WHERE id='{s}'$q$));
SELECT tt.act('admin',$q$DELETE FROM vehicle_services WHERE id='{s}'$q$);
SELECT tt.chk('nobody can delete it, not even the admin','1',tt.see($q$SELECT count(*) FROM vehicle_services WHERE id='{s}'$q$));
SELECT tt.chk('overview: latest km and next due','987654|992654',tt.act('manager',$q$SELECT (x->>'latest_km')||'|'||(x->>'next_due_km') FROM jsonb_array_elements(public.transport_vehicle_overview()) x WHERE x->>'id'='{v1}'$q$));
SELECT tt.chk('driver reads no service history','0',tt.act('driver',$q$SELECT count(*) FROM vehicle_services$q$));
SELECT tt.act('manager',$q$UPDATE vehicles SET enabled=false WHERE id='{v3}'$q$);
SELECT tt.chk('switching a vehicle off is dated','true',tt.see($q$SELECT (disabled_at IS NOT NULL)::text FROM vehicles WHERE id='{v3}'$q$));
SELECT tt.act('manager',$q$UPDATE vehicles SET enabled=true WHERE id='{v3}'$q$);
SELECT tt.chk('switching it on clears the date','true',tt.see($q$SELECT (disabled_at IS NULL)::text FROM vehicles WHERE id='{v3}'$q$));
""")
