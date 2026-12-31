"""Night route: random circle, priority, edit, approve, 22:45 notice, accept / decline, proof per place, urgent, left-over sites. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/night-route.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM night_route_stops; DELETE FROM night_route_proofs; DELETE FROM night_routes; DELETE FROM night_route_settings;
UPDATE candidates SET role_key='operations_manager' WHERE id=tt.fill('{manager}')::uuid;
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
-- Site 5 had a visit and a meeting, so it is the least important of driver's sites.
INSERT INTO field_visits(candidate_id,unit_id,visit_date,visit_seq,purpose,check_in_at,check_out_at) SELECT tt.fill('{driver}')::uuid,tt.fill('{s5}')::uuid,current_date,77,'client_meeting',now()-interval '20 minutes',now();
SET LOCAL session_replication_role = origin;
SELECT tt.chk('officer cannot open the board','ERR: Only operations%',tt.act('fo',$q$SELECT night_routes_board(current_date)$q$));
SELECT tt.chk('officer cannot make routes','ERR: Only operations%',tt.act('fo',$q$SELECT night_routes_make('{b}',current_date)$q$));
SELECT tt.chk('tables are closed','ERR: permission denied%',tt.act('fo',$q$SELECT count(*) FROM night_routes$q$));
SELECT tt.chk('three routes made','3',tt.act('manager',$q$SELECT night_routes_make('{b}','{today}')$q$));
SELECT tt.chk('making twice does nothing','0',tt.act('manager',$q$SELECT night_routes_make('{b}','{today}')$q$));
SELECT tt.chk('nobody gets own sites','0',tt.see($q$SELECT count(*) FROM night_route_stops s JOIN night_routes r ON r.id=s.route_id JOIN field_officer_scope f ON f.unit_id=s.unit_id AND f.candidate_id=r.candidate_id$q$));
SELECT tt.chk('everyone covered once','3',tt.see($q$SELECT count(DISTINCT source_id) FROM night_routes$q$));
SELECT tt.chk('3 sites each','3,3,3',tt.see($q$SELECT string_agg(n::text,',') FROM (SELECT count(*) n FROM night_route_stops GROUP BY route_id) x$q$));
SELECT tt.chk('visited site is left out','0',tt.see($q$SELECT count(*) FROM night_route_stops WHERE unit_id='{s5}'$q$));
SELECT tt.chk('made again','3',tt.act('manager',$q$SELECT night_routes_make('{b}','{today}',true)$q$));
SELECT tt.put('r',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid;
SELECT tt.chk('change whose sites: not own','ERR: Officers check other%',tt.act('manager',$q$SELECT night_route_change('{r}',NULL,'{fo}')$q$));
SELECT tt.act('manager',$q$SELECT night_route_change('{r}',NULL,(SELECT '{driver}'::uuid))$q$);
SELECT tt.act('manager',$q$SELECT night_route_change('{r}',NULL,NULL,ARRAY['{s6}','{s5}','{s9}']::uuid[])$q$);
SELECT tt.chk('exact order kept','Night site 6,Night site 5,Night site 9',tt.see($q$SELECT string_agg(u.name,',' ORDER BY s.position) FROM night_route_stops s JOIN units u ON u.id=s.unit_id WHERE route_id='{r}'$q$));
SELECT tt.chk('empty list refused','ERR: Keep at least%',tt.act('manager',$q$SELECT night_route_change('{r}',NULL,NULL,'{}'::uuid[])$q$));
SELECT tt.chk('not visible before approval','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
UPDATE night_routes SET tell_at=now()+interval '1 hour',starts_at=now()+interval '2 hours',ends_at=now()+interval '6 hours';
SELECT tt.chk('approve','1',tt.act('manager',$q$SELECT night_routes_approve(ARRAY['{r}']::uuid[])$q$));
SELECT night_routes_tick();
SELECT tt.chk('not told early','approved',tt.see($q$SELECT status FROM night_routes WHERE id='{r}'$q$));
UPDATE night_routes SET tell_at=now()-interval '1 minute';
SELECT night_routes_tick(); SELECT night_routes_tick();
SELECT tt.chk('told and rung once','sent|1|1',tt.see($q$SELECT status||'|'||rings||'|'||(SELECT count(*) FROM presence_check_pushes WHERE link LIKE '%night={r}') FROM night_routes WHERE id='{r}'$q$));
SELECT tt.chk('drafts are never sent','2',tt.see($q$SELECT count(*) FROM night_routes WHERE status='draft'$q$));
SELECT tt.chk('someone else cannot answer','ERR: This is not your%',tt.act('driver',$q$SELECT night_route_answer('{r}',true)$q$));
SELECT tt.chk('decline needs a reason','ERR: Tell your manager%',tt.act('fo',$q$SELECT night_route_answer('{r}',false,' ')$q$));
SELECT tt.act('fo',$q$SELECT night_route_answer('{r}',false,'Not feeling well')$q$);
SELECT tt.chk('manager told why','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{manager_uid}' AND type='night_route:declined' AND message LIKE '%Not feeling well%'$q$));
SELECT tt.chk('gone from the phone','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
UPDATE night_routes SET status='sent' WHERE id=tt.fill('{r}')::uuid;
SELECT tt.act('fo',$q$SELECT night_route_answer('{r}',true)$q$);
SELECT tt.chk('accepted, visible','accepted',tt.act('fo',$q$SELECT my_night_route()->>'status'$q$));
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
-- Urgent goes first, phone rings, control room and manager hear it.
DELETE FROM presence_check_pushes;
SELECT tt.act('manager',$q$SELECT night_route_urgent('{r}','{s10}','Guard not answering')$q$);
SELECT tt.chk('urgent first','Night site 10',tt.act('fo',$q$SELECT split_part(x->>'site',' — ',2) FROM jsonb_array_elements(my_night_route()->'stops') x WHERE x->>'status'='pending' LIMIT 1$q$));
SELECT tt.chk('phone rings','1',tt.see('SELECT count(*) FROM presence_check_pushes'));
SELECT tt.act('fo',$q$SELECT night_route_urgent('{r}','{s11}','Client called')$q$);
SELECT tt.chk('own urgent reaches managers','%',tt.notes('manager','night_route:urgent'));
SELECT tt.chk('live place','1',tt.act('fo',$q$SELECT 1 FROM night_route_ping('{r}',18.6,73.8,10)$q$));
SELECT tt.chk('finish needs a reason','ERR: Tell why some%',tt.act('fo',$q$SELECT night_route_finish('{r}')$q$));
SELECT tt.act('fo',$q$SELECT night_route_finish('{r}','Heavy rain')$q$);
SELECT tt.chk('closed','closed|Heavy rain|3',tt.see($q$SELECT status||'|'||unfinished_reason||'|'||(SELECT count(*) FROM night_route_stops WHERE route_id=r.id AND status='missed') FROM night_routes r WHERE id='{r}'$q$));
SELECT tt.chk('own history','1',tt.act('fo',$q$SELECT jsonb_array_length(night_route_history())$q$));
SELECT tt.chk('others cannot read it','0',tt.act('driver',$q$SELECT jsonb_array_length(night_route_history('{fo}'))$q$));
-- Next night: left-over sites come first.
UPDATE night_routes SET route_date=route_date-1;
SELECT tt.act('manager',$q$SELECT night_routes_make('{b}','{today}')$q$);
SELECT tt.chk('left over first','Left over from an earlier night',tt.see($q$SELECT s.why FROM night_route_stops s JOIN night_routes r ON r.id=s.route_id WHERE r.route_date='{today}' AND s.unit_id='{s10}' AND s.position<=3$q$));
-- Nobody finishes: closed by itself in the morning, the phone asks for the reason.
UPDATE night_routes SET status='accepted',answered_at=now(),ends_at=now()-interval '1 minute' WHERE route_date=tt.fill('{today}')::date AND candidate_id=tt.fill('{fo}')::uuid;
SELECT night_routes_tick();
SELECT tt.chk('reason still asked','true',tt.act('fo',$q$SELECT my_night_route()->>'reason_needed'$q$));
SELECT tt.act('fo',$q$SELECT night_route_finish((my_night_route()->>'id')::uuid,'Vehicle problem')$q$);
SELECT tt.chk('then gone','(null)',tt.act('fo',$q$SELECT my_night_route()$q$));
"""
t.run("night-route", CHECKS, trips=False)
