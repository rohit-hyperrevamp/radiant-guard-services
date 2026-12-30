"""Live location during the duty: key per duty, nothing outside it, right viewers only. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/duty-live-tracking.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='transport', unit_id=(SELECT id FROM units WHERE status='active' LIMIT 1) WHERE id=tt.fill('{driver}')::uuid;
UPDATE candidates SET role_key='field_officer' WHERE id=tt.fill('{fo}')::uuid;
UPDATE candidates SET role_key='guard', non_billable=false, unit_id=(SELECT id FROM units WHERE status='active' LIMIT 1) WHERE id=tt.fill('{nobody}')::uuid;
DELETE FROM attendance_location_overrides WHERE candidate_id IN (tt.fill('{driver}')::uuid,tt.fill('{fo}')::uuid,tt.fill('{nobody}')::uuid);
DELETE FROM self_attendance_punches WHERE candidate_id IN (tt.fill('{driver}')::uuid,tt.fill('{fo}')::uuid,tt.fill('{nobody}')::uuid);
DELETE FROM candidate_reporting_managers WHERE candidate_id=tt.fill('{driver}')::uuid;
INSERT INTO candidate_reporting_managers(candidate_id,manager_id) VALUES (tt.fill('{driver}')::uuid,tt.fill('{manager}')::uuid);
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.pt(la numeric, mins int, acc numeric DEFAULT 10) RETURNS jsonb LANGUAGE sql AS $x$ SELECT jsonb_build_object('lat',la,'lng',73.8,'accuracy',acc,'at',now()-make_interval(mins=>mins)) $x$;
CREATE TABLE tt.k(who text, key text);
SELECT tt.chk('no duty, no key','(null)',tt.act('nobody',$q$SELECT duty_track_start()::text$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng) SELECT x::uuid,(now() at time zone 'Asia/Kolkata')::date,now()-interval '2 hours',18.5,73.8 FROM (VALUES (tt.fill('{driver}')),(tt.fill('{fo}')),(tt.fill('{nobody}'))) v(x);
SET LOCAL session_replication_role = origin;
INSERT INTO tt.k SELECT 'guard',tt.act('nobody',$q$SELECT duty_track_start()->>'key'$q$);
INSERT INTO tt.k SELECT 'fo',tt.act('fo',$q$SELECT duty_track_start()->>'key'$q$);
INSERT INTO tt.k SELECT 'driver',tt.act('driver',$q$SELECT duty_track_start()->>'key'$q$);
SELECT tt.chk('three different long keys','3|64',(SELECT count(DISTINCT key)||'|'||min(length(key)) FROM tt.k));
SELECT tt.chk('the key itself is not stored','0',(SELECT count(*)::text FROM duty_track_sessions s JOIN tt.k k ON encode(s.key_hash,'escape')=k.key));
SELECT tt.chk('a signed-in person cannot push','ERR: permission denied%',tt.act('nobody',$q$SELECT duty_track_push('x','[]')$q$));
SELECT tt.chk('a signed-in person cannot read keys','ERR: permission denied%',tt.act('nobody',$q$SELECT count(*) FROM duty_track_sessions$q$));
SELECT tt.chk('wrong key = stop','true',(SELECT duty_track_push(repeat('0',64),'[]')->>'stop'));
SELECT tt.chk('guard: only good points inside the duty','2|false',(SELECT (r->>'saved')||'|'||(r->>'stop') FROM duty_track_push((SELECT key FROM tt.k WHERE who='guard'),
  jsonb_build_array(tt.pt(18.50,60),tt.pt(18.51,30),tt.pt(18.6,20,900),tt.pt(18.6,300),tt.pt(18.6,-60)),tt.pt(18.52,1),77,true,'Cellular') r));
SELECT tt.chk('guard: live position, battery','18.520000|77|true|Cellular',tt.see($q$SELECT last_lat||'|'||battery_pct||'|'||battery_charging||'|'||network_type FROM self_attendance_punches WHERE candidate_id='{nobody}' AND check_out_at IS NULL$q$));
SELECT tt.chk('the same batch twice is saved once','0',(SELECT r->>'saved' FROM duty_track_push((SELECT key FROM tt.k WHERE who='guard'),jsonb_build_array(tt.pt(18.50,60),tt.pt(18.51,30))) r));
SELECT tt.chk('an older batch does not move the live position back','18.520000',tt.see($q$SELECT last_lat FROM self_attendance_punches WHERE candidate_id='{nobody}' AND check_out_at IS NULL$q$));
SELECT tt.chk('field officer: goes to the Radar trail','2',(SELECT r->>'saved' FROM duty_track_push((SELECT key FROM tt.k WHERE who='fo'),jsonb_build_array(tt.pt(18.50,60),tt.pt(18.51,30))) r));
SELECT tt.chk('trail rows','2',tt.see($q$SELECT count(*) FROM field_track_points WHERE candidate_id='{fo}' AND recorded_at>now()-interval '2 hours'$q$));
SELECT tt.chk('admin sees the guard live','18.520000|telemetry',tt.act('admin',$q$SELECT (p->>'lat')||'|'||(p->>'location_source') FROM jsonb_array_elements(work_map_people('radar')->'rows') p WHERE p->>'id'='{nobody}'$q$));
SELECT tt.chk('admin opens the guard route','2',tt.act('admin',$q$SELECT jsonb_array_length(duty_day_route('{nobody}')->'points')$q$));
SELECT tt.chk('a colleague does not','ERR: You cannot see%',tt.act('driver',$q$SELECT duty_day_route('{nobody}')$q$));
SET LOCAL session_replication_role = replica;
DELETE FROM access_overrides WHERE scope_type='employee' AND scope_id::text=tt.fill('{manager}') AND module_key='field_sense';
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve) VALUES('employee',tt.fill('{manager}')::uuid,'field_sense','',false,false,false,false);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a manager without Radar does not see guards','ERR: You cannot see%',tt.act('manager',$q$SELECT duty_day_route('{nobody}')$q$));
SELECT tt.chk('drivers never open here','ERR: You cannot see%',tt.act('admin',$q$SELECT duty_day_route('{driver}')$q$));
SELECT tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date) VALUES('{driver}','{v1}',(now() at time zone 'Asia/Kolkata')::date)$q$);
SELECT tt.act('driver',$q$SELECT transport_trip_action(id,'accept') FROM driver_trips WHERE driver_id='{driver}'$q$);
UPDATE driver_trips SET accepted_at=now()-interval '40 minutes' WHERE driver_id=tt.fill('{driver}')::uuid;
SELECT tt.chk('driver with the phone locked: route saved','2',(SELECT r->>'saved' FROM duty_track_push((SELECT key FROM tt.k WHERE who='driver'),jsonb_build_array(tt.pt(18.50,30),tt.pt(18.51,20))) r));
SELECT tt.chk('and the ride is in transit','started',tt.see($q$SELECT status FROM driver_trips WHERE driver_id='{driver}'$q$));
SELECT tt.chk('manager is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id=get_user_id_by_candidate('{manager}') AND title='Driver is in transit' AND created_at>=now()$q$));
SELECT tt.chk('manager opens the route','2',tt.act('manager',$q$SELECT jsonb_array_length(transport_driver_day('{driver}')->'points')$q$));
INSERT INTO attendance_location_overrides(candidate_id,mode,radar_track) VALUES (tt.fill('{fo}')::uuid,'anywhere',false) ON CONFLICT (candidate_id) DO UPDATE SET radar_track=false;
SELECT tt.chk('switched off for a person = stop','true',(SELECT duty_track_push((SELECT key FROM tt.k WHERE who='fo'),'[]')->>'stop'));
SET LOCAL session_replication_role = replica;
UPDATE self_attendance_punches SET check_out_at=now()-interval '10 minutes' WHERE candidate_id=tt.fill('{nobody}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('duty ended: late points of the duty saved, later ones not, stop','1|true',(SELECT (r->>'saved')||'|'||(r->>'stop') FROM duty_track_push((SELECT key FROM tt.k WHERE who='guard'),jsonb_build_array(tt.pt(18.53,15),tt.pt(18.54,5)),tt.pt(18.9,1)) r));
SELECT tt.chk('live position frozen after the duty','18.520000',tt.see($q$SELECT last_lat FROM self_attendance_punches WHERE candidate_id='{nobody}'$q$));
SELECT tt.chk('no new key after the duty','(null)',tt.act('nobody',$q$SELECT duty_track_start()::text$q$));
"""
t.run("duty-live-tracking", CHECKS, trips=False)
