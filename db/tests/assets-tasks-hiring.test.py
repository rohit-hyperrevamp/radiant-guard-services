"""Assets hand-over and loans, tasks, hiring requests, invoice payments and hearing reminders. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/assets-tasks-hiring.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
DELETE FROM role_permissions WHERE module_key IN ('assets','invoice','legal_cases') AND role_key='transport';
SET LOCAL session_replication_role = origin;
SELECT tt.put('desig',(SELECT id::text FROM designations WHERE lower(trim(name))='driver' LIMIT 1));
SELECT tt.put('asset',tt.see($q$INSERT INTO assets(name,category) VALUES('Test laptop','IT') RETURNING id$q$));
SELECT tt.put('asset_off',tt.see($q$INSERT INTO assets(name,category,enabled) VALUES('Test old phone','IT',false) RETURNING id$q$));
-- Company items: hand over, one open copy per serial, return, never twice.
SELECT tt.chk('a driver cannot hand over items','ERR: You do not have permission%',tt.act('driver',$q$SELECT asset_issue(_asset_id=>'{asset}',_candidate_id=>'{fo}')$q$));
SELECT tt.chk('a switched-off item is refused','ERR: %switched off%',tt.act('admin',$q$SELECT asset_issue(_asset_id=>'{asset_off}',_candidate_id=>'{fo}')$q$));
SELECT tt.chk('no future hand-over','ERR: The issue date cannot%',tt.act('admin',$q$SELECT asset_issue(_asset_id=>'{asset}',_candidate_id=>'{fo}',_issued_on=>current_date+5)$q$));
SELECT tt.put('iss',tt.act('admin',$q$SELECT asset_issue(_asset_id=>'{asset}',_candidate_id=>'{fo}',_serial_no=>'SN-1',_issued_on=>current_date-3,_request_key=>'k1')->>'id'$q$));
SELECT tt.chk('handed over','________-%',tt.fill('{iss}'));
SELECT tt.chk('double click is one hand-over','true',tt.act('admin',$q$SELECT asset_issue(_asset_id=>'{asset}',_candidate_id=>'{fo}',_serial_no=>'SN-1',_request_key=>'k1')->>'repeated'$q$));
SELECT tt.chk('same serial cannot be with two people','ERR: Serial%already with Test fo%',tt.act('admin',$q$SELECT asset_issue(_asset_id=>'{asset}',_candidate_id=>'{driver}',_serial_no=>' sn-1 ')$q$));
SELECT tt.chk('it is on the person''s record','true',tt.see($q$SELECT assigned_asset_ids @> ARRAY['{asset}'::uuid] FROM candidates WHERE id='{fo}'$q$));
SELECT tt.chk('the person is told','1',tt.notes('fo','held_asset_issued'));
SELECT tt.chk('return before issue is refused','ERR: The return date cannot be before%',tt.act('admin',$q$SELECT asset_return(_issue_id=>'{iss}',_returned_on=>current_date-9)$q$));
SELECT tt.chk('damage needs a note','ERR: Write what happened%',tt.act('admin',$q$SELECT asset_return(_issue_id=>'{iss}',_condition=>'damaged')$q$));
SELECT tt.act('admin',$q$SELECT asset_return(_issue_id=>'{iss}',_condition=>'damaged',_note=>'screen broken',_recovery_amount=>1500.555)$q$);
SELECT tt.chk('return saved with the amount','damaged|1500.56',tt.see($q$SELECT condition_in||'|'||recovery_amount FROM asset_issues WHERE id='{iss}'$q$));
SELECT tt.chk('it left the person''s record','false',tt.see($q$SELECT coalesce(assigned_asset_ids @> ARRAY['{asset}'::uuid],false) FROM candidates WHERE id='{fo}'$q$));
SELECT tt.chk('never returned twice','ERR: This item was already%',tt.act('admin',$q$SELECT asset_return(_issue_id=>'{iss}')$q$));
-- Loans: the outstanding follows every repayment and comes back when one is removed.
SELECT tt.put('prop',tt.see($q$INSERT INTO properties(house_number,name) VALUES('T-1','Test flat') RETURNING id$q$));
SELECT tt.put('loan',tt.see($q$INSERT INTO property_loans(property_id,lender_name,sanctioned_amount,outstanding_amount,status) VALUES('{prop}','Test bank',100000,100000,'active') RETURNING id$q$));
SELECT tt.chk('parts must add up','ERR: Principal and interest must%',tt.act('admin',$q$SELECT asset_record_loan_payment('{loan}',current_date,1000,900,200)$q$));
SELECT tt.chk('not above the outstanding','ERR: Principal%more than%',tt.act('admin',$q$SELECT asset_record_loan_payment('{loan}',current_date,200000,200000,0)$q$));
SELECT tt.chk('outstanding goes down by the principal only','92500.25',tt.act('admin',$q$SELECT asset_record_loan_payment('{loan}',current_date,8500,7499.75,1000.25)->>'outstanding'$q$));
SELECT tt.put('pay',tt.act('admin',$q$SELECT asset_record_loan_payment('{loan}',current_date,92500.25,92500.25,0)->>'id'$q$));
SELECT tt.chk('fully paid closes the loan','closed|0.00',tt.see($q$SELECT status||'|'||outstanding_amount FROM property_loans WHERE id='{loan}'$q$));
SELECT tt.act('admin',$q$SELECT asset_delete_loan_payment('{pay}')$q$);
SELECT tt.chk('removing it opens the loan again','active|92500.25',tt.see($q$SELECT status||'|'||outstanding_amount FROM property_loans WHERE id='{loan}'$q$));
SELECT tt.chk('a driver sees no loans','0',tt.act('driver',$q$SELECT count(*) FROM property_loans$q$));
SELECT tt.chk('a driver cannot record a repayment','ERR: %',tt.act('driver',$q$SELECT asset_record_loan_payment('{loan}',current_date,10,10,0)$q$));
-- Tasks: create, accept, more time, reassign, complete; a reason wherever it changes someone's plan.
SELECT tt.chk('no past deadline','ERR: Choose a due date%',tt.act('admin',$q$SELECT create_task_group(_title=>'T',_description=>'',_departments=>'{}',_employees=>ARRAY['{fo}'::uuid],_due_at=>now()-interval '1 hour')$q$));
SELECT tt.chk('nobody chosen','ERR: Select at least%',tt.act('admin',$q$SELECT create_task_group(_title=>'T',_description=>'',_departments=>'{}',_employees=>'{}',_due_at=>now()+interval '1 day')$q$));
SELECT tt.put('grp',tt.act('admin',$q$SELECT create_task_group(_title=>'Check gate',_description=>'',_departments=>'{}',_employees=>ARRAY['{fo}'::uuid],_due_at=>now()+interval '1 day',_watchers=>ARRAY['{manager}'::uuid])$q$));
SELECT tt.put('task',tt.see($q$SELECT id FROM tasks WHERE assignment_group_id='{grp}'$q$));
SELECT tt.chk('the person can read it','1',tt.act('fo',$q$SELECT count(*) FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('others cannot','0',tt.act('driver2',$q$SELECT count(*) FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('others cannot act on it','ERR: Not allowed%',tt.act('driver2',$q$SELECT task_action('{task}','complete')$q$));
SELECT tt.chk('no direct change around the rules','0 rows',regexp_replace(tt.act('fo',$q$UPDATE tasks SET due_at=now()+interval '9 days' WHERE id='{task}'$q$),'^ERR: .*','0 rows'));
SELECT tt.act('fo',$q$SELECT task_action('{task}','acknowledge')$q$);
SELECT tt.chk('accepted','acknowledged',tt.see($q$SELECT status FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('more time needs a reason','ERR: New date and reason%',tt.act('fo',$q$SELECT task_action('{task}','request_extension',NULL,now()+interval '3 days')$q$));
SELECT tt.act('fo',$q$SELECT task_action('{task}','request_extension','key missing',now()+interval '3 days')$q$);
SELECT tt.chk('the person cannot approve their own time','ERR: Only the task creator%',tt.act('fo',$q$SELECT task_action('{task}','approve_extension')$q$));
SELECT tt.act('admin',$q$SELECT task_action('{task}','approve_extension')$q$);
SELECT tt.chk('new deadline set','acknowledged|true',tt.see($q$SELECT status||'|'||(due_at>now()+interval '2 days') FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('reassign needs a reason','ERR: Write the reason%',tt.act('admin',$q$SELECT task_action(_task_id=>'{task}',_action=>'reassign',_assignee=>'{driver}')$q$));
SELECT tt.act('admin',$q$SELECT task_action(_task_id=>'{task}',_action=>'reassign',_note=>'nearer',_assignee=>'{driver}')$q$);
SELECT tt.chk('it moved','open|true',tt.see($q$SELECT status||'|'||(assignee_id='{driver}') FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('done by the new person','(null)',coalesce(nullif(tt.act('driver',$q$SELECT task_action('{task}','complete','done')$q$),''),'(null)'));
SELECT tt.chk('completed','completed',tt.see($q$SELECT status FROM tasks WHERE id='{task}'$q$));
SELECT tt.chk('a finished task stays finished','ERR: This task is not open%',tt.act('driver',$q$SELECT task_action('{task}','acknowledge')$q$));
-- Hiring requests from a department manager.
SELECT tt.chk('a driver cannot ask to hire','ERR: Hiring requests%',tt.act('driver',$q$SELECT rec_request_hire('new','{desig}',1,'busy')$q$));
SELECT tt.chk('a reason is needed','ERR: Say why%',tt.act('manager',$q$SELECT rec_request_hire('new','{desig}',1,' ')$q$));
SELECT tt.chk('someone still working is not a rehire','ERR: %still working%',tt.act('manager',$q$SELECT rec_request_hire(_kind=>'rehire',_designation=>NULL,_positions=>1,_reason=>'x',_rehire_candidate=>'{driver2}')$q$));
SELECT tt.see($q$UPDATE candidates SET no_hire=true WHERE id='{viewer}' RETURNING id$q$);
SELECT tt.chk('a blacklisted person is refused','ERR: %do-not-rehire%',tt.act('manager',$q$SELECT rec_request_hire(_kind=>'rehire',_designation=>NULL,_positions=>1,_reason=>'x',_rehire_candidate=>'{viewer}')$q$));
SELECT tt.put('req',tt.act('manager',$q$SELECT rec_request_hire(_kind=>'new',_designation=>'{desig}',_positions=>2,_reason=>'two new cars')$q$));
SELECT tt.chk('sent','________-%',tt.fill('{req}'));
SELECT tt.chk('the manager cannot decide their own','ERR: Only Recruitment%',tt.act('manager',$q$SELECT rec_hire_request_decide('{req}',true)$q$));
SELECT tt.chk('a no needs a reason','ERR: Give a reason%',tt.act('admin',$q$SELECT rec_hire_request_decide('{req}',false)$q$));
SELECT tt.put('op',tt.act('admin',$q$SELECT rec_hire_request_decide('{req}',true)$q$));
SELECT tt.chk('accepted opens the job for two people','open|2',tt.see($q$SELECT status||'|'||positions FROM rec_openings WHERE id='{op}'$q$));
SELECT tt.chk('decided only once','ERR: This request is no longer%',tt.act('admin',$q$SELECT rec_hire_request_decide('{req}',true)$q$));
SELECT tt.chk('the manager is told','1',tt.notes('manager','own_hire_request'));
-- Client payments: proof, date and amount are required; a saved payment is never simply deleted.
SET LOCAL session_replication_role = replica;
SELECT tt.put('inv',tt.see($q$INSERT INTO final_invoices(invoice_no,state_code,fiscal_year,month_code,sequence,invoice_date,period_start,period_end,total_value) VALUES('TEST/1','27','26-27','12',9999,current_date,current_date-30,current_date,1180) RETURNING id$q$));
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a driver cannot record money','ERR: You need Invoice edit%',tt.act('driver',$q$SELECT invoice_payment_record('{inv}',NULL,current_date,1000,0,'','payments/a.pdf',false,'')$q$));
SELECT tt.chk('no proof, no payment','ERR: Attach the payment proof%',tt.act('admin',$q$SELECT invoice_payment_record('{inv}',NULL,current_date,1000,0,'','',false,'')$q$));
SELECT tt.chk('no future money','ERR: Choose the date%',tt.act('admin',$q$SELECT invoice_payment_record('{inv}',NULL,current_date+3,1000,0,'','payments/a.pdf',false,'')$q$));
SELECT tt.put('paid',tt.act('admin',$q$SELECT invoice_payment_record('{inv}',NULL,(now() at time zone 'Asia/Kolkata')::date,1160,20,'UTR1','payments/a.pdf',false,'')$q$));
SELECT tt.chk('paid with TDS equals the invoice','1180.00',tt.see($q$SELECT sum(amount+tds) FROM invoice_payments WHERE final_invoice_id='{inv}'$q$));
SELECT tt.chk('undo only with approval','ERR: A saved payment is undone only%',tt.act('admin',$q$SELECT invoice_payment_delete('{paid}')$q$));
SELECT tt.chk('others cannot reopen an invoice','ERR: Reopening an invoice needs%',tt.act('nobody',$q$SELECT reopen_final_invoice('{inv}','x')$q$));
SELECT tt.chk('a driver reads no invoices','0',tt.act('driver',$q$SELECT count(*) FROM final_invoices$q$));
SELECT tt.chk('a driver reads no payments','0',tt.act('driver',$q$SELECT count(*) FROM invoice_payments$q$));
-- Court dates: the owner hears once, on the chosen days.
SELECT tt.put('case',tt.see($q$INSERT INTO legal_cases(title,status,next_hearing_on,owner_id) VALUES('Test case','open',(now() AT TIME ZONE 'Asia/Kolkata')::date+1,'{manager}') RETURNING id$q$));
SELECT send_legal_hearing_alerts(); SELECT send_legal_hearing_alerts();
SELECT tt.chk('one reminder the day before','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{manager_uid}' AND entity_id='{case}'$q$));
SELECT tt.chk('a driver sees no cases','0',tt.act('driver',$q$SELECT count(*) FROM legal_cases$q$));
"""

if __name__ == "__main__":
    t.run("assets-tasks-hiring", CHECKS)
