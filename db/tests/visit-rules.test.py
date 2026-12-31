"""Visit rules: several places on one site, reasons, client meetings due (weekly / 2 weeks), guard at a place, daily summary. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/visit-rules.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes;
UPDATE candidates SET reports_to=tt.fill('{manager2}')::uuid WHERE id=tt.fill('{fo}')::uuid;
INSERT INTO device_push_tokens(user_id,token,platform) VALUES (tt.fill('{fo_uid}')::uuid,'visit-fo','android');
SELECT tt.put('u'||n,id::text) FROM (SELECT id,row_number() OVER (ORDER BY id) n FROM units WHERE status='active' LIMIT 3) x;
UPDATE units SET latitude=19.0+n*0.1,longitude=72.8,geofence_radius_m=NULL,operations_manager_id=NULL FROM (VALUES(1),(2),(3)) v(n) WHERE id=tt.fill('{u'||n||'}')::uuid;
DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES (tt.fill('{fo}')::uuid,tt.fill('{today}')::date,now()-interval '1 hour');
INSERT INTO attendance_location_policies(role_key,mode,radius_m) VALUES('field_officer','anywhere',300) ON CONFLICT (role_key) DO UPDATE SET visit_photo_required=true,visit_checkout_at_site=true,visit_signature_required=true,radius_m=300;
INSERT INTO storage.objects(bucket_id,name) VALUES ('field-visit-proofs',tt.fill('{fo}/p.jpg')),('field-visit-proofs',tt.fill('{fo}/s.png'));
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.plan(u text) RETURNS text LANGUAGE sql AS $x$ SELECT coalesce(string_agg(status,',' ORDER BY status),'none') FROM field_visit_plans WHERE candidate_id=tt.fill('{fo}')::uuid AND unit_id=tt.fill(u)::uuid $x$;
CREATE FUNCTION tt.arrive(u text, lat text) RETURNS text LANGUAGE sql AS $x$ SELECT tt.act('fo', format($q$INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_in_lat,check_in_lng,check_in_accuracy) VALUES('{fo}','%s','{today}',1,now(),%s,72.8,10) RETURNING id$q$,u,lat)) $x$;
CREATE FUNCTION tt.finish(v text, lat text, more text) RETURNS text LANGUAGE sql AS $x$ SELECT tt.act('fo', format($q$UPDATE field_visits SET check_out_at=now(),check_out_lat=%s,check_out_lng=72.8,check_out_accuracy=10,customer_rating=4,visit_notes='Guards checked',client_name='Mr. Rao',client_photo_url='{fo}/p.jpg'%s WHERE id='%s'$q$,lat,more,v)) $x$;


SET LOCAL session_replication_role = replica;
DELETE FROM field_visits WHERE candidate_id=tt.fill('{fo}')::uuid OR unit_id IN (tt.fill('{u1}')::uuid,tt.fill('{u2}')::uuid,tt.fill('{u3}')::uuid);
DELETE FROM field_officer_scope WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO field_officer_scope(candidate_id,unit_id,unit_name) SELECT tt.fill('{fo}')::uuid,id,name FROM units WHERE id IN (tt.fill('{u1}')::uuid,tt.fill('{u2}')::uuid);
UPDATE units SET is_billable=true WHERE id IN (tt.fill('{u1}')::uuid,tt.fill('{u2}')::uuid);
DELETE FROM notifications WHERE type='client_meeting:due';
SET LOCAL session_replication_role = origin;

-- Places.
SELECT tt.chk('driver cannot add a location','ERR: You cannot change%',tt.act('driver',$q$SELECT unit_place_save('{u1}',NULL,'Gate 2',19.11,72.8)$q$));
SELECT tt.chk('direct write refused','ERR: permission denied%',tt.act('fo',$q$INSERT INTO unit_places(unit_id,name,latitude,longitude) VALUES('{u1}','x',19,72)$q$));
INSERT INTO unit_places(unit_id,name,latitude,longitude,position) VALUES (tt.fill('{u1}')::uuid,'Gate 1',19.1,72.8,1),(tt.fill('{u1}')::uuid,'Gate 2',19.11,72.8,2);
SELECT tt.put('g1',id::text) FROM unit_places WHERE unit_id=tt.fill('{u1}')::uuid AND name='Gate 1';
SELECT tt.put('g2',id::text) FROM unit_places WHERE unit_id=tt.fill('{u1}')::uuid AND name='Gate 2';
SELECT tt.chk('nearest place wins','Gate 2',(SELECT right(name,6) FROM _site_point(tt.fill('{u1}')::uuid,19.1101,72.8,300)));
SELECT tt.chk('no places: the site pin','true',(SELECT (place_id IS NULL AND dist<1)::text FROM _site_point(tt.fill('{u2}')::uuid,19.2,72.8,300)));
SELECT tt.chk('chosen place is used even when another is nearer','Gate 1',(SELECT right(name,6) FROM _site_point(tt.fill('{u1}')::uuid,19.1101,72.8,300,tt.fill('{g1}')::uuid)));

-- One photo and review for each place.
SELECT tt.put('v',tt.arrive('{u1}','19.11'));
SELECT tt.chk('finish without the places','ERR: This site has 2 locations. Still to do: Gate 1, Gate 2.',tt.finish('{v}','19.11',''));
SELECT tt.chk('gate 1 from gate 2: refused','ERR: You are % m from % - Gate 1%',tt.act('fo',$q$SELECT visit_point_done('{v}','{g1}','{fo}/p.jpg','ok',19.11,72.8,10)$q$));
SELECT tt.chk('made-up photo: refused','ERR: Take a photo%',tt.act('fo',$q$SELECT visit_point_done('{v}','{g2}','{fo}/none.jpg','ok',19.11,72.8,10)$q$));
SELECT tt.chk('review needed','ERR: Write a short review%',tt.act('fo',$q$SELECT visit_point_done('{v}','{g2}','{fo}/p.jpg',' ',19.11,72.8,10)$q$));
SELECT tt.chk('somebody else: refused','ERR: This visit is not yours%',tt.act('driver',$q$SELECT visit_point_done('{v}','{g2}','{fo}/p.jpg','ok',19.11,72.8,10)$q$));
SELECT tt.chk('gate 2 done','1 of 2',tt.act('fo',$q$SELECT (r->>'done')||' of '||(r->>'total') FROM visit_point_done('{v}','{g2}','{fo}/p.jpg','All okay',19.11,72.8,10) r$q$));
SELECT tt.chk('one is left','ERR: % Still to do: Gate 1.',tt.finish('{v}','19.11',''));
SELECT tt.chk('gate 1 done','2 of 2',tt.act('fo',$q$SELECT (r->>'done')||' of '||(r->>'total') FROM visit_point_done('{v}','{g1}','{fo}/p.jpg','Guard late',19.1,72.8,10) r$q$));
SELECT tt.chk('finish without extra words or photo','1 rows',tt.act('fo',$q$UPDATE field_visits SET check_out_at=now(),check_out_lat=19.1,check_out_lng=72.8,visit_notes='',visit_reason='Regular check' WHERE id='{v}'$q$));
SELECT tt.chk('photo, reviews and reason kept','true|Gate 1: Guard late%|Regular check',(SELECT (client_photo_url IS NOT NULL)::text||'|'||replace(visit_notes,E'\n',' ')||'|'||visit_reason FROM field_visits WHERE id=tt.fill('{v}')::uuid));
SELECT tt.chk('closed: no more points','ERR: This visit is already closed',tt.act('fo',$q$SELECT visit_point_done('{v}','{g1}','{fo}/p.jpg','x',19.1,72.8,10)$q$));
SELECT tt.chk('manager reads the points','2',tt.act('manager',$q$SELECT count(*)::text FROM field_visit_points WHERE visit_id='{v}'$q$));
SELECT tt.chk('driver does not','0',tt.act('driver',$q$SELECT count(*)::text FROM field_visit_points WHERE visit_id='{v}'$q$));

-- Client meetings due.
SELECT tt.chk('a site visit is not a meeting','2',tt.act('fo',$q$SELECT count(*)::text FROM my_client_meetings('{fo}') WHERE due$q$));
SELECT tt.chk('night route reads it','true|0|1',tt.act('manager',$q$SELECT due::text||'|'||meetings_this_week||'|'||visits_30_days FROM client_meeting_status(ARRAY['{u1}']::uuid[])$q$));
SELECT tt.chk('driver cannot read the due list','ERR: You cannot see this list.',tt.act('driver',$q$SELECT count(*)::text FROM client_meetings_due_list()$q$));
SELECT tt.chk('officer cannot read the managers'' list','ERR: You cannot see this list.',tt.act('fo',$q$SELECT count(*)::text FROM client_meetings_due_list()$q$));
SELECT tt.chk('own manager sees 2 of 2','2 of 2',tt.act('manager2',$q$SELECT due||' of '||sites FROM client_meetings_due_list() WHERE candidate_id='{fo}'$q$));
SELECT tt.chk('summary goes out','true',(send_client_meeting_summary()>0)::text);
SELECT tt.chk('one notice for the manager','1',tt.notes('manager2','client_meeting:due'));
SELECT tt.chk('second run the same day sends nothing','0',send_client_meeting_summary()::text);
SET LOCAL session_replication_role = replica;
INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_out_at,purpose) VALUES
 (tt.fill('{fo}')::uuid,tt.fill('{u2}')::uuid,tt.fill('{today}')::date,8,now()-interval '1 second',now(),'client_meeting');
INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_out_at,purpose,cancelled_at) VALUES
 (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,tt.fill('{today}')::date,9,now()-interval '1 second',now(),'client_meeting',now());
SET LOCAL session_replication_role = origin;
SELECT tt.chk('met: not due; cancelled does not count','1',tt.act('fo',$q$SELECT count(*)::text FROM my_client_meetings('{fo}') WHERE due$q$));
SELECT tt.chk('the due one is on top','true',tt.act('fo',$q$SELECT (unit_id='{u1}')::text FROM my_client_meetings('{fo}') LIMIT 1$q$));

-- A person posted to one place.
SELECT tt.chk('driver cannot place people','ERR: You cannot change%',tt.act('driver',$q$SELECT person_place_set('{fo}','{u1}','{g1}')$q$));
INSERT INTO person_site_places(candidate_id,unit_id,place_id) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,tt.fill('{g1}')::uuid);
SELECT tt.chk('posted place','true',(_person_place(tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid)=tt.fill('{g1}')::uuid)::text);
SELECT tt.chk('phone gets only that place','1',jsonb_array_length(_my_places(tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,300))::text);
SET LOCAL session_replication_role = replica;
UPDATE attendance_location_policies SET mode='assigned_unit' WHERE role_key='field_officer';
DELETE FROM attendance_location_overrides WHERE candidate_id=tt.fill('{fo}')::uuid;
UPDATE candidates SET unit_id=tt.fill('{u1}')::uuid WHERE id=tt.fill('{fo}')::uuid;
INSERT INTO candidate_units(candidate_id,unit_id) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid) ON CONFLICT DO NOTHING;
DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO storage.objects(bucket_id,name) VALUES ('attendance-selfies',tt.fill('{fo}/a/in.jpg'));
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.start(lat text) RETURNS text LANGUAGE sql AS $x$ SELECT tt.act('fo', format($q$INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,check_in_lat,check_in_lng,check_in_accuracy,check_in_photo_path,unit_id) VALUES('{fo}','{today}',now(),%s,72.8,10,'{fo}/a/in.jpg','{u1}')$q$,lat)) $x$;
SELECT tt.chk('posted to gate 1: starting at gate 2 is refused','ERR: You are % m from % - Gate 1%',tt.start('19.11'));
SELECT tt.chk('starts at gate 1','1 rows',tt.start('19.1'));
UPDATE unit_places SET active=false WHERE id=tt.fill('{g1}')::uuid;
SELECT tt.chk('removed place: anywhere again','true',(_person_place(tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid) IS NULL)::text);
DO $d$ BEGIN DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid; END $d$;
SELECT tt.chk('not posted to a place: gate 2 is fine','1 rows',tt.start('19.11'));
SET LOCAL session_replication_role = replica;
UPDATE units SET operations_manager_id=tt.fill('{manager}')::uuid WHERE id=tt.fill('{u1}')::uuid;
INSERT INTO duty_assignments(candidate_id,unit_id,duty_date,end_date,shift,start_time,duty_hours,status) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,tt.fill('{today}')::date,tt.fill('{today}')::date,'morning','08:00',8,'accepted');
SELECT tt.put('d',id::text) FROM duty_assignments WHERE candidate_id=tt.fill('{fo}')::uuid AND unit_id=tt.fill('{u1}')::uuid AND duty_date=tt.fill('{today}')::date ORDER BY created_at DESC LIMIT 1;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('driver cannot set the duty''s place','ERR: This duty is not yours%',tt.act('driver',$q$SELECT duty_assignment_set_place('{d}','{g2}')$q$));
SELECT tt.chk('admin sets gate 2 on the duty','',tt.act('admin',$q$SELECT duty_assignment_set_place('{d}','{g2}')$q$));
SELECT tt.chk('accepted duty decides the place','true',(_person_place(tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid)=tt.fill('{g2}')::uuid)::text);
SELECT tt.chk('operations managers start from anywhere','anywhere',(SELECT mode FROM attendance_location_policies WHERE role_key='operations_manager'));

"""
t.run("visit-rules", CHECKS, trips=False)
