"""Visits and night routes that run past midnight. LOCAL test database only, rolled back."""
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

INSERT INTO storage.objects(bucket_id,name) VALUES('field-visit-proofs',tt.fill('{fo}/n.jpg')),('field-visit-proofs',tt.fill('{fo}/sign.png'));
SELECT tt.put('v2',tt.act('manager',$q$SELECT night_saved_route_save(NULL,'{b}','Route 2',ARRAY['{s6}','{s5}','{s9}']::uuid[])$q$));
SELECT tt.chk('assign','1',tt.act('manager',$q$SELECT night_route_assign('{v2}','{fo}',ARRAY['{today}']::date[])$q$));
SELECT tt.put('r',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid;
UPDATE night_routes SET status='accepted',answered_at=now(),sent_at=now(),starts_at=now()-interval '1 hour',ends_at=now()+interval '4 hours';
SELECT tt.put('q',tt.act('manager',$q$SELECT (visit_request_send('{fo}','{s10}','emergency','Fight')).id$q$));
SELECT tt.act('fo',$q$SELECT visit_request_answer('{q}',true)$q$);

-- A list saved from an old screen never removes the accepted urgent site, and it stays first.
SELECT tt.chk('old list saved','%-%',tt.act('manager',$q$SELECT night_route_change('{r}',NULL,NULL,ARRAY['{s9}','{s6}','{s5}']::uuid[])->>'id'$q$));
SELECT tt.chk('urgent site still first','Night site 10',tt.act('fo',$q$SELECT split_part(my_night_route()->'stops'->0->>'site',' — ',2)$q$));
SELECT tt.chk('officer still has it','acknowledged',tt.see($q$SELECT status FROM field_visit_requests WHERE id='{q}'$q$));

-- Two urgent sites: the one on top can be done.
SELECT tt.act('manager2',$q$SELECT night_route_urgent('{r}','{s12}','Guard not answering')$q$);
SELECT tt.put('p12',id::text) FROM night_route_stops WHERE unit_id=tt.fill('{s12}')::uuid AND route_id=tt.fill('{r}')::uuid;
SELECT tt.chk('second urgent is on top','Night site 12',tt.act('fo',$q$SELECT split_part(my_night_route()->'stops'->0->>'site',' — ',2)$q$));
SELECT tt.chk('and can be completed','%"done": true%',tt.act('fo',$q$SELECT night_stop_proof('{p12}',NULL,'{fo}/n.jpg','ok',19.2,73.8,10)$q$));
SELECT tt.chk('it is done','done',tt.see($q$SELECT status FROM night_route_stops WHERE id='{p12}'$q$));

-- Left over, done in the daytime: it leaves the next night.
UPDATE night_routes SET ends_at=now()-interval '1 minute' WHERE id=tt.fill('{r}')::uuid;
SELECT night_routes_tick();
SELECT tt.put('r2',id::text) FROM night_routes WHERE candidate_id=tt.fill('{fo}')::uuid AND status<>'closed';
SELECT tt.chk('urgent moved to the next night','1',tt.see($q$SELECT count(*) FROM night_route_stops WHERE route_id='{r2}' AND request_id='{q}' AND status='pending'$q$));
UPDATE field_visit_requests SET status='completed',completed_at=now() WHERE id=tt.fill('{q}')::uuid;
SELECT tt.chk('done by day: off the night','0',tt.see($q$SELECT count(*) FROM night_route_stops WHERE route_id='{r2}' AND unit_id='{s10}' AND status='pending'$q$));

-- Nobody approved the night: left-over sites still move on, its other sites do not.
UPDATE night_routes SET status='draft',sent_at=NULL,ends_at=now()-interval '1 minute' WHERE id=tt.fill('{r2}')::uuid;
SELECT tt.put('left',count(*)::text) FROM night_route_stops WHERE route_id=tt.fill('{r2}')::uuid AND status='pending' AND (carried_from IS NOT NULL OR urgent);
SELECT night_routes_tick();
SELECT tt.chk('left-over sites kept','same',tt.see($q$SELECT CASE WHEN {left}>0 AND count(*) FILTER (WHERE carried_from IS NOT NULL)={left} THEN 'same' ELSE 'lost '||count(*) END FROM night_route_stops s JOIN night_routes n ON n.id=s.route_id WHERE n.candidate_id='{fo}' AND n.status<>'closed' AND s.status='pending'$q$));

-- Accepted before midnight, not reached: it is there the next day. Only accepted requests, and only one is running.
DELETE FROM night_routes;
SELECT tt.put('q2',tt.act('manager',$q$SELECT (visit_request_send('{fo}','{s11}','emergency','Late call')).id$q$));
SELECT tt.act('fo',$q$SELECT visit_request_answer('{q2}',true)$q$);
UPDATE field_visit_plans SET plan_date=plan_date-1 WHERE request_id=tt.fill('{q2}')::uuid;
INSERT INTO field_visit_plans(candidate_id,unit_id,plan_date,purpose,status) VALUES(tt.fill('{fo}')::uuid,tt.fill('{s9}')::uuid,tt.fill('{today}')::date-1,'site_visit','planned');
SELECT tt.chk('one visit is carried','1',tt.see('SELECT _visit_plans_carry()'));
SELECT tt.chk('it is the running one today','planned|true',tt.see($q$SELECT status||'|'||(plan_date='{today}') FROM field_visit_plans WHERE request_id='{q2}'$q$));
SELECT tt.chk('nobody can run it by hand','ERR: permission denied%',tt.act('manager','SELECT _visit_plans_carry()'));

-- The control room takes it back.
SELECT tt.chk('a driver cannot cancel','ERR: Only a manager%',tt.act('driver',$q$SELECT visit_request_cancel('{q2}','x')$q$));
SELECT tt.chk('a reason is needed','ERR: Add why%',tt.act('manager',$q$SELECT visit_request_cancel('{q2}',' ')$q$));
SELECT tt.act('manager',$q$SELECT visit_request_cancel('{q2}','Client called off')$q$);
SELECT tt.chk('cancelled for both','cancelled|cancelled|Client called off',tt.see($q$SELECT q.status||'|'||p.status||'|'||q.decline_reason FROM field_visit_requests q JOIN field_visit_plans p ON p.request_id=q.id WHERE q.id='{q2}'$q$));
SELECT tt.chk('only once','ERR: The officer is already%',tt.act('manager',$q$SELECT visit_request_cancel('{q2}','again')$q$));

-- A visit opened before midnight counts as running for 12 hours, an old forgotten one does not.
SELECT tt.chk('still on','true|false|false',tt.see($q$SELECT _visit_still_on('{today}'::date-1,now()-interval '3 hours')||'|'||_visit_still_on('{today}'::date-1,now()-interval '13 hours')||'|'||_visit_still_on('{today}'::date-5,now()-interval '120 hours')$q$));
"""
t.run("past-midnight", CHECKS, trips=False)
