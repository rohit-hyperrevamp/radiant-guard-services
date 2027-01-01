"""2-Jan review: offers, rehire, exits, uniform collection, payments (migration 20270102040000)."""
from pathlib import Path
import transport_test_common as t

REHIRE = Path(__file__).with_name("rehire-blacklist.test.py").read_text().split('CHECKS = r"""')[1].split("-- The field officer types")[0] + r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='operations_manager' WHERE id=tt.fill('{manager2}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.put('u',(SELECT id::text FROM units WHERE status='active' LIMIT 1));
SELECT tt.put('dept',(SELECT id::text FROM departments WHERE name='Recruitment'));
-- A second manager presses Reject on a stale card
SELECT tt.put('rh',tt.act('fo',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,unit_id,role_key) VALUES('rehire','{left}',auth.uid(),'{u}','guard') RETURNING id$q$));
SELECT tt.chk('M1 approves','1 rows',tt.act('manager',$q$UPDATE rehire_requests SET current_step_order=3,status='pending' WHERE id='{rh}'$q$));
SELECT tt.chk('M2 rejects: 0 rows, no error','0 rows',tt.act('manager2',$q$UPDATE rehire_requests SET status='rejected',rejection_reason='no' WHERE id='{rh}'$q$));
SELECT tt.chk('M2 event is stored all the same','1 rows',tt.act('manager2',$q$INSERT INTO rehire_request_events(request_id,step_order,step_name,actor_id,actor_name,actor_role_key,action,notes) VALUES('{rh}',2,'x',auth.uid(),'M2','operations_manager','rejected','no')$q$));
SELECT tt.chk('request still alive','pending|3',tt.see($q$SELECT status||'|'||current_step_order FROM rehire_requests WHERE id='{rh}'$q$));
-- old record was office staff
UPDATE rehire_requests SET status='cancelled' WHERE id=tt.fill('{rh}')::uuid;
SET LOCAL session_replication_role = replica;
INSERT INTO candidates(id,full_name,mobile,employee_code,aadhaar_number,status,is_enabled,role_key,non_billable,department_id) VALUES('00000000-0000-0000-0000-0000000000aa','Ex Recruiter','7311100031','990031','100020003031','inactive',false,'hr',true,tt.fill('{dept}')::uuid);
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.go(_p text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE x text; BEGIN
 x:=tt.act('fo',format('INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,unit_id,role_key) VALUES(''rehire'',%L,auth.uid(),''{u}'',''guard'') RETURNING id',_p)); PERFORM tt.put('r',x);
 x:=x||tt.act('manager',$q$UPDATE rehire_requests SET current_step_order=3 WHERE id='{r}'$q$)||tt.act('viewer',$q$UPDATE rehire_requests SET current_step_order=4 WHERE id='{r}'$q$);
 RETURN x; END $$;
SELECT tt.chk('office -> guard, all steps','%1 rows1 rows',tt.go('00000000-0000-0000-0000-0000000000aa'));
SELECT tt.chk('someone may act last','%t%',tt.act('driver2',$q$SELECT current_user_can_action_rehire('{r}')$q$)||tt.act('driver',$q$SELECT current_user_can_action_rehire('{r}')$q$));
SELECT tt.chk('rehired','%employee_code%',tt.put('en',tt.act('admin',$q$SELECT rehire_enable('{r}')$q$)));
SELECT tt.chk('new record follows the new job','guard|false|none',tt.see($q$SELECT role_key||'|'||non_billable||'|'||coalesce((SELECT name FROM departments WHERE id=department_id),'none') FROM candidates WHERE mobile='7311100031' AND status='active'$q$));
DO $$ DECLARE a uuid:=gen_random_uuid(); BEGIN INSERT INTO auth.users(id,email) VALUES(a,'phone-7311100031@radiantguard.local'); PERFORM tt.put('g_uid',a::text); END $$;
SELECT tt.chk('guard has no office access','guard|false|false|false|2 of 77',tt.act('g',$q$SELECT current_user_role_key()||'|'||current_user_can_recruit()||'|'||current_user_is_backoffice()||'|'||current_user_module_access('employees','view')||'|'||(SELECT count(*) FROM candidates)||' of '||77$q$));
-- mobile now used by somebody else
SET LOCAL session_replication_role = replica;
INSERT INTO candidates(full_name,mobile,employee_code,status,is_enabled,role_key) VALUES('New Owner','7311100021','990099','active',true,'guard');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('number now used by someone else: refused when sent','ERR: %now used by New Owner%',tt.act('fo',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,unit_id,role_key) VALUES('rehire','{left}',auth.uid(),'{u}','guard')$q$));
-- no aadhaar: rehire twice
SET LOCAL session_replication_role = replica;
INSERT INTO candidates(id,full_name,mobile,employee_code,aadhaar_number,status,is_enabled,role_key,non_billable) VALUES('00000000-0000-0000-0000-0000000000ab','No Aadhaar','7311100041','990041','','inactive',false,'guard',false);
SET LOCAL session_replication_role = origin;
SELECT tt.go('00000000-0000-0000-0000-0000000000ab');
SELECT tt.chk('no joining date: the last step still works','%employee_code%',tt.act('driver2',$q$SELECT rehire_enable('{r}')$q$));
SELECT tt.chk('same old record again: refused in plain words','ERR: %now used by%',tt.act('fo',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,unit_id,role_key) VALUES('rehire','00000000-0000-0000-0000-0000000000ab',auth.uid(),'{u}','guard')$q$));
SELECT tt.chk('one working record','1',tt.see($q$SELECT count(*)::text FROM candidates WHERE mobile='7311100041' AND status='active'$q$));
"""
EXIT = r"""
SET LOCAL session_replication_role = replica;
-- driver2 = recruiter; manager = boss of guard G; fo collects
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id=tt.fill('{driver2}')::uuid;
SELECT tt.put('u',(SELECT id::text FROM units WHERE status='active' LIMIT 1));
INSERT INTO candidates(id,full_name,mobile,employee_code,status,is_enabled,role_key,non_billable,reports_to,unit_id) VALUES('00000000-0000-0000-0000-0000000000b1','Guard G','7311100051','990051','active',true,'guard',true,tt.fill('{manager}')::uuid,tt.fill('{u}')::uuid);
SELECT tt.put('g','00000000-0000-0000-0000-0000000000b1');
UPDATE candidates SET designation_id=(SELECT designation_id FROM candidates WHERE id=tt.fill('{driver}')::uuid) WHERE id=tt.fill('{g}')::uuid;
INSERT INTO transport_team_members(manager_id,driver_id) VALUES(tt.fill('{manager}')::uuid,tt.fill('{g}')::uuid);
INSERT INTO candidate_reporting_managers(candidate_id,manager_id,is_primary,source) VALUES(tt.fill('{g}')::uuid,tt.fill('{manager}')::uuid,true,'x') ON CONFLICT DO NOTHING;
SET LOCAL session_replication_role = origin;
SELECT tt.put('rs',(SELECT id::text FROM offboarding_reasons WHERE enabled LIMIT 1));
SELECT tt.chk('boss asks','%-%-%',tt.put('x',tt.act('manager',$q$SELECT team_exit_request('{g}','{today}','{rs}','')$q$)));
SELECT tt.chk('HR starts exit (uniform pending)','1 rows',tt.act('admin',$q$UPDATE candidates SET offboarding_details=jsonb_build_object('collection_status','pending','pending_collection_fo_id','{fo}') WHERE id='{g}'$q$));
SELECT tt.chk('started','started',tt.see($q$SELECT status FROM team_exit_requests WHERE id='{x}'$q$));
SELECT tt.chk('HR cancels exit','(null)',coalesce(nullif(tt.act('admin',$q$SELECT exit_cancel('{g}','staying')$q$),''),'(null)'));
SELECT tt.chk('request closes when HR cancels','declined',tt.see($q$SELECT status FROM team_exit_requests WHERE id='{x}'$q$));
SELECT tt.chk('the manager is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE title='Exit cancelled: Guard G'$q$));
SELECT tt.chk('a new request can be sent','%-%-%',tt.put('x2',tt.act('manager',$q$SELECT team_exit_request('{g}','{today}'::date+30,'{rs}','really')$q$)));
SELECT tt.chk('it is a new one with its own date','true|true',tt.see($q$SELECT ('{x2}'<>'{x}')||'|'||(last_day='{today}'::date+30) FROM team_exit_requests WHERE id='{x2}'$q$));
-- field officer's page still open: exactly the update the page sends
SET LOCAL session_replication_role = replica;
UPDATE candidates SET reports_to=tt.fill('{fo}')::uuid, non_billable=false WHERE id=tt.fill('{g}')::uuid; UPDATE candidates SET unit_id=tt.fill('{u}')::uuid WHERE id=tt.fill('{fo}')::uuid;
INSERT INTO candidate_units(candidate_id,unit_id,is_primary) VALUES(tt.fill('{fo}')::uuid,tt.fill('{u}')::uuid,true);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('field officer page left open: nothing to finish','0 rows',tt.act('fo',$q$UPDATE candidates SET is_enabled=false,status='inactive' WHERE id='{g}' AND offboarding_details->>'collection_status'='pending'$q$));
-- same uniform collected twice by two people
SELECT tt.put('it',(SELECT id::text FROM inv_items LIMIT 1));
SELECT inv_post('OPENING','guard',tt.fill('{g}')::uuid,tt.fill('{it}')::uuid,'',2,'t',NULL,'');
SELECT tt.chk('A collects','%-%',tt.act('admin',$q$SELECT inv_collect_from_person(jsonb_build_object('request_key','k1','person_id','{g}','holder_type','field_officer','holder_id','{fo}','lines','[{"item_id":"{it}","qty":2}]'::jsonb))$q$));
SELECT tt.chk('B collects the same again','ERR: %already collected%',tt.act('admin',$q$SELECT inv_collect_from_person(jsonb_build_object('request_key','k2','person_id','{g}','holder_type','field_officer','holder_id','{fo}','lines','[{"item_id":"{it}","qty":2}]'::jsonb))$q$));
SELECT tt.chk('officer holds only 2','2%',tt.see($q$SELECT qty FROM inv_stock_balances WHERE location_id='{fo}' AND item_id='{it}'$q$));
SELECT tt.put('it2',(SELECT id::text FROM inv_items OFFSET 1 LIMIT 1));
SELECT tt.chk('uniform never recorded can still be collected','%-%',tt.act('admin',$q$SELECT inv_collect_from_person(jsonb_build_object('request_key','k3','person_id','{g}','holder_type','field_officer','holder_id','{fo}','lines','[{"item_id":"{it2}","qty":1}]'::jsonb))$q$));
"""
HIRE = r"""
SET LOCAL session_replication_role = replica;
SELECT tt.put('des',(SELECT id::text FROM designations WHERE enabled LIMIT 1));
SELECT tt.put('dept',(SELECT id::text FROM departments WHERE name<>'Recruitment' LIMIT 1));
UPDATE departments SET head_candidate_id=tt.fill('{manager}')::uuid, enabled=true WHERE id=tt.fill('{dept}')::uuid;
UPDATE candidates SET department_id=tt.fill('{dept}')::uuid WHERE id=tt.fill('{manager}')::uuid;
INSERT INTO workflow_steps SELECT (jsonb_populate_record(s,'{}'::jsonb)).* FROM workflow_steps s WHERE false;
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{viewer}')::uuid;
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id=tt.fill('{driver}')::uuid;
SET LOCAL session_replication_role = origin;
INSERT INTO candidates(full_name,mobile,status,role_key,non_billable,is_enabled) VALUES('Never Joined','7311100061','draft','guard',false,true);
UPDATE candidates SET status='rejected' WHERE mobile='7311100061';
SELECT tt.chk('joiner who never joined','rejected|[%',tt.see($q$SELECT status||'|'||CASE WHEN employee_code IS NULL THEN 'NULL' ELSE '['||employee_code||']' END FROM candidates WHERE mobile='7311100061'$q$));
SELECT tt.chk('a manager can ask for them as new','%-%-%',tt.act('manager',$q$SELECT rec_request_hire('new','{des}',1,'need','',NULL,NULL,NULL,'{"full_name":"Never Joined","mobile":"7311100061"}')$q$));
SELECT tt.chk('not as a rehire','ERR: %never joined%',tt.act('manager',$q$SELECT rec_request_hire('rehire','{des}',1,'need','',NULL,NULL,(SELECT id FROM candidates WHERE mobile='7311100061'))$q$));
-- offer changed after it was sent
INSERT INTO rec_openings(title,designation_id,positions,billing_class,workforce_class,status) VALUES('T',tt.fill('{des}')::uuid,1,'non_billable','white_collar','open');
SELECT tt.put('op',(SELECT id::text FROM rec_openings WHERE title='T' LIMIT 1));
INSERT INTO rec_candidates(full_name,mobile,email,opening_id,stage,total_rounds,rounds_cleared,employee_details) VALUES('App One','7311100071','a@b.co',tt.fill('{op}')::uuid,'new',1,1,
 '{"date_of_birth":"1995-01-01","gender":"male","aadhaar_number":"100020003071","pan_number":"ABCDE1234F","permanent_address1":"x","permanent_city":"x","permanent_state":"x","permanent_pincode":"411001","bank_account_number":"1","bank_ifsc":"ABCD0123456","emergency_contact_name":"x","emergency_contact_mobile":"9999999999"}');
UPDATE rec_candidates SET stage='hr_approved' WHERE mobile='7311100071';
SELECT tt.put('rc',(SELECT id::text FROM rec_candidates WHERE mobile='7311100071'));
CREATE FUNCTION tt.off(_c int, _r text DEFAULT '') RETURNS text LANGUAGE sql AS $f$ SELECT tt.act('driver',format($q$SELECT rec_send_to_hr_head('{rc}',jsonb_build_object('monthly_ctc',%s,'joining_date','{today}','designation_id','{des}','department_id','{dept}','role_key',%L))$q$,_c,_r)) $f$;
SELECT tt.chk('offer 30000','%-%',tt.off(30000));
SELECT tt.chk('changed while waiting: refused','ERR: %already waiting for approval%',tt.off(90000,'admin'));
SELECT tt.chk('sending the same again is harmless','%-%',tt.off(30000)); SELECT tt.chk('what the approver sees = what is applied','30000|30000',tt.see($q$SELECT (SELECT payload->'offer'->>'monthly_ctc' FROM approval_requests WHERE workflow_key='recruitment_onboarding' AND payload->>'rec_candidate_id'='{rc}')||'|'||(SELECT offer->>'monthly_ctc' FROM rec_onboarding_requests WHERE candidate_id='{rc}')$q$));
SELECT tt.chk('approves','%',tt.act('admin',$q$SELECT approval_decide((SELECT id FROM approval_requests WHERE payload->>'rec_candidate_id'='{rc}' AND status='pending'),'approve','')$q$));
SELECT tt.chk('stored as approved, not admin','false|30000',tt.see($q$SELECT (role_key='admin')||'|'||(onboarding_details->'recruitment'->'offer'->>'monthly_ctc') FROM candidates WHERE mobile='7311100071'$q$));

SET LOCAL session_replication_role = replica;
INSERT INTO final_invoices(id,invoice_no,total_value,state_code,fiscal_year,month_code,sequence,invoice_date,period_start,period_end) VALUES('00000000-0000-4000-8000-00000000f001','TEST/1',100000,'MH','26-27','DEC',999,'2026-12-31','2026-12-01','2026-12-31');
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.pay(_n int, _note text DEFAULT '') RETURNS text LANGUAGE sql AS $f$ SELECT tt.act('admin',format($q$SELECT invoice_payment_record('00000000-0000-4000-8000-00000000f001',NULL,'2027-01-01',%s,0,'','payments/a',false,%L)$q$,_n,_note)) $f$;
SELECT tt.chk('first payment','%-%',tt.pay(60000));
SELECT tt.chk('above the invoice from a second screen: refused','ERR: %more than what is still due%40000%',tt.pay(60000));
SELECT tt.chk('above the invoice with the reason: saved','%-%',tt.pay(40500,'Client paid interest too'));
"""
for name, checks in (("rehire", REHIRE), ("exit", EXIT), ("hire", HIRE)):
    t.run(name, checks, trips=False)
