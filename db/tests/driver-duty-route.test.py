"""Drivers: own duty rule, car during the duty, route seen only by their transport manager. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/driver-duty-route.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='transport', unit_id=(SELECT id FROM units WHERE status='active' LIMIT 1) WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
DELETE FROM self_attendance_punches WHERE candidate_id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
DELETE FROM candidate_reporting_managers WHERE candidate_id=tt.fill('{driver}')::uuid;
INSERT INTO candidate_reporting_managers(candidate_id,manager_id) VALUES (tt.fill('{driver}')::uuid,tt.fill('{manager}')::uuid);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('driver rule: anywhere with a photo','anywhere|true',tt.act('driver',$q$SELECT (r->>'mode')||'|'||(r->>'require_selfie') FROM my_attendance_location_rule() r$q$));
SELECT tt.chk('the transport manager keeps the office rule','t%',tt.see($q$SELECT attendance_rule_key(id)=role_key FROM candidates WHERE id='{manager}'$q$));
SELECT tt.chk('no photo, no duty','ERR: A face photo is required%',tt.act('driver',$q$INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng,check_in_accuracy) VALUES('{driver}',current_date,now(),18.5,73.8,10)$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng) SELECT x::uuid,(now() at time zone 'Asia/Kolkata')::date,now()-interval '1 hour',18.5,73.8 FROM (VALUES (tt.fill('{driver}')),(tt.fill('{driver2}'))) v(x);
SET LOCAL session_replication_role = origin;
DELETE FROM driver_trips WHERE driver_id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a driver cannot give himself a car','ERR:%',tt.act('driver',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,to_location) VALUES('{driver}','{v1}',(now() at time zone 'Asia/Kolkata')::date,'Me')$q$));
SELECT tt.chk('no fuel for a car that was not given','f%',tt.act('driver',$q$SELECT transport_driver_vehicle_ok('{driver}','{v1}')$q$));
SELECT tt.chk('manager gives the car','%',tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,to_location) VALUES('{driver}','{v1}',(now() at time zone 'Asia/Kolkata')::date,'Baner')$q$));
SELECT tt.chk('driver is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id=get_user_id_by_candidate('{driver}') AND title='New duty: please accept' AND created_at>=now()$q$));
SELECT tt.chk('fuel can be entered for it','t%',tt.act('driver',$q$SELECT transport_driver_vehicle_ok('{driver}','{v1}')$q$));
SELECT tt.chk('map: waiting for reply, with the phone number','pending|true|true',tt.act('manager',$q$SELECT (p->>'trip_status')||'|'||(p->>'trip_assigned_at' IS NOT NULL)||'|'||(p->>'mobile' IS NOT NULL) FROM jsonb_array_elements(work_map_people('transport')->'rows') p WHERE p->>'id'='{driver}'$q$));
SELECT tt.chk('no alert in the first 10 minutes','0',tt.see($q$SELECT transport_trips_unanswered_tick()$q$));
UPDATE driver_trips SET assigned_at=now()-interval '11 minutes', start_time=NULL WHERE driver_id=tt.fill('{driver}')::uuid;
UPDATE driver_trips SET start_time=(now() at time zone 'Asia/Kolkata')::time WHERE driver_id=tt.fill('{driver}')::uuid;
SELECT tt.chk('unanswered: one alert','1',tt.see($q$SELECT transport_trips_unanswered_tick()$q$));
SELECT tt.chk('unanswered: not twice','0',tt.see($q$SELECT transport_trips_unanswered_tick()$q$));
SELECT tt.chk('manager is told to call','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id=get_user_id_by_candidate('{manager}') AND type='vehicles_trip_unanswered' AND created_at>=now()$q$));
SELECT tt.chk('manager reminds','%',tt.act('manager',$q$SELECT transport_trip_remind(id) FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('second reminder at once refused','ERR: A reminder was just sent%',tt.act('manager',$q$SELECT transport_trip_remind(id) FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('a driver cannot remind','ERR: You cannot remind%',tt.act('driver',$q$SELECT transport_trip_remind(id) FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('driver accepts','accepted',tt.act('driver',$q$SELECT transport_trip_action(id,'accept') FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('manager hears it','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id=get_user_id_by_candidate('{manager}') AND title='Driver accepted the duty' AND created_at>=now()$q$));
UPDATE driver_trips SET accepted_at=now()-interval '40 minutes', start_time=NULL WHERE driver_id=tt.fill('{driver}')::uuid;
SELECT tt.chk('standing still stays accepted','accepted',tt.act('driver',$q$SELECT (SELECT status FROM driver_trips WHERE driver_id='{driver}') FROM transport_track_add(jsonb_build_array(jsonb_build_object('lat',18.5,'lng',73.8,'accuracy',12,'at',now()-interval '31 min'),jsonb_build_object('lat',18.501,'lng',73.8,'accuracy',12,'at',now()-interval '30 min')))$q$));
SELECT tt.chk('route points saved','2',tt.act('driver',$q$SELECT transport_track_add(jsonb_build_array(jsonb_build_object('lat',18.5,'lng',73.8,'accuracy',12,'at',now()-interval '20 min'),jsonb_build_object('lat',18.51,'lng',73.81,'accuracy',12,'at',now()-interval '10 min'),
  jsonb_build_object('lat',18.6,'lng',73.9,'accuracy',900,'at',now()-interval '9 min'),jsonb_build_object('lat',18.6,'lng',73.9,'accuracy',10,'at',now()-interval '5 hours'),jsonb_build_object('lat',18.6,'lng',73.9,'accuracy',10,'at',now()+interval '1 hour')))$q$));
SELECT tt.chk('moving = in transit','started',tt.see($q$SELECT status FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('manager hears in transit','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id=get_user_id_by_candidate('{manager}') AND title='Driver is in transit' AND created_at>=now()$q$));
SELECT tt.chk('a guard cannot send a route','ERR: Only drivers%',tt.act('nobody',$q$SELECT transport_track_add('[]')$q$));
SELECT tt.chk('tables closed to the API','ERR: permission denied%',tt.act('driver',$q$SELECT count(*) FROM driver_track_points$q$));
SELECT tt.chk('manager sees route and the car','4|1',tt.act('manager',$q$SELECT jsonb_array_length(d->'points')||'|'||jsonb_array_length(d->'cars') FROM transport_driver_day('{driver}') d$q$));
SELECT tt.chk('admin sees it','4',tt.act('admin',$q$SELECT jsonb_array_length(transport_driver_day('{driver}')->'points')$q$));
SELECT tt.chk('another manager does not','ERR: This driver is not in your team%',tt.act('manager2',$q$SELECT transport_driver_day('{driver}')$q$));
SELECT tt.chk('field officer does not','ERR: This driver is not in your team%',tt.act('fo',$q$SELECT transport_driver_day('{driver}')$q$));
SELECT tt.chk('HR does not','ERR: This driver is not in your team%',tt.act('nobody',$q$SELECT transport_driver_day('{driver}')$q$));
SELECT tt.chk('map names the car',tt.see($q$SELECT vehicle_number FROM vehicles WHERE id='{v1}'$q$),tt.act('manager',$q$SELECT p->>'vehicle_number' FROM jsonb_array_elements(work_map_people('transport')->'rows') p WHERE p->>'id'='{driver}'$q$));
SELECT tt.chk('drivers stay off the Radar','0',tt.act('admin',$q$SELECT count(*) FROM jsonb_array_elements(work_map_people('radar')->'rows') p WHERE p->>'id'='{driver}'$q$));
SELECT tt.chk('ride completed','completed',tt.act('driver',$q$SELECT transport_trip_action(id,'complete') FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date) VALUES('{driver2}','{v2}',(now() at time zone 'Asia/Kolkata')::date)$q$);
SELECT tt.chk('driver cannot go','declined',tt.act('driver2',$q$SELECT transport_trip_action(id,'decline','Not well') FROM driver_trips WHERE driver_id='{driver2}'$q$));
SELECT tt.chk('manager sees the reason','declined|Not well',tt.act('admin',$q$SELECT (p->>'trip_status')||'|'||(p->>'trip_reason') FROM jsonb_array_elements(work_map_people('transport')->'rows') p WHERE p->>'id'='{driver2}'$q$));
"""
t.run("driver-duty-route", CHECKS, trips=False)
