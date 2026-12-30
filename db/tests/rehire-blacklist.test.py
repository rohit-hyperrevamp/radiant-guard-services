"""Rehire goes step by step, a blacklisted person is stopped everywhere. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/rehire-blacklist.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
-- manager = operations manager, viewer = VP operations, driver2 = field recruiter, driver = staff recruiter, nobody = HR outside Recruitment.
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET role_key='operations_manager' WHERE id=tt.fill('{manager}')::uuid;
UPDATE candidates SET role_key='vp_operations' WHERE id=tt.fill('{viewer}')::uuid;
DELETE FROM access_overrides WHERE module_key='recruitment' AND sub_module_key IN ('staff_hiring','field_hiring');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve)
 SELECT 'employee',p.id,o.module_key,o.sub_module_key,o.can_view,o.can_edit,o.can_delete,o.can_approve
 FROM access_overrides o, (VALUES (tt.fill('{driver}')::uuid),(tt.fill('{driver2}')::uuid)) p(id)
 WHERE o.scope_type='department' AND o.scope_id=(SELECT id FROM departments WHERE name='Recruitment') AND o.module_key IN ('recruitment','employees') ON CONFLICT DO NOTHING;
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{driver}')::uuid,'recruitment','staff_hiring',true,true),('employee',tt.fill('{driver2}')::uuid,'recruitment','field_hiring',true,true) ON CONFLICT DO NOTHING;
UPDATE workflow_steps s SET approver_department_id=(SELECT id FROM departments WHERE name='Recruitment') FROM workflow_definitions d WHERE d.id=s.workflow_id AND d.key='rehire' AND s.step_order=4;
DO $$ DECLARE i uuid; BEGIN
  INSERT INTO candidates(full_name,mobile,employee_code,aadhaar_number,status,is_enabled,no_hire,role_key,non_billable) VALUES('Left Guard','7311100021','990021','100020003021','inactive',false,false,'guard',false) RETURNING id INTO i; PERFORM tt.put('left',i::text);
  INSERT INTO candidates(full_name,mobile,employee_code,aadhaar_number,status,is_enabled,no_hire,role_key,non_billable) VALUES('Banned Guard','7311100022','990022','100020003022','inactive',false,true,'guard',false) RETURNING id INTO i; PERFORM tt.put('ban',i::text);
END $$;
SET LOCAL session_replication_role = origin;

-- The field officer types the Aadhaar: the old record comes up.
SELECT tt.chk('Aadhaar finds the person who left','Left Guard',tt.act('fo',$q$SELECT full_name FROM find_rehire_candidate_by_aadhaar('1000 2000 3021')$q$));
SELECT tt.chk('no reason to stop','(null)',coalesce(tt.act('fo',$q$SELECT rehire_block_reason('{left}')$q$),''));
SELECT tt.chk('blacklist reason is shown','Blacklisted%',tt.act('fo',$q$SELECT rehire_block_reason('{ban}')$q$));

-- Blacklist stops every door.
SELECT tt.chk('blacklisted: no rehire request','ERR: %blacklisted%',tt.act('fo',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by) VALUES('rehire','{ban}',auth.uid()) RETURNING id$q$));
SELECT tt.chk('blacklisted: not added again with the same Aadhaar','ERR: %blacklisted%',tt.act('fo',$q$INSERT INTO candidates(full_name,mobile,aadhaar_number,status,non_billable,created_by,role_key) VALUES('Other Name','7311100029','1000 2000 3022','pending',false,auth.uid(),'guard') RETURNING id$q$));
SELECT tt.chk('blacklisted: not added again with the same mobile','ERR: %blacklisted%',tt.act('fo',$q$INSERT INTO candidates(full_name,mobile,status,non_billable,created_by,role_key) VALUES('Other Name','7311100022','pending',false,auth.uid(),'guard') RETURNING id$q$));
SELECT tt.chk('blacklisted: even the admin cannot switch on','ERR: %blacklisted%',tt.act('admin',$q$UPDATE candidates SET status='active',is_enabled=true WHERE id='{ban}'$q$));
SELECT tt.chk('blacklisted: cannot log in','false',tt.see($q$SELECT can_phone_login('7311100022')$q$));

-- Rehire, one step after the other.
SELECT tt.chk('field officer asks for the rehire','%-%-%',tt.put('rh',tt.act('fo',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,status,current_step_order) VALUES('rehire','{left}',auth.uid(),'approved',4) RETURNING id$q$)));
SELECT tt.chk('it starts at the operations manager, whatever was sent','pending|2',tt.see($q$SELECT status||'|'||current_step_order FROM rehire_requests WHERE id='{rh}'$q$));
SELECT tt.chk('name, mobile and Aadhaar come from the record','Left Guard|7311100021|100020003021',tt.see($q$SELECT full_name||'|'||mobile||'|'||aadhaar_number FROM rehire_requests WHERE id='{rh}'$q$));
SELECT tt.chk('no second request for the same person','ERR: %already waiting%',tt.act('admin',$q$INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by) VALUES('rehire','{left}',auth.uid()) RETURNING id$q$));
SELECT tt.chk('operations manager is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{manager_uid}' AND entity_id='{rh}'$q$));
SELECT tt.chk('field officer cannot approve the own request','false',tt.act('fo',$q$SELECT current_user_can_action_rehire('{rh}')$q$));
SELECT tt.chk('recruiter cannot jump the queue','false',tt.act('driver2',$q$SELECT current_user_can_action_rehire('{rh}')$q$));
SELECT tt.chk('operations manager cannot skip a step','ERR: %next step only%',tt.act('manager',$q$UPDATE rehire_requests SET current_step_order=4 WHERE id='{rh}'$q$));
SELECT tt.chk('operations manager cannot finish it','ERR: %last step%',tt.act('manager',$q$UPDATE rehire_requests SET status='completed' WHERE id='{rh}'$q$));
SELECT tt.chk('operations manager approves','1 rows',tt.act('manager',$q$UPDATE rehire_requests SET current_step_order=3 WHERE id='{rh}'$q$));
SELECT tt.chk('VP is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{viewer_uid}' AND entity_id='{rh}'$q$));
SELECT tt.chk('operations manager is done','false',tt.act('manager',$q$SELECT current_user_can_action_rehire('{rh}')$q$));
SELECT tt.chk('VP approves','1 rows',tt.act('viewer',$q$UPDATE rehire_requests SET current_step_order=4 WHERE id='{rh}'$q$));
SELECT tt.chk('a guard goes to the field recruiter','true',tt.act('driver2',$q$SELECT current_user_can_action_rehire('{rh}')$q$));
SELECT tt.chk('not to the staff recruiter','false',tt.act('driver',$q$SELECT current_user_can_action_rehire('{rh}')$q$));
SELECT tt.chk('field recruiter is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver2_uid}' AND entity_id='{rh}'$q$));
SELECT tt.chk('staff recruiter is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND entity_id='{rh}'$q$));
SELECT tt.chk('field recruiter finishes it','1 rows',tt.act('driver2',$q$UPDATE rehire_requests SET status='completed',completed_at=now() WHERE id='{rh}'$q$));
SELECT tt.chk('finished means finished','0 rows',tt.act('manager',$q$UPDATE rehire_requests SET status='pending',current_step_order=2 WHERE id='{rh}'$q$));

-- Blacklisted while the request waits: enabling is refused at the end.
SELECT tt.chk('the person can be switched on again','1 rows',tt.act('admin',$q$UPDATE candidates SET status='active',is_enabled=true WHERE id='{left}'$q$));
SELECT tt.chk('admin blacklists on exit','1 rows',tt.act('admin',$q$UPDATE candidates SET status='inactive',is_enabled=false,no_hire=true WHERE id='{left}'$q$));
SELECT tt.chk('and nobody brings the person back','ERR: %blacklisted%',tt.act('driver2',$q$UPDATE candidates SET status='active',is_enabled=true WHERE id='{left}'$q$));
"""
t.run("rehire-blacklist", CHECKS, trips=False)
