"""Control room dashboard and temporary deployment alerts: who may send, accept, refuse, place, done, no answer. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/control-room-deployment.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM deployment_alerts;
-- manager2 sits in the control room, viewer is leadership, nobody stays HR.
UPDATE candidates SET role_key='control_center_head' WHERE id=tt.fill('{manager2}')::uuid;
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{viewer}')::uuid;
INSERT INTO device_push_tokens(user_id,token,platform) VALUES (tt.fill('{fo_uid}')::uuid,'dep-fo','android');
SELECT tt.put('u'||n,id::text) FROM (SELECT x.id,row_number() OVER (ORDER BY x.id) n FROM units x JOIN client_contracts c ON c.unit_id=x.id AND c.status='active' AND coalesce(c.record_type,'client')='client'
  LEFT JOIN customers k ON k.id=x.customer_id WHERE x.status='active' AND NOT coalesce(k.is_own_company,false) AND EXISTS (SELECT 1 FROM contract_resources r WHERE r.contract_id=c.id AND r.designation_id IS NOT NULL) GROUP BY x.id LIMIT 3) x;
UPDATE units SET client_state='Gujrat',client_district='surat' WHERE id=tt.fill('{u1}')::uuid;
UPDATE units SET client_state='Maharashtra',client_district='Pune' WHERE id=tt.fill('{u2}')::uuid;
DELETE FROM field_officer_scope WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO field_officer_scope(candidate_id,unit_id) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u2}')::uuid);
DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid;
DELETE FROM attendance_entries WHERE candidate_id=tt.fill('{fo}')::uuid;
SET LOCAL session_replication_role = origin;

-- Access.
SELECT tt.chk('officer cannot open the dashboard','ERR: You cannot see%',tt.act('fo',$q$SELECT control_room_overview()$q$));
SELECT tt.chk('HR cannot open the dashboard','ERR: You cannot see%',tt.act('nobody',$q$SELECT control_room_overview()$q$));
SELECT tt.chk('driver cannot send','ERR: You cannot send%',tt.act('driver',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}',NULL,NULL,'call','Two guards')$q$));
SELECT tt.chk('leadership sees but does not send','ERR: You cannot send%',tt.act('viewer',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}',NULL,NULL,'call','Two guards')$q$));
SELECT tt.chk('table is closed','ERR: permission denied%',tt.act('manager2',$q$SELECT count(*) FROM deployment_alerts$q$));
SELECT tt.chk('inner function is closed','ERR: permission denied%',tt.act('manager2',$q$SELECT count(*) FROM _control_room_today()$q$));

-- Dashboard counts.
SELECT tt.chk('officer not started = absent after 10 am',CASE WHEN (now() AT TIME ZONE 'Asia/Kolkata')::time>=time '10:00' THEN 'absent' ELSE 'unmarked' END,tt.act('manager2',$q$SELECT control_room_today_list('field_officer','all','TT6')->'rows'->0->>'state'$q$));
SELECT tt.chk('counts add up','true',tt.act('manager2',$q$SELECT bool_and((v->>'total')::int=(v->>'present')::int+(v->>'absent')::int+(v->>'leave')::int+(v->>'unmarked')::int) FROM jsonb_each(control_room_overview()->'kinds') x(k,v)$q$));
SELECT tt.chk('drivers are counted','true',tt.act('manager2',$q$SELECT (control_room_overview()->'kinds'->'driver'->>'total')::int>=2$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES (tt.fill('{fo}')::uuid,tt.fill('{today}')::date,now()-interval '1 minute');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('on duty = live','live',tt.act('manager2',$q$SELECT control_room_today_list('field_officer','present','TT6')->'rows'->0->>'state'$q$));

-- Client visits by week.
SET LOCAL session_replication_role = replica;
DELETE FROM field_visits WHERE unit_id=tt.fill('{u1}')::uuid;
INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_out_at,purpose,cancelled_at) SELECT tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,(now()-x.b)::date,x.n,now()-x.b,now()-x.b,x.p,CASE WHEN x.c THEN now() END
  FROM (VALUES (1,interval '0','client_meeting',false),(2,interval '0','site_visit',false),(3,interval '0','client_meeting',true),(4,interval '7 days','client_meeting',false),(5,interval '14 days','site_visit',false)) x(n,b,p,c);
SELECT tt.put('code',code) FROM units WHERE id=tt.fill('{u1}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('this week: 1 meeting, 1 visit, left early not counted','1|1|[0, 0, 0, 1]',tt.act('manager2',$q$SELECT (r->>'meetings')||'|'||(r->>'visits')||'|'||(r->'past')::text FROM (SELECT control_room_client_visits(NULL,'all','','','{code}')->'rows'->0 r) x$q$));
SELECT tt.chk('last week','1|0',tt.act('manager2',$q$SELECT (r->>'meetings')||'|'||(r->>'visits') FROM (SELECT control_room_client_visits('{today}'::date-7,'all','','','{code}')->'rows'->0 r) x$q$));
SELECT tt.chk('state spelling is one state','Gujarat|Surat',tt.act('viewer',$q$SELECT (r->>'state')||'|'||(r->>'district') FROM (SELECT control_room_client_visits(NULL,'met','Gujarat','Surat','{code}')->'rows'->0 r) x$q$));

-- One client's full history; an old visit without a kind counts as a site visit.
SET LOCAL session_replication_role = replica;
INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,check_in_at,check_out_at,visit_notes,client_photo_url) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,(now()-interval '7 days')::date,9,now()-interval '7 days',now()-interval '7 days','Old visit note','a/b.jpg');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('old visit is counted in its week','1|1',tt.act('manager2',$q$SELECT (r->>'meetings')||'|'||(r->>'visits') FROM (SELECT control_room_client_visits('{today}'::date-7,'all','','','{code}')->'rows'->0 r) x$q$));
SELECT tt.chk('history totals','6|3|3|1',tt.act('manager2',$q$SELECT (h->>'all')||'|'||(h->>'meetings')||'|'||(h->>'visits')||'|'||(h->>'people') FROM (SELECT control_room_client_history('{u1}') h) x$q$));
SELECT tt.chk('photo, note and person','a/b.jpg|Old visit note|TT6',tt.act('viewer',$q$SELECT (r->'proof'->>'photo')||'|'||(r->'proof'->'visit'->>'notes')||'|'||(r->>'code') FROM jsonb_array_elements(control_room_client_history('{u1}','visited')->'rows') r WHERE r->'proof'->>'photo' IS NOT NULL$q$));
SELECT tt.chk('only meetings','true',tt.act('manager2',$q$SELECT bool_and(r->'proof'->'visit'->>'purpose'='client_meeting') FROM jsonb_array_elements(control_room_client_history('{u1}','met')->'rows') r$q$));
SELECT tt.chk('officer cannot read it','ERR: You cannot see%',tt.act('fo',$q$SELECT control_room_client_history('{u1}')$q$));

SELECT tt.chk('charts: 14 days, 8 weeks','14|8|2',tt.act('manager2',$q$SELECT jsonb_array_length(c->'days')||'|'||jsonb_array_length(c->'weeks')||'|'||(SELECT count(*) FROM jsonb_object_keys(c->'weeks'->0) k WHERE k IN ('visits','meetings')) FROM (SELECT control_room_charts() c) x$q$));
SELECT tt.chk('graph equals the client list, this week and last week','true',tt.act('manager2',$q$SELECT bool_and((c->'weeks'->(7-k)->>'visits')=(v->>'visits') AND (c->'weeks'->(7-k)->>'meetings')=(v->>'meetings')) FROM (SELECT control_room_charts() c) x, generate_series(0,1) k, LATERAL (SELECT control_room_client_visits('{today}'::date-7*k) v) y$q$));
SELECT tt.chk('officer cannot read the charts','ERR: You cannot see%',tt.act('fo',$q$SELECT control_room_charts()$q$));

-- Whom to send.
SELECT tt.chk('officer found by area','TT6',tt.act('manager2',$q$SELECT r->>'code' FROM jsonb_array_elements(deployment_people('field_officer','Maharashtra','Pune','Test fo')->'rows') r$q$));
SELECT tt.chk('not in another state','0',tt.act('manager2',$q$SELECT deployment_people('field_officer','Gujarat','','Test fo')->>'total'$q$));
SELECT tt.chk('drivers can be chosen','2',tt.act('manager2',$q$SELECT deployment_people('driver','','','Test driver')->>'total'$q$));

-- Send.
SELECT tt.chk('message needed','ERR: Write a short message',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}',NULL,NULL,'call',' ')$q$));
SELECT tt.chk('not in the past','ERR: The first day%',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}'::date-1,NULL,NULL,'call','Two guards')$q$));
SELECT tt.chk('not to myself','ERR: Choose somebody else%',tt.act('manager2',$q$SELECT deployment_send('{manager2}','{u1}',2,'{today}',NULL,NULL,'call','Two guards')$q$));
SELECT tt.chk('officer cannot place at a foreign client yet','false',tt.act('fo',$q$SELECT current_user_can_onboard_unit('{u1}')$q$));
SELECT tt.chk('sent, has the app','true',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}','{today}'::date+2,'20:00','email','Two guards for the night',NULL,'11111111-1111-4111-8111-111111111111')->>'has_app'$q$));
SELECT tt.chk('same tap twice','true',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}','{today}'::date+2,'20:00','email','Two guards for the night',NULL,'11111111-1111-4111-8111-111111111111')->>'has_app'$q$));
SELECT tt.chk('one alert','1',tt.see($q$SELECT count(*)::text FROM deployment_alerts$q$));
SELECT tt.chk('second open alert refused','ERR: This person already has%',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',1,'{today}',NULL,NULL,'call','Again')$q$));
SELECT tt.put('d',tt.see($q$SELECT id::text FROM deployment_alerts$q$));
SELECT tt.chk('phone rings full screen','Control Room Alert: temporary deployment|true|/admin/deployment?duty={d}',replace(tt.see($q$SELECT title||'|'||alarm||'|'||link FROM presence_check_pushes WHERE user_id='{fo_uid}'$q$),tt.fill('{d}'),'{d}'));
SELECT tt.chk('bell notice','1',tt.notes('fo','own_deployment'));
SELECT tt.chk('officer sees it','sent',tt.act('fo',$q$SELECT deployment_mine()->0->>'status'$q$));
SELECT tt.chk('nobody else does','[]',tt.act('driver',$q$SELECT deployment_mine()::text$q$));

-- Refuse and send to somebody else.
SELECT tt.chk('somebody else cannot answer','ERR: This alert is not yours',tt.act('driver',$q$SELECT deployment_answer('{d}',true)$q$));
SELECT tt.chk('refusing needs a reason','ERR: Tell the control room why%',tt.act('fo',$q$SELECT deployment_answer('{d}',false,' ')$q$));
SELECT tt.chk('refuse','declined',tt.act('fo',$q$SELECT deployment_answer('{d}',false,'I am in Mumbai')->>'status'$q$));
SELECT tt.chk('control room gets the reason','%Reason: I am in Mumbai',tt.see($q$SELECT message FROM notifications WHERE user_id='{manager2_uid}' AND type='deployment:declined'$q$));
SELECT tt.chk('refused list shows the reply','I am in Mumbai',tt.act('viewer',$q$SELECT deployment_list('declined')->'rows'->0->>'reply'$q$));
SELECT tt.chk('send again to a driver','false',tt.act('manager2',$q$SELECT deployment_send('{driver}','{u1}',2,'{today}',NULL,NULL,'call','Two guards','{d}')->>'has_app'$q$));
SELECT tt.chk('old one says sent again','true',tt.act('manager2',$q$SELECT deployment_list('declined')->'rows'->0->>'sent_again'$q$));
SELECT tt.put('e',tt.see($q$SELECT id::text FROM deployment_alerts WHERE candidate_id='{driver}'$q$));
SELECT tt.chk('cancel needs a reason','ERR: Write why%',tt.act('manager2',$q$SELECT deployment_cancel('{e}','')$q$));
SELECT tt.chk('leadership cannot cancel','ERR: You cannot cancel%',tt.act('viewer',$q$SELECT deployment_cancel('{e}','x')$q$));
SELECT tt.chk('cancel','',tt.act('manager2',$q$SELECT deployment_cancel('{e}','Client solved it')$q$));
SELECT tt.chk('person told','1',tt.notes('driver','own_deployment_cancelled'));

-- Accept, place, done.
SELECT tt.chk('new alert','true',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u1}',2,'{today}',NULL,NULL,'call','Two guards now')->>'has_app'$q$));
SELECT tt.put('d',tt.see($q$SELECT id::text FROM deployment_alerts WHERE status='sent'$q$));
SELECT tt.chk('not done before accepting','ERR: Accept the alert first',tt.act('fo',$q$SELECT deployment_done('{d}',2)$q$));
SELECT tt.chk('accept','accepted',tt.act('fo',$q$SELECT deployment_answer('{d}',true)->>'status'$q$));
SELECT tt.chk('accept twice','ERR: This alert was already%',tt.act('fo',$q$SELECT deployment_answer('{d}',true)$q$));
SELECT tt.chk('may now add guards there','true',tt.act('fo',$q$SELECT current_user_can_onboard_unit('{u1}')$q$));
SELECT tt.chk('and send guards there on duty','true',tt.act('fo',$q$SELECT count(*)>0 FROM duty_assign_site_roles('{u1}')$q$));
SELECT tt.chk('but at no other client','false',tt.act('fo',$q$SELECT current_user_can_onboard_unit('{u3}')$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO candidates(id,full_name,mobile,role_key,status,is_enabled,unit_id,created_by,onboarding_details,application_date,preferred_joining_date,gender) VALUES (gen_random_uuid(),'Temp Guard One','7000000001','guard','pending',true,tt.fill('{u1}')::uuid,tt.fill('{fo_uid}')::uuid,'{"hire_kind":"temporary"}',current_date,current_date,'');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('control room sees the temporary guard','Temp Guard One|waiting',tt.act('manager2',$q$SELECT (p->>'name')||'|'||(p->>'state') FROM (SELECT deployment_list('open')->'rows'->0->'people'->0 p) x$q$));
SELECT tt.chk('not under the alert that was refused','0',tt.act('manager2',$q$SELECT jsonb_array_length(deployment_list('declined')->'rows'->0->'people')::text$q$));
SELECT tt.chk('fewer than asked needs a reason','ERR: Fewer guards%',tt.act('fo',$q$SELECT deployment_done('{d}',1)$q$));
SELECT tt.chk('done','done',tt.act('fo',$q$SELECT deployment_done('{d}',1,'Second guard comes tomorrow')->>'status'$q$));
SELECT tt.chk('control room told','Deployment done: 1 of 2 placed',tt.see($q$SELECT title FROM notifications WHERE user_id='{manager2_uid}' AND type='deployment:done'$q$));
SELECT tt.chk('leadership sees it','1|1',tt.act('viewer',$q$SELECT (deployment_list('done')->'rows'->0->>'placed')||'|'||(deployment_list('done')->'counts'->>'done_today')$q$));
SELECT tt.chk('access at that client ends','false',tt.act('fo',$q$SELECT current_user_can_onboard_unit('{u1}')$q$));

-- No answer.
SELECT tt.chk('one more','true',tt.act('manager2',$q$SELECT deployment_send('{fo}','{u3}',1,'{today}',NULL,NULL,'call','One guard')->>'has_app'$q$));
DELETE FROM presence_check_pushes;
SELECT tt.chk('too early to ring again','0',tt.see($q$SELECT deployment_alerts_tick()::text$q$));
DO $x$ BEGIN FOR i IN 1..4 LOOP UPDATE deployment_alerts SET last_ring_at=now()-interval '6 minutes' WHERE status='sent'; PERFORM deployment_alerts_tick(); END LOOP; END $x$;
SELECT tt.chk('rang 3 more times','3',tt.see($q$SELECT count(*)::text FROM presence_check_pushes$q$));
SELECT tt.chk('then the control room is told once','1',tt.notes('manager2','deployment:noanswer'));
UPDATE deployment_alerts SET last_ring_at=now()-interval '6 minutes' WHERE status='sent';
SELECT tt.chk('and it stops','0',tt.see($q$SELECT deployment_alerts_tick()::text$q$));

-- Called off after guards were asked: duties go, the new person is not approved, the temporary client closes.
SET LOCAL session_replication_role = replica;
DELETE FROM deployment_alerts;
SELECT tt.put('t',gen_random_uuid()::text);
INSERT INTO units SELECT (jsonb_populate_record(u,jsonb_build_object('id',tt.fill('{t}'),'code','TEMPCALL1','name','Temp call off','status','active'))).* FROM units u WHERE id=tt.fill('{u1}')::uuid;
INSERT INTO deployment_alerts(candidate_id,unit_id,people_needed,start_date,end_date,asked_by,message,sent_by,sent_by_user,status,temp_unit_id) SELECT tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid,2,tt.fill('{today}')::date,tt.fill('{today}')::date+1,'call','Call off test',tt.fill('{manager2}')::uuid,tt.fill('{manager2_uid}')::uuid,'accepted',tt.fill('{t}')::uuid;
INSERT INTO duty_assignments(candidate_id,unit_id,assigned_by,duty_date,end_date,shift,start_time,duty_hours,status) VALUES (tt.fill('{driver}')::uuid,tt.fill('{t}')::uuid,tt.fill('{fo}')::uuid,tt.fill('{today}')::date,tt.fill('{today}')::date+1,'general','08:00',12,'accepted');
UPDATE candidates SET unit_id=tt.fill('{t}')::uuid,status='pending' WHERE mobile='7000000001';
SET LOCAL session_replication_role = origin;
SELECT tt.put('k',tt.see($q$SELECT id::text FROM deployment_alerts$q$));
SELECT tt.chk('cancel after accepting','',tt.act('manager2',$q$SELECT deployment_cancel('{k}','Client solved it')$q$));
SELECT tt.chk('guard is called back','cancelled|1',tt.see($q$SELECT status||'|'||(SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND type='duty_cancelled') FROM duty_assignments WHERE unit_id='{t}'$q$));
SELECT tt.chk('new person is not approved','rejected',tt.see($q$SELECT status::text FROM candidates WHERE mobile='7000000001'$q$));
SELECT tt.chk('temporary client is closed','inactive',tt.see($q$SELECT status::text FROM units WHERE id='{t}'$q$));
SELECT tt.chk('inner call-off is closed','ERR: permission denied%',tt.act('manager2',$q$SELECT _deployment_call_off(NULL,'x')$q$));
"""

if __name__ == "__main__":
    t.run("control-room-deployment", CHECKS, trips=False)
