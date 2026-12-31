"""Phones ring for duty and new work: right person, right minute, once. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/duty-rings.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM duty_ring_log;
UPDATE candidates SET role_key='guard', unit_id=(SELECT id FROM units WHERE status='active' LIMIT 1), is_enabled=true, status='active' WHERE id=tt.fill('{nobody}')::uuid;
UPDATE candidates SET role_key='field_officer', is_enabled=true, status='active' WHERE id=tt.fill('{fo}')::uuid;
DELETE FROM duty_assignments WHERE candidate_id IN (tt.fill('{nobody}')::uuid,tt.fill('{fo}')::uuid);
DELETE FROM shift_absence_notices WHERE candidate_id IN (tt.fill('{nobody}')::uuid,tt.fill('{fo}')::uuid);
DELETE FROM self_attendance_punches WHERE candidate_id IN (tt.fill('{nobody}')::uuid,tt.fill('{fo}')::uuid);
DELETE FROM attendance_entries WHERE candidate_id IN (tt.fill('{nobody}')::uuid,tt.fill('{fo}')::uuid);
INSERT INTO device_push_tokens(user_id,token,platform) SELECT get_user_id_by_candidate(x::uuid),'ring-'||x,'android' FROM (VALUES (tt.fill('{nobody}')),(tt.fill('{fo}')),(tt.fill('{driver}'))) v(x);
CREATE FUNCTION tt.start_in(who text, mins int) RETURNS void LANGUAGE plpgsql AS $x$ DECLARE at timestamp := (now() at time zone 'Asia/Kolkata') + make_interval(mins=>mins); BEGIN
  DELETE FROM duty_assignments WHERE candidate_id=tt.fill(who)::uuid;
  INSERT INTO duty_assignments(candidate_id,unit_id,duty_date,end_date,shift,start_time,duty_hours,designation_id,assigned_by,status)
  SELECT tt.fill(who)::uuid,(SELECT id FROM units WHERE status='active' LIMIT 1),at::date,at::date,'general',at::time,8,(SELECT id FROM designations LIMIT 1),tt.fill('{manager}')::uuid,'accepted'; END $x$;
CREATE FUNCTION tt.links(who text) RETURNS text LANGUAGE sql AS $x$ SELECT coalesce(string_agg(regexp_replace(link,'[0-9a-f-]{36}','ID')||'|'||alarm,',' ORDER BY id),'') FROM presence_check_pushes WHERE user_id=get_user_id_by_candidate(tt.fill(who)::uuid) $x$;
SELECT tt.start_in('{nobody}',30);
SELECT duty_rings_tick();
SELECT tt.chk('30 minutes before: silent','',tt.links('{nobody}'));
SELECT tt.start_in('{nobody}',9);
SELECT duty_rings_tick(); SELECT duty_rings_tick();
SELECT tt.chk('10 minutes before: rings once','/admin/dashboard?ring=soon|true',tt.links('{nobody}'));
SELECT tt.chk('says how long','Your duty starts in 9 minutes',(SELECT title FROM presence_check_pushes ORDER BY id DESC LIMIT 1));
SELECT tt.start_in('{nobody}',-1);
SELECT duty_rings_tick(); SELECT duty_rings_tick();
SELECT tt.chk('at the start: rings once','/admin/dashboard?ring=soon|true,/admin/dashboard?ring=start|true',tt.links('{nobody}'));
SELECT tt.start_in('{nobody}',-40);
SELECT duty_rings_tick();
SELECT tt.chk('40 minutes late: no old ring','2',(SELECT count(*)::text FROM presence_check_pushes));
DELETE FROM presence_check_pushes; DELETE FROM duty_ring_log;
SELECT tt.start_in('{nobody}',0);
INSERT INTO shift_absence_notices(candidate_id,notice_date,reason) VALUES (tt.fill('{nobody}')::uuid,(now() at time zone 'Asia/Kolkata')::date,'Not feeling well');
SELECT duty_rings_tick();
SELECT tt.chk('said "I cannot come": silent','',tt.links('{nobody}'));
DELETE FROM shift_absence_notices WHERE candidate_id=tt.fill('{nobody}')::uuid;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES (tt.fill('{nobody}')::uuid,(now() at time zone 'Asia/Kolkata')::date,now()-interval '20 minutes');
SELECT duty_rings_tick();
SELECT tt.chk('already on duty: silent','',tt.links('{nobody}'));
UPDATE self_attendance_punches SET check_in_at=now()-make_interval(hours=>self_punch_shift_hours(candidate_id,unit_id))-interval '1 minute' WHERE candidate_id=tt.fill('{nobody}')::uuid;
SELECT duty_rings_tick(); SELECT duty_rings_tick();
SELECT tt.chk('guard duty over: rings once','/admin/dashboard?ring=end|true',tt.links('{nobody}'));
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES (tt.fill('{fo}')::uuid,(now() at time zone 'Asia/Kolkata')::date,now()-interval '8 hours 1 minute');
SELECT duty_rings_tick();
SELECT tt.chk('field officer duty over: rings','/admin/dashboard?ring=end|true',tt.links('{fo}'));
UPDATE self_attendance_punches SET check_out_at=now(), check_in_at=check_in_at-interval '1 hour' WHERE candidate_id=tt.fill('{fo}')::uuid;
DELETE FROM presence_check_pushes; DELETE FROM duty_ring_log;
SELECT duty_rings_tick();
SELECT tt.chk('duty ended: silent','',tt.links('{fo}'));
DELETE FROM presence_check_pushes;
SELECT tt.chk('usual time, same weekday never worked = day off','true',(_duty_ring_day_off(tt.fill('{nobody}')::uuid,'guard',(now() at time zone 'Asia/Kolkata')::date+20,'usual'))::text);
SELECT tt.chk('a given duty always rings','false',(_duty_ring_day_off(tt.fill('{nobody}')::uuid,'guard',current_date+20,'duty'))::text);
SET LOCAL session_replication_role = origin;
INSERT INTO duty_assignments(candidate_id,unit_id,duty_date,end_date,shift,start_time,duty_hours,designation_id,assigned_by,status)
  SELECT tt.fill('{nobody}')::uuid,(SELECT id FROM units WHERE status='active' LIMIT 1),current_date+3,current_date+3,'general','08:00',8,(SELECT id FROM designations LIMIT 1),tt.fill('{manager}')::uuid,'pending';
SELECT tt.chk('new duty rings','/admin/dashboard?duty=ID|true',tt.links('{nobody}'));
INSERT INTO tasks(title,description,created_by,assignee_id,priority) VALUES ('Check gate','',tt.fill('{manager}')::uuid,tt.fill('{fo}')::uuid,'medium');
SELECT tt.chk('new task rings','/admin/tasks?task=ID|true',tt.links('{fo}'));
UPDATE tasks SET assignee_id=tt.fill('{nobody}')::uuid WHERE title='Check gate' AND assignee_id=tt.fill('{fo}')::uuid;
SELECT tt.chk('moved task rings the new person','/admin/dashboard?duty=ID|true,/admin/tasks?task=ID|true',tt.links('{nobody}'));
SELECT tt.act('manager',$q$INSERT INTO driver_trips(driver_id,vehicle_id,trip_date) VALUES('{driver}','{v1}',(now() at time zone 'Asia/Kolkata')::date)$q$);
SELECT tt.chk('new trip rings the driver','/admin/dashboard?trip=ID|true',tt.links('{driver}'));
SELECT tt.chk('people cannot run the job','ERR: permission denied%',tt.act('nobody',$q$SELECT duty_rings_tick()$q$));
SELECT tt.chk('people cannot read the log','ERR: permission denied%',tt.act('nobody',$q$SELECT count(*) FROM duty_ring_log$q$));
SELECT tt.chk('my own start time still works','duty',tt.act('nobody',$q$SELECT coalesce(_x->>'source','duty') FROM my_shift_start_today() _x$q$));
"""
t.run("duty-rings", CHECKS, trips=False)
