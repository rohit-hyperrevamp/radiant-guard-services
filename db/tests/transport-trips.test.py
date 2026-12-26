"""Trips: no double booking of driver or vehicle, driver's own actions, km rules, notices."""
from transport_test_common import run

run("Transport trips", r"""
CREATE FUNCTION tt.trip(_who text,_d text,_v text,_s text,_e text,_to text) RETURNS text LANGUAGE sql AS $$ SELECT tt.act(_who, format(
 'INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,start_time,end_time,to_location,purpose_kind) VALUES(%L,%L,%L::date+1,%L,%L,%L,''site_visit'') RETURNING id',
 tt.fill('{'||_d||'}'),nullif(tt.fill('{'||_v||'}'),'{}'),tt.fill('{today}'),_s,_e,_to)) $$;
SELECT tt.put('t', tt.trip('manager','driver','v1','10:00','12:00','Test site'));
SELECT tt.chk('manager books a trip','________-%',tt.fill('{t}'));
SELECT tt.chk('same driver, other vehicle, overlapping','ERR: This driver already has a trip%',tt.trip('manager','driver','v2','11:00','13:00','Clash'));
SELECT tt.chk('same vehicle, other driver, overlapping','ERR: This vehicle already has a trip%',tt.trip('manager','driver2','v1','11:30',NULL,'Clash'));
SELECT tt.chk('no times = whole day, clashes','ERR: This driver already has a trip%',tt.trip('manager','driver','v2',NULL,NULL,'Clash'));
SELECT tt.chk('ends before it starts','ERR: The trip must end after%',tt.trip('manager','driver2','v2','12:00','11:00','Bad'));
SELECT tt.chk('switched-off vehicle','ERR: This vehicle is not in use%',tt.trip('manager','driver2','voff','15:00','16:00','Bad'));
SELECT tt.put('t2', tt.trip('manager','driver','v1','12:00','13:00','After'));
SELECT tt.chk('back to back is allowed','________-%',tt.fill('{t2}'));
SELECT tt.chk('moving a trip onto another is refused','ERR: This driver already has a trip%',tt.act('manager',$q$UPDATE driver_trips SET start_time='11:00' WHERE id='{t2}'$q$));
SELECT tt.chk('picker shows the busy driver','Test site 10:00',tt.act('manager',$q$SELECT x->>'busy_with' FROM jsonb_array_elements(public.transport_trip_options('{today}'::date+1,'10:30','11:00')->'drivers') x WHERE x->>'id'='{driver}'$q$));
SELECT tt.chk('picker shows the busy vehicle','Test site 10:00',tt.act('manager',$q$SELECT x->>'busy_with' FROM jsonb_array_elements(public.transport_trip_options('{today}'::date+1,'10:30','11:00')->'vehicles') x WHERE x->>'id'='{v1}'$q$));
SELECT tt.chk('driver cannot book','ERR: %',tt.trip('driver','driver','v1','18:00','19:00','Own'));
SELECT tt.chk('view-only person cannot book','ERR: %',tt.trip('viewer','driver','v1','18:00','19:00','X'));
SELECT tt.chk('driver told of both trips','2',tt.notes('driver','driver_trip'));
SELECT tt.chk('notice opens the trip',tt.fill('/admin/dashboard?trip={t}'),tt.see($q$SELECT link FROM notifications WHERE entity_id='{t}' AND type='driver_trip'$q$));
SELECT tt.chk('driver sees his trips only','3',tt.act('driver',$q$SELECT count(*) FROM driver_trips$q$));
SELECT tt.chk('other driver cannot act on it','ERR: This trip is not assigned%',tt.act('driver2',$q$SELECT public.transport_trip_action('{t}','accept')$q$));
SELECT tt.chk('driver cannot edit the row','0 rows',tt.act('driver',$q$UPDATE driver_trips SET to_location='x' WHERE id='{t}'$q$));
SELECT tt.chk('driver cannot cancel','ERR: You cannot cancel%',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','cancel')$q$));
SELECT tt.chk('accept','accepted',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','accept')$q$));
SELECT tt.chk('accept twice','ERR: This trip is accepted%',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','accept')$q$));
SELECT tt.chk('start','started',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','start','',1000)$q$));
SELECT tt.chk('end km below start km','ERR: End km cannot%',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','complete','',900)$q$));
SELECT tt.chk('complete','completed',tt.act('driver',$q$SELECT public.transport_trip_action('{t}','complete','',1040)$q$));
SELECT tt.chk('decline needs a reason','ERR: Tell your manager why%',tt.act('driver',$q$SELECT public.transport_trip_action('{t2}','decline','')$q$));
SELECT tt.chk('decline','declined',tt.act('driver',$q$SELECT public.transport_trip_action('{t2}','decline','Unwell')$q$));
SELECT tt.chk('manager told: accepted, started, completed, declined','4',tt.notes('manager','vehicles_trip_%'));
SELECT tt.chk('driver not told of his own actions','2',tt.notes('driver','%'));
SELECT tt.chk('declined time is free again','________-%',tt.trip('manager','driver2','v1','12:00','13:00','Reused'));
SELECT tt.chk('latest km comes from the trip','1040',tt.act('manager',$q$SELECT x->>'latest_km' FROM jsonb_array_elements(public.transport_vehicle_overview()) x WHERE x->>'id'='{v1}'$q$));
""")
