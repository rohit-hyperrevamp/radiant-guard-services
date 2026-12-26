"""Who can see and do what in Transport (access, private files, team rules)."""
import os
import pathlib
import re

from transport_test_common import run

ROOT = pathlib.Path(os.environ.get("RADIANT_REPO") or pathlib.Path(__file__).resolve().parents[2])
core = ROOT / "db/prod-migrations/20261212160001_transport_core.sql"
files = ""
if core.exists():  # a local copy usually has no storage policies: put the repo's own there, inside this transaction
    text = core.read_text()
    pol = re.findall(r'CREATE POLICY "transport files \w+" ON storage\.objects.*?;\n', text, re.S)
    drop = re.findall(r'DROP POLICY IF EXISTS "transport files \w+" ON storage\.objects;', text)
    files = "ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;\n" + "\n".join(drop + pol) + r"""
INSERT INTO storage.objects(bucket_id,name) VALUES ('transport-files',tt.fill('people/{driver_uid}/bill.jpg')),('transport-files','vehicles/x/rc.jpg');
SELECT tt.chk('files: driver opens only his own proofs','1',tt.act('driver',$q$SELECT count(*) FROM storage.objects WHERE bucket_id='transport-files'$q$));
SELECT tt.chk('files: other driver opens none','0',tt.act('driver2',$q$SELECT count(*) FROM storage.objects WHERE bucket_id='transport-files'$q$));
SELECT tt.chk('files: person without Transport opens none','0',tt.act('nobody',$q$SELECT count(*) FROM storage.objects WHERE bucket_id='transport-files'$q$));
SELECT tt.chk('files: manager opens both','2',tt.act('manager',$q$SELECT count(*) FROM storage.objects WHERE bucket_id='transport-files'$q$));
SELECT tt.chk('files: driver cannot save in another folder','ERR: %row-level security%',tt.act('driver',$q$INSERT INTO storage.objects(bucket_id,name) VALUES('transport-files','people/{driver2_uid}/x.jpg')$q$));
"""

run("Transport access", files + r"""
SELECT tt.chk('driver counts as driver','true',tt.act('driver',$q$SELECT public.transport_is_driver('{driver}')$q$));
SELECT tt.chk('driver picks only vehicles from his trips','TEST01',tt.act('driver',$q$SELECT string_agg(x->>'vehicle_number',',') FROM jsonb_array_elements(public.transport_my_vehicles()) x$q$));
SELECT tt.chk('driver vehicle list holds no papers','false',tt.act('driver',$q$SELECT public.transport_my_vehicles()->0 ? 'insurance_end'$q$));
SELECT tt.chk('driver sees his own manager','Test manager',tt.act('driver',$q$SELECT public.transport_my_managers()->0->>'full_name'$q$));
SELECT tt.chk('driver reads no vehicles / FASTag logins / insurance','0',tt.act('driver',$q$SELECT (SELECT count(*) FROM vehicles)+(SELECT count(*) FROM vehicle_fastags)+(SELECT count(*) FROM vehicle_insurances)$q$));
SELECT tt.chk('driver gets no leadership card','(null)',tt.act('driver',$q$SELECT public.transport_dashboard_summary(30)$q$));
SELECT tt.chk('driver gets no fleet overview','[]',tt.act('driver',$q$SELECT public.transport_vehicle_overview()$q$));
SELECT tt.chk('driver gets no drivers register','ERR: %cannot see%',tt.act('driver',$q$SELECT public.transport_drivers_register()$q$));
SELECT tt.chk('driver cannot change the team','ERR: %',tt.act('driver',$q$INSERT INTO transport_team_members VALUES('{manager2}','{driver}')$q$));
SELECT tt.chk('driver cannot rename transport people','ERR: %cannot edit%',tt.act('driver',$q$SELECT public.transport_update_person('{driver}','{"alt_mobile":"9999999999"}')$q$));
SELECT tt.chk('no Transport: '||k,w,tt.act('nobody',q)) FROM (VALUES
 ('vehicles list','[]','SELECT public.transport_my_vehicles()'),('leadership card','(null)','SELECT public.transport_dashboard_summary(30)'),
 ('fleet overview','[]','SELECT public.transport_vehicle_overview()'),('drivers register','ERR: %cannot see%','SELECT public.transport_drivers_register()'),
 ('trip booking','ERR: %cannot book%','SELECT public.transport_trip_options(current_date)'),('places','{"units": [], "customers": []}','SELECT public.transport_trip_places()'),
 ('vehicles, trips, expenses, tolls, requests, team rows','0','SELECT (SELECT count(*) FROM vehicles)+(SELECT count(*) FROM driver_trips)+(SELECT count(*) FROM vehicle_fuel_entries)+(SELECT count(*) FROM fastag_transactions)+(SELECT count(*) FROM fastag_recharge_requests)+(SELECT count(*) FROM transport_team_members)'),
 ('review','ERR: %cannot review%','SELECT public.transport_review_expenses(ARRAY[gen_random_uuid()],''approve'')'),
 ('travel rate','ERR: %cannot change%','SELECT public.fo_travel_set_rate(''bike'',5)'),
 ('adding an expense row','ERR: %','INSERT INTO vehicle_fuel_entries(vehicle_id,amount) VALUES(''{v1}'',5)')) x(k,w,q);
SELECT tt.chk('no Transport: submitting an expense','ERR: Only drivers%',tt.exp('nobody','parking','50','Cash'));
SELECT tt.chk('no Transport: toll','ERR: Only drivers%',tt.act('nobody',$q$SELECT public.transport_log_fastag_toll('{"amount":5,"vehicle_id":"{v1}"}')$q$));
SELECT tt.chk('no Transport: recharge request','ERR: Only drivers%',tt.act('nobody',$q$SELECT public.transport_request_fastag_recharge('{v1}')$q$));
SELECT tt.chk('view only: sees vehicles','3',tt.act('viewer',$q$SELECT count(*) FROM vehicles WHERE vehicle_number LIKE 'TEST0%' AND enabled$q$));
SELECT tt.chk('view only: cannot review','ERR: %cannot review%',tt.act('viewer',$q$SELECT public.transport_review_expenses(ARRAY[gen_random_uuid()],'approve')$q$));
SELECT tt.chk('view only: cannot change a vehicle','0 rows',tt.act('viewer',$q$UPDATE vehicles SET notes='x' WHERE id='{v1}'$q$));
SELECT tt.chk('manager ids stay private','ERR: permission denied%',tt.act('driver',$q$SELECT count(*) FROM public.transport_manager_user_ids('{driver}')$q$));
SELECT tt.chk('manager adds a driver to a team','1 rows',tt.act('manager',$q$INSERT INTO transport_team_members VALUES('{manager}','{driver2}')$q$));
SELECT tt.chk('a manager without Transport is refused','ERR: This person cannot open Transport%',tt.act('manager',$q$INSERT INTO transport_team_members VALUES('{nobody}','{driver}')$q$));
SELECT tt.chk('nobody manages himself','ERR: A manager cannot%',tt.act('manager',$q$INSERT INTO transport_team_members VALUES('{manager}','{manager}')$q$));
SELECT tt.chk('signed-out visitor','false',has_function_privilege('anon','public.transport_submit_expense(jsonb)','execute')::text);
""")
