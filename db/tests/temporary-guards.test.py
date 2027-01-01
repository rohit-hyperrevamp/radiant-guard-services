"""Temporary guards: request, recruiter's yes, app only for the days, stop / switch off, documents asked. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/temporary-guards.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
-- driver = staff recruiter, driver2 = field recruiter, viewer = leadership.
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{viewer}')::uuid;
DELETE FROM access_overrides WHERE module_key='recruitment' AND sub_module_key IN ('staff_hiring','field_hiring');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve)
 SELECT 'employee',p.id,o.module_key,o.sub_module_key,o.can_view,o.can_edit,o.can_delete,o.can_approve
 FROM access_overrides o, (VALUES (tt.fill('{driver}')::uuid),(tt.fill('{driver2}')::uuid)) p(id)
 WHERE o.scope_type='department' AND o.scope_id=(SELECT id FROM departments WHERE name='Recruitment') AND o.module_key IN ('recruitment','employees');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{driver}')::uuid,'recruitment','staff_hiring',true,true),('employee',tt.fill('{driver2}')::uuid,'recruitment','field_hiring',true,true);
-- A client site with a contract role, looked after by the field officer.
DO $$ DECLARE x record; BEGIN
 SELECT cc.unit_id u, cr.designation_id d INTO x FROM client_contracts cc JOIN contract_resources cr ON cr.contract_id=cc.id JOIN units un ON un.id=cc.unit_id
  WHERE cc.status='active' AND un.status='active' AND cr.designation_id IS NOT NULL AND current_date BETWEEN cc.start_date AND cc.end_date LIMIT 1;
 PERFORM tt.put('u',x.u::text), tt.put('d',x.d::text);
 UPDATE candidates SET unit_id=x.u WHERE id=tt.fill('{fo}')::uuid;
 INSERT INTO candidate_units(candidate_id,unit_id,designation_id,is_primary,sort_order) VALUES (tt.fill('{fo}')::uuid,x.u,x.d,true,0);
END $$;
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.add(_who text,_name text,_mobile text,_days text,_from text DEFAULT '0',_more text DEFAULT '') RETURNS text LANGUAGE sql AS $f$
 SELECT tt.act(_who, format($q$SELECT create_temporary_employee(_full_name=>%L,_mobile=>%L,_photo_url=>'p',_unit_id=>'{u}',_designation_id=>'{d}',_start_date=>'{today}'::date+%s,
  _kind=>'temporary',_days=>%s,_address=>'12 Sample Road, Pune',_request_key=>gen_random_uuid()%s)$q$,_name,_mobile,_from,_days,_more)) $f$;

-- One approval here; the two approvals of a control room request are tested in control-room-requests.
UPDATE workflow_steps SET is_active=false WHERE step_order=2 AND workflow_id=(SELECT id FROM workflow_definitions WHERE key='temporary_joining');
-- The request.
SELECT tt.chk('days are needed','ERR: %number of days%',tt.add('fo','Temp A','9876005501','NULL'));
SELECT tt.chk('not longer than 3 months','ERR: %3 months%',tt.add('fo','Temp A','9876005501','93'));
SELECT tt.chk('field officer sends it','%"waiting": true%',tt.put('ra',tt.add('fo','Temp A','9876005501','3')));
SELECT tt.put('a',(regexp_match(tt.fill('{ra}'),'[0-9a-f]{8}-[0-9a-f-]{27}'))[1]);
SELECT tt.chk('no ID yet','pending|',tt.see($q$SELECT status||'|'||coalesce(employee_code,'') FROM candidates WHERE id='{a}'$q$));
SELECT tt.chk('cannot log in yet','false',tt.see($q$SELECT can_phone_login('9876005501')$q$));
SELECT tt.chk('same mobile again is refused','ERR: %',tt.add('fo','Temp A2','9876005501','3'));
SELECT tt.put('q',tt.see($q$SELECT id FROM approval_requests WHERE entity_id='{a}' AND status='pending' AND workflow_key='temporary_joining'$q$));
SELECT tt.chk('title says temporary and the days','Temporary guard%3 days',tt.see($q$SELECT title FROM approval_requests WHERE id='{q}'$q$));
SELECT tt.chk('field recruiter is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver2_uid}' AND entity_id='{q}'$q$));
SELECT tt.chk('staff recruiter is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND entity_id='{q}'$q$));
SELECT tt.chk('one step, hers','true|true',tt.act('driver2',$q$SELECT can_act||'|'||is_last FROM joiner_approval_states() WHERE request_id='{q}'$q$));
SELECT tt.chk('in her pending list','true',tt.act('driver2',$q$SELECT mine_to_act FROM pending_overview() WHERE id='{q}'$q$));
SELECT tt.chk('field officer cannot accept it','ERR: %not an approver%',tt.act('fo',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('staff recruiter cannot accept it','ERR: %not an approver%',tt.act('driver',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('not by changing the record','ERR: %Press Approve%',tt.act('admin',$q$UPDATE candidates SET status='active' WHERE id='{a}'$q$));

-- Sent back, corrected, sent again: one record.
SELECT tt.chk('she sends it back','rejected',tt.act('driver2',$q$SELECT approval_decide('{q}','reject','Photo not clear')$q$));
SELECT tt.chk('the check tells the field officer','%Photo not clear%',tt.act('fo',$q$SELECT person_check(NULL,'9876005501',NULL)->'person'->>'sent_back'$q$));
SELECT tt.chk('corrected and sent again, same record','same',tt.see($q$SELECT CASE WHEN tt.add('fo','Temp A','9876005501','3') LIKE '%{a}%' THEN 'same' ELSE 'new' END$q$));
SELECT tt.put('q',tt.see($q$SELECT id FROM approval_requests WHERE entity_id='{a}' AND status='pending'$q$));
SELECT tt.chk('she accepts','approved',tt.act('driver2',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('TEMP ID, working','TEMP%|active',tt.see($q$SELECT employee_code||'|'||status FROM candidates WHERE id='{a}'$q$));
SELECT tt.chk('posted at the site','1',tt.see($q$SELECT count(*) FROM candidate_units WHERE candidate_id='{a}' AND unit_id='{u}'$q$));
SELECT tt.chk('three days','2',tt.see($q$SELECT ends_on-starts_on FROM temporary_access WHERE candidate_id='{a}'$q$));
SELECT tt.chk('can log in now','true',tt.see($q$SELECT can_phone_login('9876005501')$q$));

-- The guard's phone.
DO $$ DECLARE a uuid := gen_random_uuid(); BEGIN INSERT INTO auth.users(id,email) VALUES (a,'phone-9876005501@radiantguard.local'); PERFORM tt.put('ga_uid',a::text); INSERT INTO auth.sessions(id,user_id) VALUES (gen_random_uuid(),a); END $$;
SELECT tt.chk('sees the duty','on|3',tt.act('ga',$q$SELECT (d->>'state')||'|'||(d->>'days_left') FROM my_temporary_duty() d$q$));
SELECT tt.chk('a normal person has none','(null)',tt.act('fo',$q$SELECT my_temporary_duty()$q$));
SELECT tt.chk('sees no other people','0',tt.act('ga',$q$SELECT count(*) FROM candidates WHERE id<>'{a}'$q$));
SELECT tt.chk('cannot change own days','ERR: %Recruitment%',tt.act('ga',$q$SELECT temporary_access_set('{a}','{today}'::date+30)$q$));
SELECT tt.chk('cannot write the days table','ERR: %permission denied%',tt.act('ga',$q$UPDATE temporary_access SET ends_on=ends_on+30$q$));
SELECT tt.chk('field officer cannot change days','ERR: %Recruitment%',tt.act('fo',$q$SELECT temporary_access_set('{a}','{today}'::date+30)$q$));
SELECT tt.chk('asked for the short list','temporary',tt.act('driver2',$q$SELECT purpose FROM document_followup_pending_for('{a}') LIMIT 1$q$));
SELECT tt.chk('short list has no PAN','false',tt.act('driver2',$q$SELECT bool_or('pan'=ANY(missing)) FROM document_followup_pending_for('{a}')$q$));
SELECT tt.chk('she adds days','%',tt.act('driver2',$q$SELECT temporary_access_set('{a}','{today}'::date+9)$q$));
SELECT tt.chk('days changed','9',tt.see($q$SELECT ends_on-'{today}'::date FROM temporary_access WHERE candidate_id='{a}'$q$));
SELECT tt.chk('guard is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{ga_uid}' AND type='temporary_days'$q$));

-- Stop now, start again, days over, switched off.
SELECT tt.chk('she stops the app','%stopped_at%',tt.act('driver2',$q$SELECT temporary_access_set('{a}')$q$));
SELECT tt.chk('log in closed','false|0',tt.see($q$SELECT can_phone_login('9876005501')||'|'||(SELECT count(*) FROM auth.sessions WHERE user_id='{ga_uid}')$q$));
SELECT tt.chk('screen says over','ended',tt.act('ga',$q$SELECT my_temporary_duty()->>'state'$q$));
SELECT tt.chk('cannot start a duty','ERR: %days are over%',tt.act('ga',$q$INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES('{a}','{today}',now())$q$));
SELECT tt.chk('she starts it again','%',tt.act('driver2',$q$SELECT temporary_access_set('{a}','{today}'::date)$q$));
SELECT tt.chk('open again','true',tt.see($q$SELECT can_phone_login('9876005501')$q$));
SELECT tt.see($q$SELECT temporary_access_tick()$q$);
SELECT tt.see($q$SELECT temporary_access_tick()$q$);
SELECT tt.chk('the last day is told once','1',tt.see($q$SELECT CASE WHEN extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata')<9 THEN 1 ELSE (SELECT count(*) FROM notifications WHERE user_id='{driver2_uid}' AND type='temporary_ending') END$q$));
UPDATE temporary_access SET starts_on=tt.fill('{today}')::date-5, ends_on=tt.fill('{today}')::date-2 WHERE candidate_id=tt.fill('{a}')::uuid;
INSERT INTO auth.sessions(id,user_id) VALUES (gen_random_uuid(),tt.fill('{ga_uid}')::uuid);
SELECT tt.chk('days over: log in closes by itself','0',tt.see($q$WITH x AS (SELECT temporary_access_tick() j) SELECT CASE WHEN (j->>'sessions_ended')::int>=1 AND NOT can_phone_login('9876005501') THEN 0 ELSE 1 END FROM x$q$));
SELECT tt.chk('still an employee, attendance counts','active|true',tt.see($q$SELECT status||'|'||is_enabled FROM candidates WHERE id='{a}'$q$));
SELECT tt.act('driver2',$q$SELECT temporary_access_set('{a}','{today}'::date+5)$q$);
INSERT INTO auth.sessions(id,user_id) VALUES (gen_random_uuid(),tt.fill('{ga_uid}')::uuid);
UPDATE candidates SET is_enabled=false WHERE id=tt.fill('{a}')::uuid;
SELECT tt.chk('switched off: closed at once','false|0',tt.see($q$SELECT can_phone_login('9876005501')||'|'||(SELECT count(*) FROM auth.sessions WHERE user_id='{ga_uid}')$q$));
UPDATE candidates SET is_enabled=true WHERE id=tt.fill('{a}')::uuid;

-- The recruiter adds one herself: no second approval. Start later; the attendance sheet way is unchanged.
SELECT tt.chk('recruiter adds one: ID at once','%"waiting": false%TEMP%',tt.add('driver2','Temp B','9876005502','30','2'));
SELECT tt.chk('starts later','upcoming',tt.see($q$SELECT CASE WHEN starts_on='{today}'::date+2 THEN 'upcoming' END FROM temporary_access t JOIN candidates c ON c.id=t.candidate_id WHERE c.mobile='9876005502'$q$));
SELECT tt.chk('from the sheet: TEMP ID at once, no app','TEMP%|0',tt.put('sh',tt.act('admin',$q$WITH x AS (SELECT create_temporary_employee(_full_name=>'Temp S',_mobile=>'',_photo_url=>'',_unit_id=>'{u}',_designation_id=>'{d}',_start_date=>'{today}',_from_attendance=>true,_request_key=>gen_random_uuid()) j)
  SELECT (j->>'employee_code')||'|'||(SELECT count(*) FROM temporary_access t WHERE t.candidate_id=(j->>'id')::uuid) FROM x$q$)));

-- Permanent guard: recruiter, then leadership.
SELECT tt.put('p',tt.act('fo',$q$INSERT INTO candidates(full_name,mobile,status,non_billable,created_by,role_key) VALUES('Perm P','9876005503','pending',false,auth.uid(),'guard') RETURNING id$q$));
SELECT tt.chk('permanent keeps its two steps','employee_onboarding|2|false',tt.act('driver2',$q$SELECT r.workflow_key||'|'||j.step_count||'|'||j.is_last FROM joiner_approval_states() j JOIN approval_requests r ON r.id=j.request_id WHERE j.candidate_id='{p}'$q$));

-- Documents: one person, everyone, done.
SELECT tt.chk('ask one: a week, phone alarm','sent|7',tt.act('driver2',$q$SELECT (n->>'status')||'|'||((n->>'due_on')::date-'{today}'::date) FROM notify_document_followup('{a}') n$q$));
SELECT tt.chk('notice reached the guard','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{ga_uid}' AND type='document_followup'$q$));
SELECT tt.chk('not again right away','already_sent',tt.act('driver2',$q$SELECT notify_document_followup('{a}')->>'status'$q$));
SELECT tt.chk('staff recruiter cannot ask a guard','ERR: %other recruitment side%',tt.act('driver',$q$SELECT notify_document_followup('{a}')$q$));
SELECT tt.chk('field officer cannot ask everyone','ERR: %Not allowed%',tt.act('fo',$q$SELECT document_request_everyone(true)$q$));
SELECT tt.put('before',tt.see($q$SELECT count(*) FROM document_requests$q$));
SELECT tt.chk('looking at the number sends nothing','false',tt.act('driver2',$q$SELECT document_request_everyone(false)->>'sent'$q$));
SELECT tt.chk('nothing was sent','same',tt.see($q$SELECT CASE WHEN count(*)={before} THEN 'same' ELSE 'sent' END FROM document_requests$q$));
SELECT tt.chk('ask everyone','true',tt.act('driver2',$q$SELECT document_request_everyone(true)->>'sent'$q$));
SELECT tt.chk('only guards were asked','0',tt.see($q$SELECT count(*) FROM document_requests q JOIN candidates c ON c.id=q.candidate_id WHERE c.non_billable$q$));
SELECT tt.chk('second press asks nobody again','0',tt.act('driver2',$q$SELECT document_request_everyone(true)->>'people'$q$));
SELECT tt.chk('list has what is asked','%aadhaar_front%',tt.act('driver2',$q$SELECT document_followup_list(NULL,NULL,false,ARRAY['temp a'],0,5,'active',NULL,NULL)$q$));
UPDATE candidates SET photo_url='p',aadhaar_image_url='p',aadhaar_back_image_url='p',aadhaar_number='999988887777',bank_account_number='1',bank_ifsc='X' WHERE id=tt.fill('{a}')::uuid;
DELETE FROM rpc_cache WHERE key LIKE 'document_followup_%';
SELECT tt.chk('finished person is in Complete','%Temp A%',tt.act('driver2',$q$SELECT document_followup_list(NULL,NULL,false,ARRAY['temp a'],0,5,'complete',NULL,NULL)$q$));
SELECT tt.chk('and not in the pending list','%"total": 0%',tt.act('driver2',$q$SELECT document_followup_list(NULL,NULL,false,ARRAY['temp a'],0,5,'active',NULL,NULL)$q$));
"""

t.run("temporary guards", CHECKS, trips=False)
