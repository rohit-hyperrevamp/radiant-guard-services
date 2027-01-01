"""2-Jan review: own salary, switching off an admin, closed-month rate approval, waiting approval steps (migration 20270102050000)."""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='hr', non_billable=true WHERE id=tt.fill('{driver2}')::uuid;
UPDATE candidates SET role_key='branch_manager' WHERE id=tt.fill('{manager2}')::uuid;
INSERT INTO role_permissions(role_key,module_key,sub_module_key,can_view,can_edit) VALUES('hr','employees','non_billable',true,true),('field_officer','employees','non_billable',false,false),('branch_manager','employees','non_billable',false,false),
  ('hr','employees','wages',true,true),('field_officer','employees','wages',true,true),('branch_manager','employees','wages',true,true) ON CONFLICT DO NOTHING;
UPDATE role_permissions SET can_edit=(role_key='hr') WHERE module_key='employees' AND sub_module_key='non_billable' AND role_key IN('hr','field_officer','branch_manager');
DELETE FROM employee_wages WHERE candidate_id IN(tt.fill('{driver2}')::uuid,tt.fill('{viewer}')::uuid,tt.fill('{fo}')::uuid);
INSERT INTO employee_wages(candidate_id,unit_id,gross) SELECT tt.fill(x)::uuid,(SELECT id FROM units WHERE status='active' LIMIT 1),25000 FROM unnest(array['{driver2}','{viewer}','{fo}']) x;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('field officer cannot change an office salary','ERR: You cannot change office salaries%',tt.act('fo',$q$UPDATE employee_wages SET gross=1 WHERE candidate_id='{viewer}'$q$));
SELECT tt.chk('nor their own','ERR: You cannot change your own salary%',tt.act('fo',$q$UPDATE employee_wages SET gross=999999 WHERE candidate_id='{fo}'$q$));
SELECT tt.chk('HR changes somebody else','1 rows',tt.act('driver2',$q$UPDATE employee_wages SET gross=26000 WHERE candidate_id='{viewer}'$q$));
SELECT tt.chk('HR cannot change their own','ERR: You cannot change your own salary%',tt.act('driver2',$q$UPDATE employee_wages SET gross=99999 WHERE candidate_id='{driver2}'$q$));
SELECT tt.chk('nor delete their own','ERR: You cannot change your own salary%',tt.act('driver2',$q$DELETE FROM employee_wages WHERE candidate_id='{driver2}'$q$));
SELECT tt.chk('admin still can','1 rows',tt.act('admin',$q$UPDATE employee_wages SET gross=27000 WHERE candidate_id='{driver2}'$q$));
-- switching off an admin
SELECT tt.chk('HR cannot switch an admin off','ERR: Only an admin can switch an Admin%',tt.act('driver2',$q$UPDATE candidates SET is_enabled=false,status='inactive' WHERE id='{admin}'$q$));
SELECT tt.chk('HR still edits a guard','1 rows',tt.act('driver2',$q$UPDATE candidates SET is_enabled=false WHERE id='{driver}'$q$));
SELECT tt.chk('admin is admin','true',tt.act('admin',$q$SELECT is_admin_user()::text$q$));
SET LOCAL session_replication_role = replica;
UPDATE candidates SET is_enabled=false,status='inactive' WHERE id=tt.fill('{admin}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('switched off: no admin rights in an open session','false|false',tt.act('admin',$q$SELECT is_admin_user()::text||'|'||current_user_is_super_admin()::text$q$));
SET LOCAL session_replication_role = replica;
UPDATE candidates SET is_enabled=true,status='active' WHERE id=tt.fill('{admin}')::uuid;
SET LOCAL session_replication_role = origin;
-- approval steps
SELECT tt.put('s1',(SELECT s.id::text FROM workflow_steps s JOIN workflow_definitions d ON d.id=s.workflow_id WHERE d.key='employee_onboarding' ORDER BY step_order LIMIT 1));
SELECT tt.put('s2',(SELECT s.id::text FROM workflow_steps s JOIN workflow_definitions d ON d.id=s.workflow_id WHERE d.key='employee_onboarding' ORDER BY step_order OFFSET 1 LIMIT 1));
DELETE FROM approval_requests WHERE workflow_key='employee_onboarding';
SELECT tt.chk('swap with nobody waiting','%',tt.act('admin',$q$SELECT workflow_steps_reorder(array['{s2}','{s1}']::uuid[])$q$));
SELECT tt.chk('order changed','2,1',tt.see($q$SELECT string_agg(step_order::text,',' ORDER BY id='{s2}') FROM workflow_steps WHERE id IN('{s1}','{s2}')$q$));
SELECT tt.chk('swap back','%',tt.act('admin',$q$SELECT workflow_steps_reorder(array['{s1}','{s2}']::uuid[])$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO approval_requests(workflow_key,entity_type,title,status,current_step,requested_by) VALUES('employee_onboarding','candidate','Waiting one','pending',1,tt.fill('{fo}')::uuid);
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a step with a request waiting stays on','ERR: 1 request is waiting at%',tt.act('admin',$q$UPDATE workflow_steps SET is_active=false WHERE id='{s1}'$q$));
SELECT tt.chk('and is not deleted','ERR: 1 request is waiting at%',tt.act('admin',$q$DELETE FROM workflow_steps WHERE id='{s1}'$q$));
SELECT tt.chk('and does not move','ERR: 1 request is waiting at%',tt.act('admin',$q$SELECT workflow_steps_reorder(array['{s2}','{s1}']::uuid[])$q$));
SELECT tt.chk('numbers are whole after the refusal','1,2',tt.see($q$SELECT string_agg(step_order::text,',' ORDER BY step_order) FROM workflow_steps WHERE id IN('{s1}','{s2}')$q$));
SELECT tt.chk('its approver can still be changed','1 rows',tt.act('admin',$q$UPDATE workflow_steps SET name='Recruitment check' WHERE id='{s1}'$q$));
SELECT tt.chk('someone else cannot reorder','ERR: %',tt.act('fo',$q$SELECT workflow_steps_reorder(array['{s2}','{s1}']::uuid[])$q$));
"""
t.run("locks", CHECKS, trips=False)
