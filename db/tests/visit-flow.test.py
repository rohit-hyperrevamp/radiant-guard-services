"""Client visit flow: urgent visit accept / decline, hold, cancel, change, proof to finish, managers told. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/visit-flow.test.py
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

-- The officer's own choice, changed on the way.
SELECT tt.chk('choose client 1','planned',tt.act('fo',$q$SELECT status FROM radar_plan_visit('{u1}','site_visit',NULL,19.0,72.8)$q$));
SELECT tt.put('p',tt.act('fo',$q$SELECT id FROM field_visit_plans WHERE candidate_id='{fo}' AND status='planned'$q$));
SELECT tt.chk('own plan: cancel needs no reason','',tt.act('fo',$q$SELECT visit_change('plan','{p}','cancel')$q$));
SELECT tt.chk('cancelled','cancelled',tt.plan('{u1}'));
SELECT tt.chk('cancel twice','ERR: This visit is already closed',tt.act('fo',$q$SELECT visit_change('plan','{p}','cancel')$q$));
SELECT tt.chk('choose client 1 again','planned',tt.act('fo',$q$SELECT status FROM radar_plan_visit('{u1}','site_visit',NULL,19.0,72.8)$q$));

-- Who may send.
SELECT tt.chk('officer cannot send','ERR: Only a manager%',tt.act('fo',$q$SELECT visit_request_send('{fo}','{u2}','emergency','x')$q$));
SELECT tt.chk('driver cannot send','ERR: Only a manager%',tt.act('driver',$q$SELECT visit_request_send('{fo}','{u2}','emergency','x')$q$));
SELECT tt.chk('reason needed','ERR: Add a short reason%',tt.act('manager',$q$SELECT visit_request_send('{fo}','{u2}','emergency',' ')$q$));
SELECT tt.chk('only field officers','ERR: Choose an active field officer or operations manager',tt.act('manager',$q$SELECT visit_request_send('{driver}','{u2}','emergency','x')$q$));
SELECT tt.chk('operations manager sends','pending',tt.act('manager',$q$SELECT status FROM visit_request_send('{fo}','{u2}','emergency','Guard missing')$q$));
SELECT tt.chk('sent again: one open','pending',tt.act('manager',$q$SELECT status FROM visit_request_send('{fo}','{u2}','emergency','Guard missing at gate','client_meeting')$q$));
SELECT tt.chk('only one waits','1',tt.see($q$SELECT count(*)::text FROM field_visit_requests WHERE candidate_id='{fo}' AND status='pending'$q$));
SELECT tt.put('r',tt.see($q$SELECT id::text FROM field_visit_requests WHERE candidate_id='{fo}' AND status='pending'$q$));
SELECT tt.chk('phone rings loud','URGENT client meeting: please accept|true|/admin/field-sense?visit=%',tt.see($q$SELECT title||'|'||alarm||'|'||link FROM presence_check_pushes WHERE user_id='{fo_uid}' ORDER BY id DESC LIMIT 1$q$));

-- Decline and accept.
SELECT tt.chk('someone else cannot answer','ERR: This visit is not yours',tt.act('nobody',$q$SELECT visit_request_answer('{r}',true)$q$));
SELECT tt.chk('decline needs a reason','ERR: Tell your manager why%',tt.act('fo',$q$SELECT visit_request_answer('{r}',false)$q$));
SELECT tt.chk('accept: old plan on hold','plan',tt.act('fo',$q$SELECT visit_request_answer('{r}',true,NULL,19.0,72.8)->'held'->>'kind'$q$));
SELECT tt.chk('client 1 on hold','cancelled,on_hold',tt.plan('{u1}'));
SELECT tt.chk('client 2 is next','planned',tt.plan('{u2}'));
SELECT tt.chk('sender told','1',tt.notes('manager','field_visit:accepted'));
SELECT tt.chk('own manager told','1',tt.notes('manager2','field_visit:accepted'));
SELECT tt.chk('answer twice','ERR: This visit was already answered%',tt.act('fo',$q$SELECT visit_request_answer('{r}',true)$q$));
SELECT tt.chk('cannot swap the manager''s visit away','ERR: Your manager asked for%',tt.act('fo',$q$SELECT status FROM radar_plan_visit('{u3}','site_visit')$q$));
SELECT tt.put('h',tt.see($q$SELECT id::text FROM field_visit_plans WHERE candidate_id='{fo}' AND status='on_hold'$q$));
SELECT tt.chk('cannot continue the held one yet','ERR: Complete or cancel the visit you are on first.',tt.act('fo',$q$SELECT visit_change('plan','{h}','resume')$q$));

-- Arrive and finish.
SELECT tt.chk('too far to arrive','ERR: You are % m from%',tt.arrive('{u2}','19.5'));
SELECT tt.put('v',tt.arrive('{u2}','19.2'));
SELECT tt.chk('request follows','in_progress',tt.see($q$SELECT status FROM field_visit_requests WHERE id='{r}'$q$));
SELECT tt.chk('it is a meeting','client_meeting',tt.see($q$SELECT purpose FROM field_visits WHERE id='{v}'$q$));
SELECT tt.chk('made regular to skip the signature: refused','ERR: The signature%',tt.finish('{v}','19.2',$q$,purpose='site_visit'$q$));
SELECT tt.chk('meeting without a name: refused','ERR: Add the rating and the name%',tt.act('fo',$q$UPDATE field_visits SET check_out_at=now(),check_out_lat=19.2,check_out_lng=72.8,customer_rating=4,visit_notes='x',client_photo_url='{fo}/p.jpg' WHERE id='{v}'$q$));
SELECT tt.chk('no signature: refused','ERR: The signature%',tt.finish('{v}','19.2',''));
SELECT tt.chk('made-up signature: refused','ERR: The signature%',tt.finish('{v}','19.2',$q$,client_signature_url='{fo}/none.png'$q$));
SELECT tt.chk('finish from far: refused','ERR: You are % m from%',tt.finish('{v}','19.9',$q$,client_signature_url='{fo}/s.png'$q$));
SELECT tt.chk('cannot fake a cancel to skip the proof','ERR: The signature%',tt.finish('{v}','19.2',$q$,cancelled_at=now(),cancel_reason='x'$q$));
SELECT tt.chk('complete','1 rows',tt.finish('{v}','19.2',$q$,client_signature_url='{fo}/s.png'$q$));
SELECT tt.chk('request completed','completed',tt.see($q$SELECT status FROM field_visit_requests WHERE id='{r}'$q$));
SELECT tt.chk('sender told it is done','1',tt.notes('manager','field_visit:completed'));
SELECT tt.chk('own manager told it is done','1',tt.notes('manager2','field_visit:completed'));

-- Continue the held one, then an urgent visit while standing at the client.
SELECT tt.chk('continue','',tt.act('fo',$q$SELECT visit_change('plan','{h}','resume')$q$));
SELECT tt.chk('client 1 is next','cancelled,planned',tt.plan('{u1}'));
SELECT tt.put('v1',tt.arrive('{u1}','19.1'));
SELECT tt.put('r2',tt.act('manager',$q$SELECT id FROM visit_request_send('{fo}','{u3}','high','Client angry')$q$));
SELECT tt.chk('open visit goes on hold','visit',tt.act('fo',$q$SELECT visit_request_answer('{r2}',true)->'held'->>'kind'$q$));
SELECT tt.chk('held visit cannot be finished','ERR: This visit is on hold%',tt.finish('{v1}','19.1',$q$,client_signature_url='{fo}/s.png'$q$));
SELECT tt.put('p3',tt.see($q$SELECT id::text FROM field_visit_plans WHERE unit_id='{u3}' AND status='planned'$q$));
SELECT tt.chk('manager''s visit: cancel needs a reason','ERR: Tell your manager why%',tt.act('fo',$q$SELECT visit_change('plan','{p3}','cancel')$q$));
SELECT tt.chk('cancel with reason','',tt.act('fo',$q$SELECT visit_change('plan','{p3}','cancel','Road closed')$q$));
SELECT tt.chk('sender told why','%Road closed%',tt.see($q$SELECT message FROM notifications WHERE user_id='{manager_uid}' AND type='field_visit:cancelled'$q$));
SELECT tt.chk('continue the visit at client 1','',tt.act('fo',$q$SELECT visit_change('visit','{v1}','resume')$q$));
SELECT tt.chk('others cannot change it','ERR: This visit is already closed',tt.act('nobody',$q$SELECT visit_change('visit','{v1}','cancel','x')$q$));
SELECT tt.chk('leave the client early','',tt.act('fo',$q$SELECT visit_change('visit','{v1}','cancel','Emergency at home')$q$));
SELECT tt.chk('closed as cancelled','true',tt.see($q$SELECT (cancelled_at IS NOT NULL AND check_out_at IS NOT NULL)::text FROM field_visits WHERE id='{v1}'$q$));
SELECT tt.chk('cancelled is not "completed"','0',tt.see($q$SELECT count(*)::text FROM notifications WHERE type='field_visit:completed' AND entity_id='{v1}'$q$));

-- A regular visit: place, photo and feedback only.
SELECT tt.act('fo',$q$SELECT status FROM radar_plan_visit('{u1}','site_visit')$q$);
SELECT tt.put('v2',tt.arrive('{u1}','19.1'));
SELECT tt.chk('regular without photo: refused','ERR: A photo%',tt.act('fo',$q$UPDATE field_visits SET check_out_at=now(),check_out_lat=19.1,check_out_lng=72.8,visit_notes='All fine' WHERE id='{v2}'$q$));
SELECT tt.chk('regular without feedback: refused','ERR: Add your feedback%',tt.act('fo',$q$UPDATE field_visits SET check_out_at=now(),check_out_lat=19.1,check_out_lng=72.8,client_photo_url='{fo}/p.jpg' WHERE id='{v2}'$q$));
SELECT tt.chk('regular: photo and feedback are enough','1 rows',tt.act('fo',$q$UPDATE field_visits SET check_out_at=now(),check_out_lat=19.1,check_out_lng=72.8,visit_notes='All fine',client_photo_url='{fo}/p.jpg' WHERE id='{v2}'$q$));
SELECT tt.chk('manager told, no empty rating','All fine',tt.see($q$SELECT message FROM notifications WHERE user_id='{manager2_uid}' AND entity_id='{v2}'$q$));

-- Decline; a normal one waits its turn.
SELECT tt.put('r3',tt.act('manager',$q$SELECT id FROM visit_request_send('{fo}','{u2}','normal','Monthly check')$q$));
SELECT tt.chk('decline','{%',tt.act('fo',$q$SELECT visit_request_answer('{r3}',false,'Too far away')$q$));
SELECT tt.chk('declined, reason kept','declined|Too far away',tt.see($q$SELECT status||'|'||decline_reason FROM field_visit_requests WHERE id='{r3}'$q$));
SELECT tt.chk('sender told','1',tt.notes('manager','field_visit:declined'));
SELECT tt.act('fo',$q$SELECT status FROM radar_plan_visit('{u1}','site_visit')$q$);
SELECT tt.put('r4',tt.act('manager',$q$SELECT id FROM visit_request_send('{fo}','{u2}','normal','Monthly check')$q$));
SELECT tt.chk('normal waits','true',tt.act('fo',$q$SELECT visit_request_answer('{r4}',true)->>'waiting'$q$));
SELECT tt.chk('the current one goes on','cancelled,checked_in,checked_in,planned',tt.plan('{u1}'));
-- A page opened before the update: the manager's direct insert and the officer's old finish still work.
SELECT tt.chk('old page: direct request','pending|site_visit',tt.act('manager',$q$INSERT INTO field_visit_requests(candidate_id,unit_id,priority,reason,requested_by) VALUES('{fo}','{u1}','high','Old page',auth.uid()) RETURNING status||'|'||purpose$q$));
SELECT tt.chk('old page: officer acknowledges','1 rows',tt.act('fo',$q$UPDATE field_visit_requests SET status='acknowledged',acknowledged_at=now() WHERE reason='Old page'$q$));
SELECT tt.chk('nobody can send notices by hand','ERR: permission denied%',tt.act('fo',$q$SELECT _visit_tell('{fo}','{u1}',NULL,'x','x','x')$q$));
"""
t.run("visit-flow", CHECKS, trips=False)
