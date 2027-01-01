"""Control room requests: client card, urgent visit, temporary deployment with its own temporary client, two approvals, guard's page. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/control-room-requests.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM deployment_alerts;
INSERT INTO departments(id,name) SELECT gen_random_uuid(),'HR' WHERE NOT EXISTS (SELECT 1 FROM departments WHERE upper(btrim(name))='HR');
INSERT INTO designations(id,name) SELECT gen_random_uuid(),'Head' WHERE NOT EXISTS (SELECT 1 FROM designations WHERE lower(btrim(name))='head');
-- manager2 = control room, viewer = leadership, driver2 = field recruiter, nobody = HR head, manager = operations manager of the officer.
UPDATE candidates SET role_key='control_center_head' WHERE id=tt.fill('{manager2}')::uuid;
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{viewer}')::uuid;
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id=tt.fill('{driver2}')::uuid;
UPDATE candidates SET department_id=(SELECT id FROM departments WHERE upper(btrim(name))='HR' LIMIT 1), designation_id=(SELECT id FROM designations WHERE lower(btrim(name))='head' LIMIT 1) WHERE id=tt.fill('{nobody}')::uuid;
UPDATE candidates SET reports_to=tt.fill('{manager}')::uuid WHERE id=tt.fill('{fo}')::uuid;
DELETE FROM access_overrides WHERE module_key='recruitment' AND sub_module_key IN ('staff_hiring','field_hiring');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES ('employee',tt.fill('{driver2}')::uuid,'recruitment','field_hiring',true,true);
DELETE FROM workflow_steps WHERE workflow_id=(SELECT id FROM workflow_definitions WHERE key='temporary_joining') AND step_order>1;
UPDATE workflow_steps SET approver_department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE workflow_id=(SELECT id FROM workflow_definitions WHERE key='temporary_joining');
INSERT INTO workflow_steps(workflow_id,key,name,description,step_order,is_active,action_label,approver_role_key,approver_role_keys,approver_department_id,approver_designation_ids)
 SELECT w.id,'hr_head','HR head approval','',2,true,'Approve','hr',ARRAY['hr'],c.department_id,ARRAY[c.designation_id] FROM workflow_definitions w, candidates c WHERE w.key='temporary_joining' AND c.id=tt.fill('{nobody}')::uuid;
INSERT INTO device_push_tokens(user_id,token,platform) VALUES (tt.fill('{fo_uid}')::uuid,'dep-fo','android');
DO $$ DECLARE x record; BEGIN
 SELECT cc.id k, cc.unit_id u, cr.id r, cr.designation_id d, coalesce(cr.shift_hours,8) h INTO x FROM client_contracts cc JOIN contract_resources cr ON cr.contract_id=cc.id JOIN units un ON un.id=cc.unit_id LEFT JOIN customers o ON o.id=un.customer_id
  WHERE cc.status='active' AND coalesce(cc.record_type,'client')='client' AND un.status='active' AND NOT coalesce(un.is_temporary,false) AND NOT coalesce(o.is_own_company,false) AND cr.designation_id IS NOT NULL
    AND jsonb_array_length(coalesce(cr.components,'[]'))>0 AND NOT EXISTS (SELECT 1 FROM field_officer_scope f WHERE f.unit_id=un.id AND f.candidate_id=tt.fill('{fo}')::uuid) ORDER BY cc.id LIMIT 1;
 PERFORM tt.put('k',x.k::text), tt.put('u',x.u::text), tt.put('d',x.d::text), tt.put('h',x.h::text), tt.put('r',x.r::text);
 DELETE FROM contract_rate_revisions WHERE contract_id=x.k;
 INSERT INTO contract_rate_revisions(contract_id,resource_id,status,effective_from,gross,components,salary_structure) SELECT x.k,x.r,s.st,s.f,s.g,cr.components,cr.salary_structure FROM contract_resources cr,
  (VALUES ('expired','2020-01-01'::date,111),('approved','2026-01-01'::date,222),('approved',current_date+1,333),('new_rate',current_date+2,444)) s(st,f,g) WHERE cr.id=x.r;
 DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid;
 DELETE FROM field_officer_scope WHERE unit_id=x.u; INSERT INTO field_officer_scope(candidate_id,unit_id) VALUES (tt.fill('{fo}')::uuid,x.u);
 -- One guard of this client, free today.
 INSERT INTO candidates(id,full_name,employee_code,mobile,role_key,status,is_enabled,unit_id,designation_id,application_date,preferred_joining_date,gender) VALUES (gen_random_uuid(),'Own Guard','TT77','8000000977','guard','active',true,x.u,x.d,'2025-01-01','2025-01-01','male');
 PERFORM tt.put('g',(SELECT id::text FROM candidates WHERE employee_code='TT77'));
END $$;
INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),'phone-8000000977@radiantguard.local');
SELECT tt.put('g_uid',(SELECT id::text FROM auth.users WHERE email='phone-8000000977@radiantguard.local'));
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.req(_more jsonb DEFAULT '{}', _who text DEFAULT 'manager2') RETURNS text LANGUAGE sql AS $f$
 SELECT tt.act(_who, format('SELECT deployment_request(%L::jsonb)->>''has_app''', jsonb_build_object('candidate',tt.fill('{fo}'),'unit',tt.fill('{u}'),'lines',jsonb_build_array(jsonb_build_object('designation_id',tt.fill('{d}'),'hours',tt.fill('{h}')::int,'qty',2)),
  'from',tt.fill('{today}'),'to',tt.fill('{today}')::date+1,'start','20:00','end','08:00','asked_by','call','message','Two guards for the event') || _more)) $f$;

-- Client card.
SELECT tt.chk('client card: officer, manager, guard, role','Test fo|Test manager|1|{h}',replace(tt.act('manager2',$q$SELECT (c->'officers'->0->>'name')||'|'||(c->'managers'->0->>'name')||'|'||(SELECT count(*) FROM jsonb_array_elements(c->'guards') g WHERE g->>'code'='TT77')||'|'||(SELECT z->>'hours' FROM jsonb_array_elements(c->'roles') z WHERE z->>'designation_id'='{d}' LIMIT 1) FROM (SELECT control_room_client('{u}') c) x$q$),tt.fill('{h}'),'{h}'));
SELECT tt.chk('officer cannot open the card','ERR: You cannot see%',tt.act('fo',$q$SELECT control_room_client('{u}')$q$));

-- Urgent visit.
SELECT tt.chk('urgent visit to the officer','pending',tt.act('manager2',$q$SELECT status FROM visit_request_send('{fo}','{u}','emergency','Fight at the gate','client_meeting')$q$));
SELECT tt.chk('phone rings','URGENT%',tt.see($q$SELECT title FROM presence_check_pushes WHERE user_id='{fo_uid}' ORDER BY created_at DESC LIMIT 1$q$));
SELECT tt.chk('operations manager can be asked too','pending',tt.act('manager2',$q$SELECT status FROM visit_request_send('{manager}','{u}','emergency','Client is angry','client_meeting')$q$));
SELECT tt.chk('a guard cannot be asked','ERR: Choose an active field officer%',tt.act('manager2',$q$SELECT visit_request_send('{g}','{u}','emergency','Fight','client_meeting')$q$));
SELECT tt.chk('a guard cannot send','ERR: Only a manager%',tt.act('g',$q$SELECT visit_request_send('{fo}','{u}','emergency','Fight','client_meeting')$q$));
SELECT tt.chk('listed for the control room','2',tt.act('manager2',$q$SELECT control_room_visit_requests('open')->'counts'->>'open'$q$));
UPDATE field_visit_requests SET last_ring_at=now()-interval '6 minutes', rings=CASE WHEN candidate_id=tt.fill('{fo}')::uuid THEN 1 ELSE 4 END WHERE unit_id=tt.fill('{u}')::uuid;
SELECT tt.chk('rings again','2',tt.see($q$SELECT deployment_alerts_tick()$q$));
SELECT tt.chk('fourth time: please call','1',tt.notes('manager2','field_visit:noanswer'));
SELECT tt.put('v',tt.see($q$SELECT id::text FROM field_visit_requests WHERE candidate_id='{manager}' AND unit_id='{u}'$q$));
SELECT tt.chk('operations manager accepts','%plan_id%',tt.act('manager',$q$SELECT visit_request_answer('{v}',true)$q$));

-- Temporary deployment: what is refused.
SELECT tt.chk('leadership does not send','ERR: You cannot send%',tt.req('{}','viewer'));
SELECT tt.chk('role must be on the contract','ERR: Choose a role%',tt.req('{"lines":[{"designation_id":"00000000-0000-4000-8000-000000000001","hours":8,"qty":1}]}'));
SELECT tt.chk('number needed','ERR: Enter how many%',tt.req('{"lines":[]}'));
SELECT tt.chk('times needed','ERR: Enter the duty time%',tt.req('{"end":""}'));
SELECT tt.chk('already over today','ERR: This duty time is already over%',tt.req('{"start":"00:00","end":"00:01"}'));
SELECT tt.chk('new place needs a location','ERR: The new place needs%',tt.req('{"place":{"name":"Wedding hall"}}'));
SELECT tt.chk('place outside India','ERR: The new place needs%',tt.req('{"place":{"name":"Wedding hall","lat":1,"lng":1}}'));
-- Sent for a new place, accepted: a separate temporary client.
SELECT tt.chk('sent','true',tt.req('{"place":{"name":"Wedding hall","address":"MG Road, Pune","lat":18.5204,"lng":73.8567}}'));
SELECT tt.put('a',tt.see($q$SELECT id::text FROM deployment_alerts$q$));
SELECT tt.chk('ring says roles, days and time','%Wedding hall · 2 %, 8:00 pm to 8:00 am%',tt.see($q$SELECT body FROM presence_check_pushes WHERE link='/admin/deployment?duty={a}'$q$));
SELECT tt.chk('no temporary client before the answer','0',tt.see($q$SELECT count(*) FROM units WHERE temporary_of='{u}'$q$));
SELECT tt.chk('accept','accepted|Wedding hall|18.5204',tt.act('fo',$q$SELECT (j->>'status')||'|'||(j->>'place')||'|'||(j->>'lat') FROM (SELECT deployment_answer('{a}',true) j) x$q$));
SELECT tt.put('t',tt.see($q$SELECT temp_unit_id::text FROM deployment_alerts WHERE id='{a}'$q$));
SELECT tt.chk('temporary client','TEMP%|%- Wedding hall (TEMPORARY)|true|active|18.5204',tt.see($q$SELECT code||'|'||name||'|'||is_temporary||'|'||status||'|'||latitude::float8 FROM units WHERE id='{t}'$q$));
SELECT tt.chk('same billing details as the client','true',tt.see($q$SELECT a.customer_id IS NOT DISTINCT FROM b.customer_id AND a.gst_number IS NOT DISTINCT FROM b.gst_number AND a.billing_state IS NOT DISTINCT FROM b.billing_state AND a.hr_executive_id IS NOT DISTINCT FROM b.hr_executive_id FROM units a, units b WHERE a.id='{t}' AND b.id='{u}'$q$));
SELECT tt.chk('own contract covers the days','true|1|2',tt.see($q$SELECT (c.start_date<='{today}'::date AND c.end_date>='{today}'::date+1 AND c.status='active')||'|'||count(r.id)||'|'||sum(r.quantity) FROM client_contracts c JOIN contract_resources r ON r.contract_id=c.id WHERE c.unit_id='{t}' GROUP BY c.id$q$));
SELECT tt.chk('same rate lines','true',tt.see($q$SELECT to_jsonb(a)-ARRAY['id','contract_id','quantity','sort_order','created_at','updated_at'] = to_jsonb(b)-ARRAY['id','contract_id','quantity','sort_order','created_at','updated_at'] FROM contract_resources a JOIN client_contracts c ON c.id=a.contract_id AND c.unit_id='{t}', contract_resources b WHERE b.id='{r}'$q$));
SELECT tt.chk('rate in force and the coming change, no draft and no old one','222,333',tt.see($q$SELECT string_agg(v.gross::int::text,',' ORDER BY v.effective_from) FROM contract_rate_revisions v JOIN client_contracts c ON c.id=v.contract_id WHERE c.unit_id='{t}'$q$));
SELECT tt.chk('the client''s own contract is untouched','4',tt.see($q$SELECT count(*) FROM contract_rate_revisions WHERE contract_id='{k}'$q$));
SELECT tt.chk('officer has the sheet of it','true',tt.act('fo',$q$SELECT '{t}'::uuid = ANY(current_user_unit_ids())$q$));
SELECT tt.chk('not a start of a new request','0',tt.act('manager2',$q$SELECT count(*) FROM jsonb_array_elements(deployment_sites((SELECT code FROM units WHERE id='{t}'))) z WHERE z->>'id'='{t}'$q$));

-- Own guard.
SELECT tt.chk('own guard is in the list','TT77',tt.act('fo',$q$SELECT r->>'code' FROM jsonb_array_elements(deployment_available('{a}','all','TT77')->'rows') r$q$));
SELECT tt.chk('others cannot read the list','ERR: This alert is not yours',tt.act('driver',$q$SELECT deployment_available('{a}')$q$));
SELECT tt.chk('send own guard','________-%',tt.act('fo',$q$SELECT duty_assign('{g}','{t}','{today}','night','20:00','{d}',NULL,NULL,'{today}'::date+1,{h})$q$));
SELECT tt.chk('then busy','true',tt.act('fo',$q$SELECT r->>'busy' FROM jsonb_array_elements(deployment_available('{a}','all','TT77')->'rows') r$q$));

-- New temporary guard: Recruitment, then the HR head.
SELECT tt.put('ra',tt.act('fo',$q$SELECT create_temporary_employee(_full_name=>'Temp Event',_mobile=>'9876005599',_photo_url=>'p',_unit_id=>'{t}',_designation_id=>'{d}',_shift_hours=>{h},_start_date=>'{today}'::date,_kind=>'temporary',_days=>1,_address=>'12 Sample Road, Pune',_request_key=>gen_random_uuid())$q$));
SELECT tt.chk('officer adds a temporary guard','%"waiting": true%',tt.fill('{ra}'));
SELECT tt.put('c',(regexp_match(tt.fill('{ra}'),'[0-9a-f]{8}-[0-9a-f-]{27}'))[1]);
SELECT tt.put('q',tt.see($q$SELECT id FROM approval_requests WHERE entity_id='{c}' AND status='pending'$q$));
SELECT tt.chk('HR head cannot jump the queue','ERR: %not an approver%',tt.act('nobody',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('Recruitment approves','next_step',tt.act('driver2',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('HR head is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{nobody_uid}' AND entity_id='{q}'$q$));
SELECT tt.chk('no log in yet','false',tt.see($q$SELECT can_phone_login('9876005599')$q$));
SELECT tt.chk('HR head approves','approved',tt.act('nobody',$q$SELECT approval_decide('{q}','approve','')$q$));
SELECT tt.chk('log in opens','true',tt.see($q$SELECT can_phone_login('9876005599')$q$));
INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),'phone-9876005599@radiantguard.local');
SELECT tt.put('c_uid',(SELECT id::text FROM auth.users WHERE email='phone-9876005599@radiantguard.local'));
SELECT tt.chk('guard sees place, time and officer','%(TEMPORARY)|20:00|08:00|18.5204%|Test fo',tt.act('c',$q$SELECT (j->>'site')||'|'||(j->>'start_time')||'|'||(j->>'end_time')||'|'||(j->>'lat')||'|'||(j->'officer'->>'name') FROM (SELECT my_temporary_duty() j) x$q$));
SELECT tt.chk('only 1 day, as the officer chose','0',tt.see($q$SELECT ends_on-starts_on FROM temporary_access WHERE candidate_id='{c}'$q$));
-- His log in lands on his own line: same role, same hours, one line on the sheet.
INSERT INTO self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at,check_in_lat,check_in_lng) SELECT tt.fill('{c}')::uuid,tt.fill('{t}')::uuid,tt.fill('{today}')::date,now(),latitude,longitude FROM units WHERE id=tt.fill('{t}')::uuid;
SELECT tt.chk('one line on the sheet','P|true',tt.see($q$SELECT e.code||'|'||(e.shift_hours=cu.shift_hours AND e.designation_id=cu.designation_id) FROM attendance_entries e JOIN candidate_units cu ON cu.candidate_id=e.candidate_id AND cu.unit_id=e.unit_id WHERE e.candidate_id='{c}'$q$));
CREATE OR REPLACE FUNCTION tt.relog(_h int) RETURNS text LANGUAGE plpgsql AS $f$ DECLARE c uuid:=tt.fill('{c}')::uuid; t uuid:=tt.fill('{t}')::uuid; r text; BEGIN
  DELETE FROM attendance_entries WHERE candidate_id=c; DELETE FROM self_attendance_punches WHERE candidate_id=c;
  UPDATE candidate_units SET shift_hours=CASE WHEN _h=-1 THEN tt.fill('{h}')::int ELSE _h END WHERE candidate_id=c AND unit_id=t;
  INSERT INTO self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at,check_in_lat,check_in_lng) SELECT c,t,tt.fill('{today}')::date,now(),latitude,longitude FROM units WHERE id=t;
  SELECT CASE WHEN _h=-1 THEN (shift_hours=tt.fill('{h}')::int)::text ELSE shift_hours::text END INTO r FROM attendance_entries WHERE candidate_id=c; RETURN r; END $f$;
UPDATE self_attendance_punches SET check_in_at=now()-interval '13 hours', check_out_at=now(), check_out_lat=check_in_lat, check_out_lng=check_in_lng WHERE candidate_id=tt.fill('{c}')::uuid;
SELECT tt.chk('log out stays on the same line','1|P',tt.see($q$SELECT count(*)||'|'||min(code) FROM attendance_entries WHERE candidate_id='{c}'$q$));
-- A posting without hours, or with hours the contract does not have: 0, as before.
SELECT tt.chk('other postings as before','0|0|true',(SELECT string_agg(x,'|' ORDER BY n) FROM (SELECT n, tt.relog(h) x FROM (VALUES (1,NULL::int),(2,5),(3,-1)) v(n,h)) z));
-- A recruiter who adds one: straight to the HR head. The HR head: nobody else.
SELECT tt.put('r2',tt.act('driver2',$q$SELECT create_temporary_employee(_full_name=>'Temp Two',_mobile=>'9876005598',_photo_url=>'p',_unit_id=>'{t}',_designation_id=>'{d}',_shift_hours=>{h},_start_date=>'{today}'::date,_kind=>'temporary',_days=>1,_address=>'12 Sample Road, Pune')$q$));
SELECT tt.chk('recruiter adds: waits for the HR head','2|pending',tt.see($q$SELECT r.current_step||'|'||r.status FROM approval_requests r JOIN candidates c ON c.id=r.entity_id WHERE c.mobile='9876005598'$q$));
SELECT tt.chk('HR head adds: ready at once','%"waiting": false%',tt.act('nobody',$q$SELECT create_temporary_employee(_full_name=>'Temp Three',_mobile=>'9876005597',_photo_url=>'p',_unit_id=>'{t}',_designation_id=>'{d}',_shift_hours=>{h},_start_date=>'{today}'::date,_kind=>'temporary',_days=>1,_address=>'12 Sample Road, Pune')$q$));
SELECT tt.chk('control room sees both people','2',tt.act('manager2',$q$SELECT jsonb_array_length(deployment_list('open')->'rows'->0->'people')$q$));
SELECT tt.chk('done','done',tt.act('fo',$q$SELECT deployment_done('{a}',2)->>'status'$q$));
SELECT tt.chk('sheet stays with the officer','true',tt.act('fo',$q$SELECT '{t}'::uuid = ANY(current_user_unit_ids())$q$));
SELECT tt.chk('temporary client asks for no weekly meeting','0|false',tt.act('fo',$q$SELECT meetings||'|'||due FROM my_client_meetings(current_user_candidate_id()) WHERE unit_id='{t}'$q$));
-- Own site, accepted, then cancelled with nobody there: the empty temporary client is switched off.
SELECT tt.chk('own site request','true',tt.req());
SELECT tt.put('a',tt.see($q$SELECT id::text FROM deployment_alerts WHERE status='sent'$q$));
SELECT tt.chk('accept 2','accepted',tt.act('fo',$q$SELECT deployment_answer('{a}',true)->>'status'$q$));
SELECT tt.put('t2',tt.see($q$SELECT temp_unit_id::text FROM deployment_alerts WHERE id='{a}'$q$));
SELECT tt.chk('cancel','',tt.act('manager2',$q$SELECT deployment_cancel('{a}','Client solved it')$q$));
SELECT tt.chk('switched off, not deleted','inactive|inactive',tt.see($q$SELECT u.status||'|'||c.status FROM units u JOIN client_contracts c ON c.unit_id=u.id WHERE u.id='{t2}'$q$));
SELECT tt.chk('the regular client is still active','active',tt.see($q$SELECT status::text FROM units WHERE id='{u}'$q$));
"""
if __name__ == "__main__":
    t.run("control-room-requests", CHECKS, trips=False)
