"""Random presence checks: number, overtime, OT duty, end of duty, photo look, "Guards to talk to", score. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/guard-checks.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
SELECT tt.put('u', (SELECT id::text FROM units WHERE status='active' AND is_billable LIMIT 1));
UPDATE units SET latitude=18.6, longitude=73.9, geofence_radius_m=200 WHERE id=tt.fill('{u}')::uuid;
UPDATE candidates SET role_key='field_officer', status='active', is_enabled=true WHERE id=tt.fill('{fo}')::uuid;
UPDATE candidates SET role_key='guard', status='active', is_enabled=true, non_billable=false, reports_to=NULL, unit_id=tt.fill('{u}')::uuid WHERE id IN (tt.fill('{nobody}')::uuid, tt.fill('{driver2}')::uuid);
DELETE FROM attendance_location_overrides WHERE candidate_id IN (tt.fill('{nobody}')::uuid, tt.fill('{driver2}')::uuid);
DELETE FROM candidate_units WHERE candidate_id IN (tt.fill('{nobody}')::uuid, tt.fill('{driver2}')::uuid);
DELETE FROM field_officer_scope WHERE unit_id=tt.fill('{u}')::uuid;
INSERT INTO field_officer_scope(candidate_id,unit_id,unit_name,is_primary) VALUES (tt.fill('{fo}')::uuid, tt.fill('{u}')::uuid,'x',true);
DELETE FROM employee_scope_assignments WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO employee_scope_assignments(candidate_id,scope_type,scope_id) VALUES (tt.fill('{fo}')::uuid,'unit',tt.fill('{u}'));
DELETE FROM presence_check_settings WHERE unit_id=tt.fill('{u}')::uuid;
INSERT INTO presence_check_settings(unit_id,enabled,checks_per_shift,min_gap_minutes,response_window_minutes,reminder_interval_minutes,max_reminders) VALUES (tt.fill('{u}')::uuid,true,4,30,15,15,2);
INSERT INTO storage.objects(bucket_id,name) VALUES ('attendance-selfies', tt.fill('{nobody}')||'/2026-01-01/presence-1.jpg') ON CONFLICT DO NOTHING;
CREATE FUNCTION tt.duty(h numeric) RETURNS uuid LANGUAGE plpgsql AS $x$ DECLARE i uuid; BEGIN
 PERFORM set_config('session_replication_role','replica',true);
 DELETE FROM presence_checks WHERE candidate_id=tt.fill('{nobody}')::uuid; DELETE FROM guard_talks WHERE candidate_id=tt.fill('{nobody}')::uuid;
 DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{nobody}')::uuid;
 INSERT INTO self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at) VALUES (tt.fill('{nobody}')::uuid,tt.fill('{u}')::uuid,(now()-make_interval(mins=>(h*60)::int))::date,now()-make_interval(mins=>(h*60)::int)) RETURNING id INTO i;
 PERFORM set_config('session_replication_role','origin',true); PERFORM tt.put('p',i::text); RETURN i; END $x$;
CREATE FUNCTION tt.st(_status text) RETURNS text LANGUAGE sql AS $x$ SELECT count(*)::text FROM presence_checks WHERE candidate_id=tt.fill('{nobody}')::uuid AND status=_status $x$;
SET LOCAL session_replication_role = origin;

SELECT tt.chk('six a duty may be saved','6',tt.act('admin',$q$SELECT (presence_check_save_settings('{u}',true,6,30,15,15,2)).checks_per_shift$q$));
SELECT tt.chk('seven may not','ERR: %',tt.act('admin',$q$SELECT presence_check_save_settings('{u}',true,7,30,15,15,2)$q$));
UPDATE presence_check_settings SET checks_per_shift=4 WHERE unit_id=tt.fill('{u}')::uuid;
SELECT tt.duty(0); SELECT presence_checks_schedule(tt.fill('{p}')::uuid);
SELECT tt.chk('four checks planned, all inside the duty, all different','4|4|t',(SELECT count(*)||'|'||count(DISTINCT due_at)||'|'||left(bool_and(due_at BETWEEN now()+interval '30 minutes' AND now()+interval '7.5 hours')::text,1) FROM presence_checks WHERE punch_id=tt.fill('{p}')::uuid));
SELECT tt.chk('the guard does not see future times','0',tt.act('nobody',$q$SELECT count(*) FROM presence_checks$q$));
UPDATE presence_checks SET due_at=now()-interval '1 minute' WHERE punch_id=tt.fill('{p}')::uuid AND seq=1;
SELECT presence_checks_tick();
SELECT tt.chk('it rings','1',tt.act('nobody',$q$SELECT jsonb_array_length(my_open_presence_checks())$q$));
SELECT tt.put('c',(SELECT id::text FROM presence_checks WHERE punch_id=tt.fill('{p}')::uuid AND status='pending'));
SELECT tt.chk('answer without a photo','ERR: %required%',tt.act('nobody',$q$SELECT presence_check_respond('{c}',18.6,73.9,10,NULL,NULL)$q$));
SELECT tt.chk('answer at the site','passed',tt.act('nobody',$q$SELECT presence_check_respond('{c}',18.6,73.9,10,'{nobody}/2026-01-01/presence-1.jpg','x')->>'status'$q$));
SELECT tt.chk('twice','ERR: %already done%',tt.act('nobody',$q$SELECT presence_check_respond('{c}',18.6,73.9,10,'{nobody}/2026-01-01/presence-1.jpg','x')$q$));
SELECT tt.chk('photo waits for the officer','1',tt.act('fo',$q$SELECT count(*) FROM jsonb_array_elements(guard_photos_to_check()) x WHERE x->>'id'='{c}'$q$));
SELECT tt.chk('notice of an answered check is read','0',(SELECT count(*)::text FROM notifications WHERE type='presence_check' AND entity_id=tt.fill('{c}') AND read_at IS NULL));
SELECT tt.chk('the guard cannot judge himself','ERR: You cannot%',tt.act('nobody',$q$SELECT guard_check_review('{c}',true,true,true)$q$));
SELECT tt.chk('another guard cannot','ERR: You cannot%',tt.act('driver2',$q$SELECT guard_check_review('{c}',true,true,true)$q$));
SELECT tt.chk('all three answers needed','ERR: Answer all three%',tt.act('fo',$q$SELECT guard_check_review('{c}',true,NULL,true)$q$));
SELECT tt.chk('not proper','true',tt.act('fo',$q$SELECT guard_check_review('{c}',false,false,true,'No cap')->>'ok'$q$));
SELECT tt.chk('is on the list with the reason','not_proper|Not in full uniform, Not shaven. No cap',tt.act('fo',$q$SELECT (x->>'kind')||'|'||(x->>'detail') FROM jsonb_array_elements(guard_talks_for_me()) x WHERE x->>'candidate_id'='{nobody}'$q$));
SELECT tt.put('t',(SELECT id::text FROM guard_talks WHERE candidate_id=tt.fill('{nobody}')::uuid));
SELECT tt.chk('a guard cannot nudge','ERR: %',tt.act('driver2',$q$SELECT guard_talk_nudge('{t}')$q$));
SELECT tt.act('fo',$q$SELECT guard_talk_nudge('{t}')$q$); SELECT tt.act('fo',$q$SELECT guard_talk_nudge('{t}')$q$);
SELECT tt.chk('one nudge for a double tap','1',tt.see($q$SELECT count(*) FROM notifications WHERE type='presence_check_nudge' AND entity_id='{t}' AND title LIKE 'Please wear full uniform%'$q$));
SELECT tt.chk('told him: off the list','1',tt.act('fo',$q$SELECT guard_talk_done(ARRAY['{t}']::uuid[])$q$));
SELECT tt.chk('list empty','0',tt.act('fo',$q$SELECT count(*) FROM jsonb_array_elements(guard_talks_for_me()) x WHERE x->>'candidate_id'='{nobody}'$q$));
SELECT tt.chk('score: answered but not proper','1|1|0|0',tt.act('nobody',$q$SELECT checks||'|'||answered||'|'||missed||'|'||score FROM guard_check_scores(NULL,'{nobody}')$q$));
SELECT tt.chk('looked at again: fine','true',tt.act('fo',$q$SELECT guard_check_review('{c}',true,true,true)->>'ok'$q$));
SELECT tt.chk('score 100','100',tt.act('fo',$q$SELECT score FROM guard_check_scores(NULL,'{nobody}')$q$));
SELECT tt.chk('nobody else''s score','(null)',tt.act('driver2',$q$SELECT score FROM guard_check_scores(NULL,'{nobody}')$q$));

UPDATE presence_checks SET due_at=now()-interval '1 minute' WHERE punch_id=tt.fill('{p}')::uuid AND seq=2;
SELECT presence_checks_tick();
UPDATE presence_checks SET expires_at=now()-interval '1 second' WHERE punch_id=tt.fill('{p}')::uuid AND status='pending';
SELECT presence_checks_tick();
SELECT tt.chk('not answered = missed, on the list','missed',tt.act('fo',$q$SELECT x->>'kind' FROM jsonb_array_elements(guard_talks_for_me()) x WHERE x->>'candidate_id'='{nobody}'$q$));
SELECT tt.chk('the officer is told once','1',tt.see($q$SELECT count(*) FROM notifications WHERE type='presence_check_missed' AND user_id='{fo_uid}' AND created_at>=now()$q$));
SELECT tt.chk('score 50','50',tt.act('fo',$q$SELECT score FROM guard_check_scores(NULL,'{nobody}')$q$));

UPDATE presence_checks SET due_at=now()-interval '1 minute' WHERE punch_id=tt.fill('{p}')::uuid AND seq=3;
SELECT presence_checks_tick();
SELECT tt.chk('far away','outside',tt.act('nobody',$q$SELECT presence_check_respond(id,18.7,73.9,10,'{nobody}/2026-01-01/presence-1.jpg','x')->>'status' FROM presence_checks WHERE candidate_id='{nobody}' AND status='pending'$q$));

SELECT tt.duty(1); SELECT presence_checks_schedule(tt.fill('{p}')::uuid);
UPDATE presence_checks SET due_at=now()-interval '1 minute' WHERE punch_id=tt.fill('{p}')::uuid AND seq=1;
SELECT presence_checks_tick();
UPDATE self_attendance_punches SET notes='x' WHERE id=tt.fill('{p}')::uuid;
SET LOCAL session_replication_role = replica;
UPDATE self_attendance_punches SET check_out_at=now() WHERE id=tt.fill('{p}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT _presence_checks_close(tt.fill('{p}')::uuid,NULL);
SELECT tt.chk('end duty: nothing rings any more','4|0',tt.st('cancelled')||'|'||tt.st('pending'));

SELECT tt.duty(7.9); SELECT presence_checks_tick();
SELECT tt.chk('before the duty hours are over: no overtime check','0',tt.st('scheduled'));
SELECT tt.duty(8.1); SELECT presence_checks_tick(); SELECT presence_checks_tick();
SELECT tt.chk('staying on: one overtime check, within 3 hours','1|overtime|t',(SELECT count(*)||'|'||min(phase)||'|'||left(bool_and(due_at BETWEEN now() AND now()+interval '2 hours')::text,1) FROM presence_checks WHERE punch_id=tt.fill('{p}')::uuid));
UPDATE presence_checks SET status='missed' WHERE punch_id=tt.fill('{p}')::uuid; SELECT presence_checks_tick();
SELECT tt.chk('and the next one','1',tt.st('scheduled'));
UPDATE presence_checks SET status='missed' WHERE punch_id=tt.fill('{p}')::uuid; SELECT presence_checks_tick();
SELECT tt.chk('two in a row without an answer: he forgot to end duty','0',tt.st('scheduled'));
SELECT tt.duty(17); SELECT presence_checks_tick();
SELECT tt.chk('not for ever','0',tt.st('scheduled'));

SELECT tt.duty(2);
SET LOCAL session_replication_role = replica;
INSERT INTO duty_track_sessions(punch_id,candidate_id,kind,key_hash) VALUES (tt.fill('{p}')::uuid,tt.fill('{nobody}')::uuid,'guard',sha256('zz'::bytea));
UPDATE self_attendance_punches SET last_lat=18.61,last_lng=73.9,last_seen_at=now() WHERE id=tt.fill('{p}')::uuid;
INSERT INTO driver_track_points(driver_id,duty_date,recorded_at,lat,lng,accuracy) SELECT tt.fill('{nobody}')::uuid,punch_date,now()-interval '3 minutes',18.61,73.9,20 FROM self_attendance_punches WHERE id=tt.fill('{p}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('one far point is not enough','0',_guards_moved_away()::text);
INSERT INTO driver_track_points(driver_id,duty_date,recorded_at,lat,lng,accuracy) SELECT driver_id,duty_date,recorded_at-interval '10 minutes',lat,lng,accuracy FROM driver_track_points WHERE driver_id=tt.fill('{nobody}')::uuid AND recorded_at>now()-interval '4 minutes';
SELECT tt.chk('ten minutes away','1',_guards_moved_away()::text);
SELECT tt.chk('told once','0',_guards_moved_away()::text);
SELECT tt.chk('on the list with the distance','moved_away|1112',tt.act('fo',$q$SELECT (x->>'kind')||'|'||(x->>'distance_m') FROM jsonb_array_elements(guard_talks_for_me()) x WHERE x->>'candidate_id'='{nobody}'$q$));
SELECT tt.chk('the table itself is closed','ERR: permission denied%',tt.act('fo',$q$SELECT count(*) FROM guard_talks$q$));

SET LOCAL session_replication_role = replica;
INSERT INTO duty_assignments(id,candidate_id,unit_id,duty_date,end_date,is_ot,ot_hours,status,shift,start_time,duty_hours) VALUES ('00000000-0000-4000-8000-00000000d0d0',tt.fill('{nobody}')::uuid,tt.fill('{u}')::uuid,current_date,current_date,true,4,'accepted','evening','10:00',4);
SET LOCAL session_replication_role = origin;
INSERT INTO ot_duty_punches(assignment_id,candidate_id,unit_id,punch_date) VALUES ('00000000-0000-4000-8000-00000000d0d0',tt.fill('{nobody}')::uuid,tt.fill('{u}')::uuid,current_date);
SELECT tt.chk('OT duty of 4 hours: 2 checks inside it','2|t',(SELECT count(*)||'|'||left(bool_and(due_at BETWEEN now() AND now()+interval '4 hours')::text,1) FROM presence_checks WHERE ot_punch_id IS NOT NULL AND candidate_id=tt.fill('{nobody}')::uuid));
SELECT _presence_checks_close(NULL,(SELECT id FROM ot_duty_punches WHERE assignment_id='00000000-0000-4000-8000-00000000d0d0'));
SELECT tt.chk('OT duty ended: none left','0',tt.st('scheduled'));
"""
t.run("guard-checks", CHECKS, trips=False)
