"""Recruitment in two sides: staff hiring (non-billable) and field hiring (billable). LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/recruitment-sides.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
-- driver = staff recruiter, driver2 = field recruiter (both in Recruitment), nobody = HR person outside Recruitment.
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET department_id=(SELECT id FROM departments WHERE name='HR') WHERE id=tt.fill('{nobody}')::uuid;
DELETE FROM rec_hire_requests;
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

-- Pending documents: each side sees, verifies and is told about its own people only.
SELECT tt.put('dg',tt.see($q$SELECT id FROM candidates WHERE status='active' AND is_enabled AND NOT coalesce(non_billable,false) AND id NOT IN ('{driver}','{driver2}','{nobody}','{fo}') ORDER BY id LIMIT 1$q$));
SELECT tt.put('ds',tt.see($q$SELECT id FROM candidates WHERE status='active' AND is_enabled AND non_billable AND id NOT IN ('{driver}','{driver2}','{nobody}','{fo}') ORDER BY id LIMIT 1$q$));
SET LOCAL session_replication_role = replica;
UPDATE access_overrides SET can_approve=true, can_view=true WHERE scope_type='employee' AND module_key='employees' AND sub_module_key='document_review' AND scope_id IN (tt.fill('{driver}')::uuid,tt.fill('{driver2}')::uuid);
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_approve) SELECT 'employee',x::uuid,'employees','document_review',true,true FROM unnest(ARRAY[tt.fill('{driver}'),tt.fill('{driver2}')]) x
 WHERE NOT EXISTS (SELECT 1 FROM access_overrides o WHERE o.scope_type='employee' AND o.scope_id=x::uuid AND o.module_key='employees' AND o.sub_module_key='document_review');
UPDATE candidates SET photo_url='', documents='[]'::jsonb WHERE id IN (tt.fill('{dg}')::uuid,tt.fill('{ds}')::uuid);
DELETE FROM employee_detail_submissions; DELETE FROM employee_document_receipts;
INSERT INTO employee_detail_submissions(candidate_id,field_key,value) VALUES (tt.fill('{dg}')::uuid,'bank_name','Guard Bank'),(tt.fill('{ds}')::uuid,'bank_name','Staff Bank');
SET LOCAL session_replication_role = origin;
SELECT tt.put('dgi',tt.see($q$SELECT id FROM employee_detail_submissions WHERE candidate_id='{dg}'$q$));
SELECT tt.chk('staff recruiter verifies staff only','Staff Bank',tt.act('driver',$q$SELECT string_agg(value,',') FROM document_review_items()$q$));
SELECT tt.chk('field recruiter verifies guards only','Guard Bank',tt.act('driver2',$q$SELECT string_agg(value,',') FROM document_review_items()$q$));
SELECT tt.chk('admin role sees what it may','%',tt.act('admin',$q$SELECT count(*) FROM document_review_items()$q$));
SELECT tt.chk('staff recruiter cannot verify a guard','ERR: %other recruitment side%',tt.act('driver',$q$SELECT doc_review('detail','{dgi}',true)$q$));
SELECT tt.chk('pending list, staff side: no guard','0',tt.act('driver',$q$SELECT count(*) FROM document_followup_pending() p JOIN candidates c ON c.id=p.id WHERE c.non_billable IS NOT TRUE$q$));
SELECT tt.chk('pending list, field side: no staff','0',tt.act('driver2',$q$SELECT count(*) FROM document_followup_pending() p WHERE p.id IN (SELECT hiring FROM (SELECT id hiring FROM candidates WHERE non_billable) x)$q$));
SELECT tt.chk('pending list, staff side has the staff member','1',tt.act('driver',$q$SELECT count(*) FROM document_followup_pending() p WHERE p.id='{ds}' AND p.purpose='onboarding'$q$));
SELECT tt.chk('pending list, field side has the guard','1',tt.act('driver2',$q$SELECT count(*) FROM document_followup_pending() p WHERE p.id='{dg}' AND p.purpose='onboarding'$q$));
SELECT tt.chk('applicants follow the job''s side','App billable',tt.act('driver2',$q$SELECT string_agg(p.full_name,',') FROM document_followup_pending() p WHERE p.full_name LIKE 'App %'$q$));
SELECT tt.chk('HR without a side sees both','2',tt.act('nobody',$q$SELECT count(DISTINCT id) FROM document_followup_pending() WHERE id IN ('{dg}','{ds}')$q$));
SELECT tt.chk('counts add up','true',(tt.act('driver',$q$SELECT document_followup_summary('all',null,null)->>'people'$q$)::int + tt.act('driver2',$q$SELECT document_followup_summary('all',null,null)->>'people'$q$)::int = tt.act('nobody',$q$SELECT document_followup_summary('all',null,null)->>'people'$q$)::int)::text);
SELECT tt.put('n1',tt.act('driver2',$q$SELECT document_followup_summary('active',null,null)::text$q$));
SELECT tt.put('n0',tt.act('nobody',$q$SELECT document_followup_summary('active',null,null)::text$q$));
DELETE FROM rpc_cache WHERE key LIKE 'document_followup%';
SELECT tt.chk('nightly counts: nine rows','9',document_followup_summary_refresh()::text);
SELECT tt.chk('nightly counts equal the live ones (field)','true',tt.act('driver2',$q$SELECT (document_followup_summary('active',null,null)=$j${n1}$j$::jsonb)::text$q$));
SELECT tt.chk('nightly counts equal the live ones (all)','true',tt.act('nobody',$q$SELECT (document_followup_summary('active',null,null)=$j${n0}$j$::jsonb)::text$q$));
SELECT tt.chk('second refresh is only a touch','9',document_followup_summary_refresh()::text);
SELECT tt.chk('told about a guard: field recruiter','1',tt.see($q$SELECT count(*) FROM document_reviewer_user_ids_for('{dg}') x WHERE x='{driver2_uid}'$q$));
SELECT tt.chk('told about a guard: not the staff recruiter','0',tt.see($q$SELECT count(*) FROM document_reviewer_user_ids_for('{dg}') x WHERE x='{driver_uid}'$q$));
SELECT tt.chk('told about staff: staff recruiter','1',tt.see($q$SELECT count(*) FROM document_reviewer_user_ids_for('{ds}') x WHERE x='{driver_uid}'$q$));
SELECT tt.chk('field recruiter verifies the guard','verified',tt.act('driver2',$q$SELECT doc_review('detail','{dgi}',true)$q$));
-- Interviews: two rounds, only the assigned interviewer answers and decides, passing the last round opens the offer.
SET LOCAL session_replication_role = replica;
UPDATE rec_candidates SET stage='round_1', total_rounds=2, rounds_cleared=0 WHERE id=tt.fill('{ap_non_billable}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('recruiter books round 1','1 rows',tt.act('driver',$q$INSERT INTO rec_interviews(candidate_id,round_no,round_name,interviewer_id,scheduled_at) VALUES('{ap_non_billable}',1,'HR','{nobody}',now()+interval '1 day')$q$));
SELECT tt.put('i1',tt.see($q$SELECT id FROM rec_interviews WHERE candidate_id='{ap_non_billable}' AND round_no=1$q$));
SELECT tt.chk('someone else cannot confirm it','ERR: %assigned interviewer%',tt.act('driver2',$q$SELECT rec_respond_interview('{i1}',true)$q$));
SELECT tt.chk('cannot decline without a reason','ERR: %Say why%',tt.act('nobody',$q$SELECT rec_respond_interview('{i1}',false)$q$));
SELECT tt.chk('interviewer confirms','accepted',tt.act('nobody',$q$SELECT rec_respond_interview('{i1}',true)$q$));
SELECT tt.chk('recruiter cannot fill the interviewer result','ERR: %assigned interviewer%',tt.act('driver',$q$SELECT rec_submit_interview_result('{i1}','approved','ok',4)$q$));
SELECT tt.chk('result needs feedback','ERR: %Feedback%',tt.act('nobody',$q$SELECT rec_submit_interview_result('{i1}','approved',' ',4)$q$));
SELECT tt.chk('round 1 passed goes to round 2','round_2',tt.act('nobody',$q$SELECT rec_submit_interview_result('{i1}','approved','Good',4)$q$));
SELECT tt.chk('a result cannot be given twice','ERR: %already has a result%',tt.act('nobody',$q$SELECT rec_submit_interview_result('{i1}','rejected','No',1)$q$));
SELECT tt.chk('offer waits for the last round','ERR: %clear all rounds%',tt.act('driver',$q$SELECT rec_send_to_hr_head('{ap_non_billable}','{}')$q$));
SELECT tt.chk('recruiter books round 2','1 rows',tt.act('driver',$q$INSERT INTO rec_interviews(candidate_id,round_no,round_name,interviewer_id,scheduled_at) VALUES('{ap_non_billable}',2,'Manager','{nobody}',now()+interval '2 days')$q$));
SELECT tt.put('i2',tt.see($q$SELECT id FROM rec_interviews WHERE candidate_id='{ap_non_billable}' AND round_no=2$q$));
SELECT tt.chk('last round passed is ready for the offer','hr_approved',tt.act('nobody',$q$SELECT rec_submit_interview_result('{i2}','approved','Hire',5)$q$));
SELECT tt.chk('both results are in the history','2',tt.see($q$SELECT count(*) FROM rec_events WHERE candidate_id='{ap_non_billable}' AND event='interview_approved'$q$));
DO $$ DECLARE a uuid; f jsonb; BEGIN
  f := jsonb_build_object('monthly_ctc','18000','joining_date',current_date::text,'designation_id',(SELECT id FROM designations LIMIT 1),'department_id',(SELECT id FROM departments LIMIT 1));
  UPDATE rec_candidates SET stage='hr_approved', employee_details='{"date_of_birth":"1995-01-01","gender":"Male","aadhaar_number":"1","pan_number":"1","permanent_address1":"a","permanent_city":"a","permanent_state":"a","permanent_pincode":"411001","bank_account_number":"1","bank_ifsc":"1","emergency_contact_name":"a","emergency_contact_mobile":"1"}' WHERE full_name IN ('App billable','App non_billable');
  PERFORM tt.put('ag',(SELECT id::text FROM rec_candidates WHERE full_name='App billable')); PERFORM tt.put('as',(SELECT id::text FROM rec_candidates WHERE full_name='App non_billable'));
  PERFORM tt.put('off',f::text);
  PERFORM tt.put('offhq',(f||jsonb_build_object('unit_id',(SELECT id FROM units WHERE NOT is_active_client_site(id) LIMIT 1)))::text);
  PERFORM tt.put('offok',(f||jsonb_build_object('unit_id',(SELECT id FROM units WHERE is_active_client_site(id) LIMIT 1)))::text);
END $$;
SELECT tt.chk('guard offer needs a client site','ERR: %client site%',tt.act('driver2',$q$SELECT rec_send_to_hr_head('{ag}','{off}')$q$));
SELECT tt.chk('guard offer refuses an office or closed site','ERR: %client site%',tt.act('driver2',$q$SELECT rec_send_to_hr_head('{ag}','{offhq}')$q$));
SELECT tt.chk('guard offer with a client site goes through','%-%-%',tt.act('driver2',$q$SELECT rec_send_to_hr_head('{ag}','{offok}')$q$));
SELECT tt.chk('staff offer needs no client site','%-%-%',tt.act('driver',$q$SELECT rec_send_to_hr_head('{as}','{off}')$q$));
-- Staff: the recruiter's offer goes to leadership only, and that approval makes the employee.
SELECT tt.put('sr',tt.see($q$SELECT a.id FROM approval_requests a JOIN rec_onboarding_requests r ON r.id=a.entity_id WHERE r.candidate_id='{as}' AND a.workflow_key='recruitment_onboarding' AND a.status='pending'$q$));
SELECT tt.chk('staff offer waits at leadership','leadership',tt.see($q$SELECT s.approver_role_key FROM approval_requests a JOIN workflow_definitions d ON d.key=a.workflow_key JOIN workflow_steps s ON s.workflow_id=d.id AND s.step_order=a.current_step AND s.is_active WHERE a.id='{sr}'$q$));
SELECT tt.chk('shown as step 1 of 1','1/1',tt.act('driver',$q$SELECT step_order||'/'||step_count FROM approval_chain_states('recruitment_onboarding') WHERE request_id='{sr}'$q$));
SELECT tt.chk('field recruiter does not see the staff offer','0',tt.act('driver2',$q$SELECT count(*) FROM approval_chain_states('recruitment_onboarding') WHERE request_id='{sr}'$q$));
SELECT tt.chk('recruiter cannot approve the own offer','ERR: %',tt.act('driver',$q$SELECT approval_decide('{sr}','approve','')$q$));
SELECT tt.chk('the last approval creates the employee','approved',tt.act('admin',$q$SELECT approval_decide('{sr}','approve','')$q$));
SELECT tt.chk('office staff, ID given, live, may log in','true|true|true|true',tt.see($q$SELECT concat_ws('|',non_billable::text,(employee_code<>'')::text,is_enabled::text,can_phone_login(mobile)::text) FROM candidates WHERE mobile='7000000002'$q$));
SELECT tt.chk('applicant is closed as onboarded','onboarded',tt.see($q$SELECT stage FROM rec_candidates WHERE id='{as}'$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO rec_candidates(full_name,mobile,opening_id,stage,employee_details) SELECT 'App again',mobile,opening_id,'hr_approved',employee_details FROM rec_candidates WHERE id=tt.fill('{as}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.put('ax',tt.see($q$SELECT id FROM rec_candidates WHERE full_name='App again'$q$));
SELECT tt.chk('someone already employed is stopped at the offer','ERR: %already exists%',tt.act('driver',$q$SELECT rec_send_to_hr_head('{ax}','{off}')$q$));
"""
t.run("recruitment-sides", CHECKS, trips=False)
