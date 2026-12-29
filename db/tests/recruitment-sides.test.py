"""Recruitment in two sides: staff hiring (non-billable) and field hiring (billable). LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/recruitment-sides.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
-- driver = staff recruiter, driver2 = field recruiter (both in Recruitment), nobody = HR person outside Recruitment.
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET department_id=(SELECT id FROM departments WHERE name='HR') WHERE id=tt.fill('{nobody}')::uuid;
DELETE FROM access_overrides WHERE module_key='recruitment' AND sub_module_key IN ('staff_hiring','field_hiring');
-- A person's own rows replace the whole module, so copy the department's rows and add the switch (as Access Control does).
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve)
 SELECT 'employee',p.id,o.module_key,o.sub_module_key,o.can_view,o.can_edit,o.can_delete,o.can_approve
 FROM access_overrides o, (VALUES (tt.fill('{driver}')::uuid),(tt.fill('{driver2}')::uuid)) p(id)
 WHERE o.scope_type='department' AND o.scope_id=(SELECT id FROM departments WHERE name='Recruitment') AND o.module_key IN ('recruitment','employees');
UPDATE access_overrides SET can_view=false,can_edit=false,can_approve=false WHERE scope_type='employee' AND scope_id=tt.fill('{driver2}')::uuid AND module_key='employees' AND sub_module_key='non_billable';
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{driver}')::uuid,'recruitment','staff_hiring',true,true),('employee',tt.fill('{driver2}')::uuid,'recruitment','field_hiring',true,true);
UPDATE access_overrides SET can_approve=true WHERE scope_type='employee' AND module_key='employees' AND sub_module_key='approvals' AND scope_id IN (tt.fill('{driver}')::uuid,tt.fill('{driver2}')::uuid);
DO $$ DECLARE i uuid; s text; BEGIN
 FOREACH s IN ARRAY ARRAY['billable','non_billable'] LOOP
  INSERT INTO rec_openings(title,positions,status,workforce_class,billing_class) VALUES ('T '||s,1,'open','white_collar',s) RETURNING id INTO i; PERFORM tt.put('op_'||s,i::text);
  INSERT INTO rec_candidates(full_name,mobile,opening_id,stage) VALUES ('App '||s,'70000000'||CASE s WHEN 'billable' THEN '01' ELSE '02' END,i,'new') RETURNING id INTO i; PERFORM tt.put('ap_'||s,i::text);
 END LOOP; END $$;
SET LOCAL session_replication_role = origin;

SELECT tt.chk('staff recruiter sees staff jobs only','T non_billable',tt.act('driver',$q$SELECT string_agg(title,',') FROM rec_openings WHERE title LIKE 'T %'$q$));
SELECT tt.chk('field recruiter sees field jobs only','T billable',tt.act('driver2',$q$SELECT string_agg(title,',') FROM rec_openings WHERE title LIKE 'T %'$q$));
SELECT tt.chk('HR without switches sees both','2',tt.act('nobody',$q$SELECT count(*) FROM rec_openings WHERE title LIKE 'T %'$q$));
SELECT tt.chk('admin sees both','2',tt.act('admin',$q$SELECT count(*) FROM rec_openings WHERE title LIKE 'T %'$q$));
SELECT tt.chk('staff recruiter sees staff applicants only','App non_billable',tt.act('driver',$q$SELECT string_agg(full_name,',') FROM rec_candidates WHERE full_name LIKE 'App %'$q$));
SELECT tt.chk('field recruiter sees field applicants only','App billable',tt.act('driver2',$q$SELECT string_agg(full_name,',') FROM rec_candidates WHERE full_name LIKE 'App %'$q$));
SELECT tt.chk('field recruiter opens a guard job','1 rows',tt.act('driver2',$q$INSERT INTO rec_openings(title,positions,status,workforce_class,billing_class) VALUES('G',1,'open','blue_collar','billable')$q$));
SELECT tt.chk('field recruiter cannot open a staff job','ERR: %',tt.act('driver2',$q$INSERT INTO rec_openings(title,positions,status,workforce_class,billing_class) VALUES('G',1,'open','white_collar','non_billable')$q$));
SELECT tt.chk('staff recruiter opens a staff job','1 rows',tt.act('driver',$q$INSERT INTO rec_openings(title,positions,status,workforce_class,billing_class) VALUES('S',1,'open','white_collar','non_billable')$q$));
SELECT tt.chk('staff recruiter cannot open a guard job','ERR: %',tt.act('driver',$q$INSERT INTO rec_openings(title,positions,status,workforce_class,billing_class) VALUES('S',1,'open','blue_collar','billable')$q$));

-- A department asks for people: only the staff recruiter.
SELECT tt.chk('department asks','%-%-%',tt.put('hr1',tt.act('admin',$q$SELECT rec_request_hire('new',(SELECT id FROM designations ORDER BY name LIMIT 1),1,'Need one')$q$)));
SELECT tt.chk('staff recruiter is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND title LIKE 'Hiring request%'$q$));
SELECT tt.chk('field recruiter is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver2_uid}' AND title LIKE 'Hiring request%'$q$));
SELECT tt.chk('HR without a side is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{nobody_uid}' AND title LIKE 'Hiring request%'$q$));
SELECT tt.chk('it waits on the staff recruiter','1',tt.act('driver',$q$SELECT rec_hire_requests_to_review()$q$));
SELECT tt.chk('HR without a side has nothing waiting','0',tt.act('nobody',$q$SELECT rec_hire_requests_to_review()$q$));
SELECT tt.chk('field recruiter does not see it','0',tt.act('driver2',$q$SELECT count(*) FROM rec_hire_requests WHERE id='{hr1}'$q$));
SELECT tt.chk('field recruiter count is 0','0',tt.act('driver2',$q$SELECT rec_hire_requests_to_review()$q$));
SELECT tt.chk('field recruiter cannot decide it','ERR: %staff hiring%',tt.act('driver2',$q$SELECT rec_hire_request_decide('{hr1}',true)$q$));
SELECT tt.chk('staff recruiter cannot turn it into a guard job','ERR: %one side%',tt.act('driver',$q$SELECT rec_hire_request_decide('{hr1}',true,'','billable')$q$));
SELECT tt.chk('staff recruiter accepts it','%-%-%',tt.act('driver',$q$SELECT rec_hire_request_decide('{hr1}',true)$q$));

-- A field officer adds a guard: only the field recruiter.
SELECT tt.chk('field officer adds a guard','%-%-%',tt.put('g',tt.act('fo',$q$INSERT INTO candidates(full_name,mobile,status,non_billable,created_by,role_key) VALUES('New Guard','7000000011','pending',false,auth.uid(),'guard') RETURNING id$q$)));
SELECT tt.put('gr',tt.see($q$SELECT id FROM approval_requests WHERE entity_id='{g}' AND status='pending'$q$));
SELECT tt.chk('field recruiter is told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver2_uid}' AND entity_id='{gr}'$q$));
SELECT tt.chk('staff recruiter is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND entity_id='{gr}'$q$));
SELECT tt.chk('HR outside Recruitment is not told','0',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{nobody_uid}' AND entity_id='{gr}'$q$));
SELECT tt.chk('waits on the field recruiter','true',tt.act('driver2',$q$SELECT mine_to_act FROM pending_overview() WHERE id='{gr}'$q$));
SELECT tt.chk('not in the staff recruiter list','0',tt.act('driver',$q$SELECT count(*) FROM pending_overview() WHERE id='{gr}'$q$));
SELECT tt.chk('joiner list: field recruiter acts','true',tt.act('driver2',$q$SELECT can_act FROM joiner_approval_states() WHERE request_id='{gr}'$q$));
SELECT tt.chk('joiner list: staff recruiter has none','0',tt.act('driver',$q$SELECT count(*) FROM joiner_approval_states() WHERE request_id='{gr}'$q$));
SELECT tt.chk('staff recruiter cannot approve','ERR: %not an approver%',tt.act('driver',$q$SELECT approval_decide('{gr}','approve','')$q$));
SELECT tt.chk('HR outside Recruitment cannot approve','ERR: %not an approver%',tt.act('nobody',$q$SELECT approval_decide('{gr}','approve','')$q$));
SELECT tt.chk('field recruiter approves, leadership is next','next_step',tt.act('driver2',$q$SELECT approval_decide('{gr}','approve','')$q$));
SELECT tt.chk('field officer adds another','%-%-%',tt.put('g2',tt.act('fo',$q$INSERT INTO candidates(full_name,mobile,status,non_billable,created_by,role_key) VALUES('New Guard 2','7000000012','pending',false,auth.uid(),'guard') RETURNING id$q$)));
SELECT tt.chk('staff recruiter cannot reject it on the record','ERR: %waiting at%',tt.act('driver',$q$UPDATE candidates SET status='rejected' WHERE id='{g2}'$q$));
SELECT tt.chk('field recruiter rejects it','1 rows',tt.act('driver2',$q$UPDATE candidates SET status='rejected', rejection_reason='No papers' WHERE id='{g2}'$q$));

-- Office staff joiner: only the staff recruiter.
SELECT tt.chk('admin adds office staff','%-%-%',tt.put('o',tt.act('admin',$q$INSERT INTO candidates(full_name,mobile,status,non_billable,created_by) VALUES('New Clerk','7000000013','pending',true,auth.uid()) RETURNING id$q$)));
SELECT tt.put('or',tt.see($q$SELECT id FROM approval_requests WHERE entity_id='{o}' AND status='pending'$q$));
SELECT tt.chk('field recruiter cannot approve staff','ERR: %not an approver%',tt.act('driver2',$q$SELECT approval_decide('{or}','approve','')$q$));
SELECT tt.chk('staff recruiter approves staff','next_step',tt.act('driver',$q$SELECT approval_decide('{or}','approve','')$q$));
SELECT tt.chk('staff recruiter cannot add a guard','ERR: %office staff only%',tt.act('driver',$q$INSERT INTO candidates(full_name,mobile,status,non_billable) VALUES('X','7000000014','pending',false) RETURNING id$q$));
SELECT tt.chk('field recruiter cannot add office staff','ERR: %',tt.act('driver2',$q$INSERT INTO candidates(full_name,mobile,status,non_billable) VALUES('X','7000000015','pending',true) RETURNING id$q$));
SELECT tt.chk('chain list works','%',tt.act('driver2',$q$SELECT count(*) FROM approval_chain_states('employee_onboarding')$q$));
SELECT tt.chk('field recruiter reminds? not own list error free','%',tt.act('admin',$q$SELECT pending_nudge('approval','{or}')$q$));
"""
t.run("recruitment-sides", CHECKS, trips=False)
