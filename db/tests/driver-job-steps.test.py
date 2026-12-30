"""Driver job steps (drop only / round trip), fuel on the job, and a manager's exit request. LOCAL test database only, rolled back."""
import transport_test_common as t

CHECKS = r"""
SELECT tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,to_location,trip_kind,passengers) VALUES('{driver}','{v1}','{today}','Airport','round_trip','Two guests')$q$);
SELECT tt.put('t',(SELECT id::text FROM driver_trips WHERE driver_id=tt.fill('{driver}')::uuid));
SELECT tt.chk('no step before the ride starts','ERR:%',tt.act('driver',$q$SELECT transport_ride_step('{t}','reached')$q$));
SELECT tt.act('driver',$q$SELECT transport_trip_action('{t}','accept')$q$);
SELECT tt.act('driver',$q$SELECT transport_trip_action('{t}','start')$q$);
SELECT tt.chk('no waiting before reached','ERR:%',tt.act('driver',$q$SELECT transport_ride_step('{t}','waiting')$q$));
SELECT tt.chk('another driver cannot','ERR:%',tt.act('driver2',$q$SELECT transport_ride_step('{t}','reached')$q$));
SELECT tt.chk('reached','%',tt.act('driver',$q$SELECT transport_ride_step('{t}','reached')$q$));
SELECT tt.put('at',(SELECT reached_at::text FROM driver_trips WHERE id=tt.fill('{t}')::uuid));
SELECT tt.act('driver',$q$SELECT transport_ride_step('{t}','reached')$q$);
SELECT tt.chk('a second tap changes nothing','t%',tt.see($q$SELECT reached_at='{at}' FROM driver_trips WHERE id='{t}'$q$));
SELECT tt.chk('the manager is told once','1',tt.notes('manager','vehicles_trip_reached'));
SELECT tt.act('driver',$q$SELECT transport_ride_step('{t}','waiting')$q$);
SELECT tt.act('driver',$q$SELECT transport_ride_step('{t}','return')$q$);
SELECT tt.chk('waiting and return are saved','true',tt.see($q$SELECT (waiting_at IS NOT NULL AND return_at IS NOT NULL)::text FROM driver_trips WHERE id='{t}'$q$));
SELECT tt.chk('fuel with litres, amount and slip only','%-%',tt.exp('driver','fuel','1500.55','Cash','{"quantity":"15"}'));
SELECT tt.chk('fuel sits on the job and waits for approval','submitted|1500.55',tt.see($q$SELECT status||'|'||amount FROM vehicle_fuel_entries WHERE trip_id='{t}'$q$));
SELECT tt.chk('completed','completed',tt.act('driver',$q$SELECT transport_trip_action('{t}','complete')$q$));
SELECT tt.chk('no step after the end','ERR:%',tt.act('driver',$q$SELECT transport_ride_step('{t}','return')$q$));
SELECT tt.chk('unknown kind refused','ERR:%',tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,to_location,trip_kind) VALUES('{driver}','{v2}','{today}','X','other')$q$));
SELECT tt.act('manager2',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date,to_location,trip_kind) VALUES('{driver2}','{v2}','{today}','Mall','one_way')$q$);
SELECT tt.put('t2',(SELECT id::text FROM driver_trips WHERE driver_id=tt.fill('{driver2}')::uuid));
SELECT tt.act('driver2',$q$SELECT transport_trip_action('{t2}','accept')$q$); SELECT tt.act('driver2',$q$SELECT transport_trip_action('{t2}','start')$q$);
SELECT tt.act('driver2',$q$SELECT transport_ride_step('{t2}','reached')$q$);
SELECT tt.chk('one way has no return','ERR:%',tt.act('driver2',$q$SELECT transport_ride_step('{t2}','return')$q$));
-- exit requests (the old claim.sub is emptied so that finding the recruiters can look as each person): two recruiters, one per side
SELECT tt.put('why',(SELECT id::text FROM offboarding_reasons WHERE name='Resignation'));
SET LOCAL session_replication_role = replica;
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) SELECT 'employee',tt.fill('{'||w||'}')::uuid,'recruitment',s,true,true FROM (VALUES ('nobody',''),('nobody','staff_hiring'),('fo',''),('fo','field_hiring')) x(w,s);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('not of another team','ERR: You can ask only%',tt.act('manager',$q$SELECT team_exit_request('{driver2}','{today}','{why}')$q$));
SELECT tt.chk('not for myself','ERR: You can ask only%',tt.act('manager',$q$SELECT team_exit_request('{manager}','{today}','{why}')$q$));
SELECT tt.chk('a reason is needed','ERR: Choose the reason%',tt.act('manager',$q$SELECT team_exit_request('{driver}','{today}',NULL)$q$));
SELECT tt.put('x',tt.act('manager',$q$SELECT team_exit_request('{driver}','{today}','{why}','Moving home') FROM set_config('request.jwt.claim.sub','',true)$q$));
SELECT tt.chk('asked','%-%-%',tt.fill('{x}'));
SELECT tt.chk('a double tap is the same request',tt.fill('{x}'),tt.act('manager',$q$SELECT team_exit_request('{driver}','{today}','{why}')$q$));
SELECT tt.chk('the driver still works','true',tt.see($q$SELECT is_enabled::text FROM candidates WHERE id='{driver}'$q$));
SELECT tt.chk('the staff recruiter is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{nobody_uid}' AND title LIKE 'Exit request: %'$q$));
SELECT tt.chk('the guard recruiter is not','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{fo_uid}' AND title LIKE 'Exit request: %'$q$));
SELECT tt.chk('staff recruiter lists it','1',tt.act('nobody',$q$SELECT jsonb_array_length(team_exit_list('hiring'))$q$));
SELECT tt.chk('guard recruiter does not','0',tt.act('fo',$q$SELECT jsonb_array_length(team_exit_list('hiring'))$q$));
SELECT tt.chk('guard recruiter cannot decline','ERR: This request is not with you%',tt.act('fo',$q$SELECT team_exit_decline('{x}','no')$q$));
SELECT tt.chk('decline needs a reason','ERR: Say why%',tt.act('nobody',$q$SELECT team_exit_decline('{x}',' ')$q$));
SELECT tt.chk('no direct write','ERR: permission denied%',tt.act('manager',$q$UPDATE team_exit_requests SET status='done'$q$));
SELECT tt.act('nobody',$q$SELECT team_exit_decline('{x}','Notice period')$q$);
SELECT tt.chk('the manager reads the reason','declined|Notice period',tt.act('manager',$q$SELECT (team_exit_list('mine')->0->>'status')||'|'||(team_exit_list('mine')->0->>'decision_note')$q$));
SELECT tt.put('y',tt.act('manager',$q$SELECT team_exit_request('{driver}','{today}','{why}')$q$));
SELECT tt.act('manager',$q$SELECT team_exit_cancel('{y}')$q$);
SELECT tt.chk('taken back','cancelled',tt.see($q$SELECT status FROM team_exit_requests WHERE id='{y}'$q$));
SELECT tt.put('z',tt.act('manager',$q$SELECT team_exit_request('{driver}','{today}','{why}')$q$));
UPDATE candidates SET offboarding_details='{"collection_status":"pending"}' WHERE id=tt.fill('{driver}')::uuid;
SELECT tt.chk('collecting = started','started',tt.see($q$SELECT status FROM team_exit_requests WHERE id='{z}'$q$));
SELECT tt.chk('too late to take back','ERR: The exit has already started%',tt.act('manager',$q$SELECT team_exit_cancel('{z}')$q$));
UPDATE candidates SET is_enabled=false,status='inactive' WHERE id=tt.fill('{driver}')::uuid;
SELECT tt.chk('offboarded = done','done',tt.see($q$SELECT status FROM team_exit_requests WHERE id='{z}'$q$));
SELECT tt.chk('the manager heard: declined, started, done','3',tt.notes('manager','own_exit_request'));
"""
t.run("driver-job-steps", CHECKS, trips=False)
