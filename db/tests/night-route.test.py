"""Night route: saved routes, random nights, who may change them, 22:45 notice, accept / decline, proof per place, urgent visit on top, left-over sites. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/night-route.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM night_route_stops; DELETE FROM night_route_proofs; DELETE FROM night_routes; DELETE FROM night_route_settings;
DELETE FROM night_saved_routes; DELETE FROM night_weeks_made;
UPDATE candidates SET role_key='control_center_head' WHERE id=tt.fill('{manager}')::uuid;
UPDATE candidates SET role_key='operations_manager' WHERE id=tt.fill('{manager2}')::uuid;
DELETE FROM access_overrides WHERE module_key='field_sense';
DELETE FROM role_permissions WHERE module_key='field_sense' AND sub_module_key='deployments' AND role_key IN ('control_center_head','operations_manager');
INSERT INTO role_permissions(role_key,module_key,sub_module_key,can_view,can_edit) VALUES ('control_center_head','field_sense','deployments',true,true);
UPDATE candidates SET status='inactive' WHERE role_key='field_officer' AND id<>tt.fill('{fo}')::uuid;
UPDATE candidates SET role_key='field_officer', status='active' WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET reports_to=tt.fill('{manager2}')::uuid WHERE id=tt.fill('{fo}')::uuid;
INSERT INTO device_push_tokens(user_id,token,platform) VALUES (tt.fill('{fo_uid}')::uuid,'night-fo','android');
SELECT tt.put('b',id::text) FROM branches ORDER BY id LIMIT 1;
DELETE FROM field_officer_scope;
-- 12 made-up sites, 4 for each of the three officers.
SELECT tt.put('s'||n, gen_random_uuid()::text) FROM generate_series(1,12) n;
INSERT INTO units SELECT (jsonb_populate_record(NULL::units, to_jsonb(u) || jsonb_build_object('id',tt.fill('{s'||n||'}'),'code','NR'||n,'name','Night site '||n,'latitude',18+n*0.1,'longitude',73.8,'geofence_radius_m',NULL,'status','active','is_billable',true))).* FROM (SELECT * FROM units WHERE status='active' LIMIT 1) u, generate_series(1,12) n;
INSERT INTO field_officer_scope(candidate_id,unit_id,branch_id,unit_name,is_primary,source,guard_count)
 SELECT tt.fill('{'||(ARRAY['fo','driver','driver2'])[1+(n-1)/4]||'}')::uuid, tt.fill('{s'||n||'}')::uuid, tt.fill('{b}')::uuid, 'Night site '||n, false, 'test', 0 FROM generate_series(1,12) n;
INSERT INTO night_route_settings(branch_id,enabled,stops_per_officer) VALUES (tt.fill('{b}')::uuid,true,3);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('officer cannot open the board','ERR: You cannot see%',tt.act('fo',$q$SELECT night_routes_board(current_date)$q$));
SELECT tt.chk('officer cannot make a route','ERR: Only the control room%',tt.act('fo',$q$SELECT night_saved_route_save(NULL,'{b}','X1',ARRAY['{s1}']::uuid[])$q$));
SELECT tt.chk('operations manager sees','false',tt.act('manager2',$q$SELECT night_plan_board()->>'can_edit'$q$));
SELECT tt.chk('operations manager cannot make a route','ERR: Only the control room%',tt.act('manager2',$q$SELECT night_saved_route_save(NULL,'{b}','X1',ARRAY['{s1}']::uuid[])$q$));
SELECT tt.chk('operations manager cannot assign','ERR: Only the control room%',tt.act('manager2',$q$SELECT night_route_assign('{s1}','{fo}',ARRAY[current_date])$q$));
SELECT tt.chk('tables are closed','ERR: permission denied%',tt.act('fo',$q$SELECT count(*) FROM night_routes$q$));
SELECT tt.chk('saved routes are closed','ERR: permission denied%',tt.act('manager',$q$SELECT count(*) FROM night_saved_routes$q$));
SELECT tt.chk('control room sees','true',tt.act('manager',$q$SELECT night_plan_board()->>'can_edit'$q$));
SELECT tt.chk('needs a site','ERR: Add at least%',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}','Route 1','{}'::uuid[])$q$));
SELECT tt.put('v1',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}','Route 1',ARRAY['{s1}','{s2}','{s3}','{s4}']::uuid[])$q$));
SELECT tt.put('v2',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}','Route 2',ARRAY['{s6}','{s5}','{s9}']::uuid[])$q$));
SELECT tt.put('v3',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}','Route 3',ARRAY['{s10}','{s11}','{s12}']::uuid[])$q$));
SELECT tt.chk('same name refused','ERR: There is already%',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}',' route 1 ',ARRAY['{s1}']::uuid[])$q$));
SELECT tt.chk('sites keep their order','Night site 6,Night site 5,Night site 9',tt.see($q$SELECT string_agg(u.name,',' ORDER BY x.position) FROM night_saved_route_sites x JOIN units u ON u.id=x.unit_id WHERE saved_id='{v2}'$q$));
-- Random nights.
UPDATE night_route_settings SET stops_per_officer=20, nights_per_week=2;
SELECT tt.put('mon',(date_trunc('week',now() AT TIME ZONE 'Asia/Kolkata')::date+7)::text);
SELECT tt.chk('two nights for each of 3 officers','6',tt.see($q$SELECT _night_plan_week('{b}','{mon}')$q$));
SELECT tt.chk('2 each','2,2,2',tt.see($q$SELECT string_agg(n::text,',') FROM (SELECT count(*) n FROM night_routes GROUP BY candidate_id) x$q$));
SELECT tt.chk('no route twice in a night','0',tt.see($q$SELECT count(*) FROM (SELECT 1 FROM night_routes GROUP BY route_date,saved_id HAVING count(*)>1) x$q$));
SELECT tt.chk('never two nights in a row','0',tt.see($q$SELECT count(*) FROM night_routes a JOIN night_routes b ON b.candidate_id=a.candidate_id AND b.route_date=a.route_date+1$q$));
SELECT tt.chk('every route is used','3',tt.see($q$SELECT count(DISTINCT saved_id) FROM night_routes$q$));
SELECT tt.chk('ready without approval','approved',tt.see($q$SELECT string_agg(DISTINCT status,',') FROM night_routes$q$));
SELECT tt.chk('planning twice adds nothing','0',tt.see($q$SELECT _night_plan_week('{b}','{mon}')$q$));
SELECT tt.act('manager',$q$SELECT night_saved_route_save('{v2}','{b}','Route 2',ARRAY['{s6}','{s5}','{s9}','{s8}']::uuid[])$q$);
SELECT tt.chk('coming nights follow the saved route','4',tt.see($q$SELECT max(n)||'' FROM (SELECT count(*) n FROM night_route_stops s JOIN night_routes r ON r.id=s.route_id WHERE r.saved_id='{v2}' GROUP BY r.id) x$q$));
SELECT tt.chk('new random nights','%',tt.act('manager',$q$SELECT night_weeks_shuffle('{b}')$q$));
SELECT tt.chk('officers cannot shuffle','ERR: Only the control room%',tt.act('fo',$q$SELECT night_weeks_shuffle('{b}')$q$));
UPDATE night_route_settings SET approve_first=true;
SELECT tt.act('manager',$q$SELECT night_weeks_shuffle('{b}')$q$);
SELECT tt.chk('approval when switched on','draft',tt.see($q$SELECT string_agg(DISTINCT status,',') FROM night_routes$q$));
UPDATE night_route_settings SET approve_first=false;
DELETE FROM night_routes;
-- By hand.
SELECT tt.chk('assign tonight','1',tt.act('manager',$q$SELECT night_route_assign('{v2}','{fo}',ARRAY['{today}']::date[])$q$));
SELECT tt.chk('one route a night','ERR: % already has a night route%',tt.act('manager',$q$SELECT night_route_assign('{v3}','{fo}',ARRAY['{today}']::date[])$q$));
SELECT tt.chk('route goes to one officer','ERR: Route 2 already goes%',tt.act('manager',$q$SELECT night_route_assign('{v2}','{driver}',ARRAY['{today}']::date[])$q$));
SELECT tt.put('r',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid;
SELECT tt.act('manager',$q$SELECT night_route_change('{r}',NULL,NULL,ARRAY['{s6}','{s5}','{s9}']::uuid[])$q$);
SELECT tt.chk('exact order kept','Night site 6,Night site 5,Night site 9',tt.see($q$SELECT string_agg(u.name,',' ORDER BY s.position) FROM night_route_stops s JOIN units u ON u.id=s.unit_id WHERE route_id='{r}'$q$));
SELECT tt.chk('empty list refused','ERR: Keep at least%',tt.act('manager',$q$SELECT night_route_change('{r}',NULL,NULL,'{}'::uuid[])$q$));
SELECT tt.chk('operations manager cannot change','ERR: Only the control room%',tt.act('manager2',$q$SELECT night_route_change('{r}',NULL,NULL,ARRAY['{s6}']::uuid[])$q$));
UPDATE night_routes SET status='approved',sent_at=NULL,rings=0,tell_at=now()+interval '1 hour',starts_at=now()+interval '2 hours',ends_at=now()+interval '6 hours';
SELECT tt.chk('not on the phone yet','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
DELETE FROM presence_check_pushes; UPDATE night_route_settings SET enabled=false, make_at='00:00';
SELECT night_routes_tick();
SELECT tt.chk('evening notice, no ring','approved|1|0',tt.see($q$SELECT status||'|'||(SELECT count(*) FROM notifications WHERE user_id='{fo_uid}' AND title='You have a night route tonight' AND message LIKE 'Route 2%3 sites%')||'|'||(SELECT count(*) FROM presence_check_pushes) FROM night_routes WHERE id='{r}'$q$));
UPDATE night_routes SET tell_at=now()-interval '1 minute';
SELECT night_routes_tick(); SELECT night_routes_tick();
SELECT tt.chk('told and rung once','sent|1|1',tt.see($q$SELECT status||'|'||rings||'|'||(SELECT count(*) FROM presence_check_pushes WHERE link LIKE '%night={r}') FROM night_routes WHERE id='{r}'$q$));
SELECT tt.chk('someone else cannot answer','ERR: This is not your%',tt.act('driver',$q$SELECT night_route_answer('{r}',true)$q$));
SELECT tt.chk('decline needs a reason','ERR: Tell your manager%',tt.act('fo',$q$SELECT night_route_answer('{r}',false,' ')$q$));
SELECT tt.act('fo',$q$SELECT night_route_answer('{r}',false,'Not feeling well')$q$);
SELECT tt.chk('control room told why','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{manager_uid}' AND type='night_route:declined' AND message LIKE '%Not feeling well%'$q$));
SELECT tt.chk('gone from the phone','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
UPDATE night_routes SET status='sent' WHERE id=tt.fill('{r}')::uuid;
SELECT tt.act('fo',$q$SELECT night_route_answer('{r}',true)$q$);
SELECT tt.chk('accepted, with the route name','accepted|Route 2',tt.act('fo',$q$SELECT (my_night_route()->>'status')||'|'||(my_night_route()->>'route_name')$q$));
SELECT tt.put('p6',id::text) FROM night_route_stops WHERE route_id=tt.fill('{r}')::uuid AND unit_id=tt.fill('{s6}')::uuid;
SELECT tt.put('p5',id::text) FROM night_route_stops WHERE route_id=tt.fill('{r}')::uuid AND unit_id=tt.fill('{s5}')::uuid;
INSERT INTO storage.objects(bucket_id,name) VALUES('field-visit-proofs',tt.fill('{fo}/n.jpg'));
SELECT tt.chk('not before the start','ERR: The night route starts%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','ok',18.6,73.8,10)$q$));
UPDATE night_routes SET starts_at=now()-interval '1 minute';
SELECT tt.chk('wrong place','ERR: You are%Go within 300 m%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','ok',18.7,73.8,10)$q$));
SELECT tt.chk('no photo','ERR: A photo%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/zz.jpg','ok',18.6,73.8,10)$q$));
SELECT tt.chk('no feedback','ERR: Add your feedback%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','',18.6,73.8,10)$q$));
SELECT tt.chk('someone else','ERR: This is not your%',tt.act('driver',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','ok',18.6,73.8,10)$q$));
SELECT tt.chk('done','%"done": true%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','Guard awake',18.6,73.8,10)$q$));
SELECT tt.chk('kept as a site visit','site_visit|Night route. Guard awake',tt.see($q$SELECT v.purpose||'|'||v.visit_notes FROM night_route_stops s JOIN field_visits v ON v.id=s.visit_id WHERE s.id='{p6}' AND v.check_out_at IS NOT NULL$q$));
SELECT tt.chk('twice refused','ERR: This site is already%',tt.act('fo',$q$SELECT night_stop_proof('{p6}',NULL,'{fo}/n.jpg','x',18.6,73.8,10)$q$));
-- Two gates: both are needed.
INSERT INTO unit_places(unit_id,name,latitude,longitude,position) SELECT tt.fill('{s5}')::uuid,'Gate '||n,18.5+n*0.01,73.8,n FROM generate_series(1,2) n;
SELECT tt.put('g'||position,id::text) FROM unit_places WHERE unit_id=tt.fill('{s5}')::uuid;
SELECT tt.chk('gate needed','ERR: Choose the location%',tt.act('fo',$q$SELECT night_stop_proof('{p5}',NULL,'{fo}/n.jpg','ok',18.51,73.8,10)$q$));
SELECT tt.chk('gate 1','%"done": false%"left": 1%',tt.act('fo',$q$SELECT night_stop_proof('{p5}','{g1}','{fo}/n.jpg','ok',18.51,73.8,10)$q$));
SELECT tt.chk('gate 2 from gate 1: refused','ERR: You are%Gate 2%',tt.act('fo',$q$SELECT night_stop_proof('{p5}','{g2}','{fo}/n.jpg','ok',18.51,73.8,10)$q$));
SELECT tt.chk('gate 2','%"done": true%',tt.act('fo',$q$SELECT night_stop_proof('{p5}','{g2}','{fo}/n.jpg','ok',18.52,73.8,10)$q$));
-- An urgent visit from the control room goes on top of the night route.
INSERT INTO storage.objects(bucket_id,name) VALUES('field-visit-proofs',tt.fill('{fo}/sign.png'));
SELECT tt.put('q',tt.act('manager',$q$SELECT (visit_request_send('{fo}','{s10}','emergency','Fight at the site')).id$q$));
SELECT tt.chk('urgent visit on top','Night site 10|Night site 9',tt.act('fo',$q$SELECT string_agg(split_part(x->>'site',' — ',2),'|') FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending'$q$));
SELECT tt.chk('normal visit stays a day visit','0',tt.see($q$SELECT count(*) FROM night_route_stops WHERE request_id=(SELECT (r).id FROM (SELECT r FROM field_visit_requests r WHERE priority='normal' ORDER BY created_at DESC LIMIT 1) z)$q$));
SELECT tt.act('fo',$q$SELECT visit_request_answer('{q}',false,'Too far')$q$);
SELECT tt.chk('declined: route as before','Night site 9',tt.act('fo',$q$SELECT string_agg(split_part(x->>'site',' — ',2),'|') FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending'$q$));
SELECT tt.put('q',tt.act('manager',$q$SELECT (visit_request_send('{fo}','{s10}','emergency','Fight at the site')).id$q$));
SELECT tt.chk('accept keeps the night route',tt.fill('{r}'),tt.act('fo',$q$SELECT visit_request_answer('{q}',true)->>'night'$q$));
SELECT tt.chk('no day plan made','0',tt.see($q$SELECT count(*) FROM field_visit_plans WHERE request_id='{q}'$q$));
SELECT tt.put('p9',id::text) FROM night_route_stops WHERE route_id=tt.fill('{r}')::uuid AND unit_id=tt.fill('{s9}')::uuid;
SELECT tt.put('p10',id::text) FROM night_route_stops WHERE route_id=tt.fill('{r}')::uuid AND unit_id=tt.fill('{s10}')::uuid;
SELECT tt.chk('others wait','ERR: Go to the urgent%',tt.act('fo',$q$SELECT night_stop_proof('{p9}',NULL,'{fo}/n.jpg','ok',18.9,73.8,10)$q$));
SELECT tt.chk('needs who was met','ERR: Write who%',tt.act('fo',$q$SELECT night_stop_proof('{p10}',NULL,'{fo}/n.jpg','ok',19.0,73.8,10)$q$));
SELECT tt.chk('needs the sign','ERR: The signature%',tt.act('fo',$q$SELECT night_stop_proof('{p10}',NULL,'{fo}/n.jpg','ok',19.0,73.8,10,NULL,'Mr. Patil')$q$));
SELECT tt.chk('urgent done','%"done": true%',tt.act('fo',$q$SELECT night_stop_proof('{p10}',NULL,'{fo}/n.jpg','Settled',19.0,73.8,10,'{fo}/sign.png','Mr. Patil')$q$));
SELECT tt.chk('control room sees it done, with proof',tt.fill('completed|Mr. Patil|{fo}/sign.png'),tt.see($q$SELECT q.status||'|'||v.client_name||'|'||v.client_signature_url FROM field_visit_requests q JOIN field_visits v ON v.id=q.visit_id WHERE q.id='{q}'$q$));
SELECT tt.chk('same site again the same night','%',tt.act('manager',$q$SELECT (visit_request_send('{fo}','{s10}','emergency','Again')).id$q$));
SELECT tt.chk('again on top','Night site 10',tt.act('fo',$q$SELECT split_part(x->>'site',' — ',2) FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending' LIMIT 1$q$));
UPDATE field_visit_requests SET status='cancelled' WHERE candidate_id=tt.fill('{fo}')::uuid AND status='pending';
SELECT tt.chk('cancelled: off the list','Night site 9',tt.act('fo',$q$SELECT string_agg(split_part(x->>'site',' — ',2),'|') FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending'$q$));
-- Urgent added on the night page.
DELETE FROM presence_check_pushes;
SELECT tt.act('manager2',$q$SELECT night_route_urgent('{r}','{s12}','Guard not answering')$q$);
SELECT tt.chk('urgent first','Night site 12',tt.act('fo',$q$SELECT split_part(x->>'site',' — ',2) FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending' LIMIT 1$q$));
SELECT tt.chk('phone rings','1',tt.see('SELECT count(*) FROM presence_check_pushes'));
SELECT tt.act('fo',$q$SELECT night_route_urgent('{r}','{s11}','Client called')$q$);
SELECT tt.chk('own urgent reaches managers','%',tt.notes('manager','night_route:urgent'));
SELECT tt.chk('live place','1',tt.act('fo',$q$SELECT 1 FROM night_route_ping('{r}',18.6,73.8,10)$q$));
SELECT tt.chk('finish needs a reason','ERR: Tell why some%',tt.act('fo',$q$SELECT night_route_finish('{r}')$q$));
-- Left-over sites: the officer already has a route tomorrow, they go on top of it, urgent first.
SELECT tt.chk('tomorrow is set','1',tt.act('manager',$q$SELECT night_route_assign('{v1}','{fo}',ARRAY['{today}'::date+1])$q$));
SELECT tt.act('fo',$q$SELECT night_route_finish('{r}','Heavy rain')$q$);
SELECT tt.chk('closed','closed|Heavy rain|3',tt.see($q$SELECT status||'|'||unfinished_reason||'|'||(SELECT count(*) FROM night_route_stops WHERE route_id=r.id AND status='missed') FROM night_routes r WHERE id='{r}'$q$));
SELECT tt.put('r2',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid AND route_date=tt.fill('{today}')::date+1;
SELECT tt.chk('left-over on top, then the route','Night site 11,Night site 12,Night site 9,Night site 1,Night site 2,Night site 3,Night site 4',tt.see($q$SELECT string_agg(split_part(x->>'site',' — ',2),',') FROM jsonb_array_elements(_night_json('{r2}')->'stops') x$q$));
SELECT tt.chk('own history','1',tt.act('fo',$q$SELECT jsonb_array_length(night_route_history())$q$));
SELECT tt.chk('others cannot read it','0',tt.act('driver',$q$SELECT jsonb_array_length(night_route_history('{fo}'))$q$));
SELECT tt.chk('shuffle keeps hand-made and left-over','7',tt.see($q$SELECT count(*) FROM night_route_stops WHERE route_id='{r2}' AND (SELECT tt.act('manager','SELECT night_weeks_shuffle(''{b}'')')) IS NOT NULL$q$));
-- Most sites in one night: new ones wait, left-over ones stay. Then nobody answers: all of it moves one more night.
UPDATE night_route_settings SET stops_per_officer=4;
DELETE FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid AND route_date>tt.fill('{today}')::date+1;
UPDATE night_routes SET status='sent',sent_at=now(),ends_at=now()-interval '1 minute' WHERE id=tt.fill('{r2}')::uuid;
SELECT night_routes_tick();
SELECT tt.chk('not answered: moves on, in order','Night site 11,Night site 12,Night site 9,Night site 1,Night site 2,Night site 3,Night site 4',tt.see($q$SELECT string_agg(split_part(x->>'site',' — ',2),',') FROM night_routes r, jsonb_array_elements(_night_json(r.id)->'stops') x WHERE r.candidate_id='{fo}' AND r.route_date='{today}'::date+2$q$));
DELETE FROM night_routes WHERE candidate_id<>tt.fill('{fo}')::uuid;
SELECT tt.chk('a route under left-over sites respects the limit','7',tt.see($q$SELECT count(*) FROM night_route_stops WHERE route_id=(SELECT _night_assign('{v2}','{fo}','{today}'::date+2,false))$q$));
-- Accepted but not finished: closed by itself, the phone asks for the reason, after the running route.
UPDATE night_routes SET status='accepted',answered_at=now(),ends_at=now()-interval '1 minute' WHERE candidate_id=tt.fill('{fo}')::uuid AND route_date=tt.fill('{today}')::date+2;
SELECT night_routes_tick();
SELECT tt.chk('reason still asked','true',tt.act('fo',$q$SELECT my_night_route()->>'reason_needed'$q$));
SELECT tt.act('fo',$q$SELECT night_route_finish((my_night_route()->>'id')::uuid,'Vehicle problem')$q$);
SELECT tt.chk('then gone','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
-- Taking a night away, and an officer who left.
SELECT tt.chk('cannot take away a closed night','ERR: This night route is closed',tt.act('manager',$q$SELECT night_route_remove('{r}')$q$));
SELECT tt.put('r3',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid AND status<>'closed' ORDER BY route_date LIMIT 1;
SELECT tt.act('manager',$q$SELECT night_route_remove('{r3}')$q$);
SELECT tt.chk('taken away','0',tt.see($q$SELECT count(*) FROM night_routes WHERE id='{r3}'$q$));
SELECT tt.act('manager',$q$SELECT night_saved_route_save('{v3}','{b}','Route 3',NULL,false)$q$);
SELECT tt.chk('removed route leaves the plan','0',tt.see($q$SELECT count(*) FROM night_routes WHERE saved_id='{v3}' AND status IN ('draft','approved')$q$));
"""
t.run("night-route", CHECKS, trips=False)
