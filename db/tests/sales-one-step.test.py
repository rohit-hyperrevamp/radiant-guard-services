"""Sales deal: accepted -> client + contract -> every client detail filled -> one request -> approval -> live, won.
LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/sales-one-step.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
-- driver = sales person, driver2 = another sales person, manager = leadership, nobody = HR.
UPDATE candidates SET role_key='sales', designation_id=NULL, full_name='Rep One' WHERE id=tt.fill('{driver}')::uuid;
UPDATE candidates SET role_key='sales', designation_id=NULL WHERE id=tt.fill('{driver2}')::uuid;
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{manager}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.put('src',(SELECT cr.id::text FROM contract_resources cr JOIN client_contracts cc ON cc.id=cr.contract_id WHERE cc.status='active' AND jsonb_array_length(cr.components)>0 LIMIT 1));
SELECT tt.put('des',(SELECT designation_id::text FROM contract_resources WHERE id=tt.fill('{src}')::uuid));
SELECT tt.put('win',(SELECT id::text FROM payroll_windows WHERE enabled LIMIT 1));

SELECT tt.put('full',(SELECT jsonb_build_object('branch_id',branch_id,'billing_name','ZZ Bill','billing_address1','1 Road','billing_pincode','411001','billing_state','Maharashtra',
 'gst_payable',true,'gst_number','27ABCDE1234F1Z5','esic_branch_id',esic_branch_id,'client_type',client_type,'hr_executive_id',tt.fill('{nobody}'),'payroll_manager_id',tt.fill('{nobody}'),'salary_slip_required',false)::text
 FROM units WHERE branch_id IS NOT NULL AND esic_branch_id IS NOT NULL AND client_type<>'' LIMIT 1));
CREATE FUNCTION tt.fillup(_k text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE u uuid; o text;
BEGIN
 FOR u IN SELECT lc.unit_id FROM crm_lead_contracts lc WHERE lc.lead_id=tt.fill('{l'||_k||'}')::uuid LOOP
  o := tt.act('driver', format('SELECT crm_save_client_setup(%L,%L::jsonb)::text',u,tt.fill('{full}')));
 END LOOP; RETURN o;
END $$;
CREATE FUNCTION tt.deal(_k text, _name text, _src boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM tt.put('l'||_k, tt.act('driver', format('SELECT crm_create_lead(jsonb_build_object(''company_name'',%L,''city'',''Pune'',''state'',''Maharashtra'',''address'',''1 Road''),''[]''::jsonb)', _name)));
 PERFORM tt.put('q'||_k, tt.act('driver', format('SELECT crm_save_proposal(''{l%s}'',NULL,jsonb_build_array(jsonb_build_object(''designation_id'',''{des}'',''quantity'',3,''shift_hours'',8,''paid_days'',26,''gross_salary'',20000,''billing_rate'',30000,''site_name'',''Gate'') || %s),NULL,'''')',
   _k, CASE WHEN _src THEN 'jsonb_build_object(''source_resource_id'',''{src}'')' ELSE '''{}''::jsonb' END)));
END $$;

SELECT tt.deal('a','ZZ One Step Society',true);
SELECT tt.chk('proposal made','%-%-%',tt.see($q$SELECT '{qa}'$q$));
SELECT tt.chk('not before it is sent','ERR: %Send this proposal%',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))$q$));
SELECT tt.act('driver',$q$SELECT crm_mark_proposal_sent('{qa}','a@example.com','email')$q$);
SELECT tt.chk('another sales person cannot','ERR: %another rep%',tt.act('driver2',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))$q$));
SELECT tt.chk('wrong GSTIN refused','ERR: %GSTIN%',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'),'{}','12')$q$));
SELECT tt.chk('payroll window needed','ERR: %payroll window%',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date))$q$));
SELECT tt.chk('a refused try saves nothing','sent',tt.see($q$SELECT status FROM crm_quotes WHERE id='{qa}'$q$));
SELECT tt.chk('accepted: stops until the details are filled','false',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok by phone',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}','gst_option','csgst'),'{}','27abcde1234f1z5')->>'submitted'$q$));
SELECT tt.put('ca',tt.see($q$SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{la}'$q$));
SELECT tt.put('ua',tt.see($q$SELECT unit_id FROM crm_lead_contracts WHERE lead_id='{la}'$q$));
SELECT tt.chk('client waits switched off','inactive|27ABCDE1234F1Z5|ZZ One Step Society — Gate',tt.see($q$SELECT status||'|'||gst_number||'|'||name FROM units WHERE id='{ua}'$q$));
SELECT tt.chk('nothing at leadership yet','0',tt.see($q$SELECT count(*) FROM approval_requests WHERE entity_id='{la}'$q$));
SELECT tt.chk('dashboard: details to fill','details|%Branch%',tt.act('driver',$q$SELECT state||'|'||array_to_string(details_left,', ') FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('not on another sales person''s dashboard','0',tt.act('driver2',$q$SELECT count(*) FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('cannot send with details missing','ERR: %Fill the client details first%Branch%',tt.act('driver',$q$SELECT crm_submit_for_approval('{la}','')$q$));
SELECT tt.chk('Super Admin cannot skip it either','ERR: %Fill the client details first%',tt.act('admin',$q$SELECT crm_decide_contract('{ca}',true)$q$));
SELECT tt.chk('half filled is not enough','%Branch%',tt.act('driver',$q$SELECT crm_save_client_setup('{ua}','{"billing_pincode":"411001"}')::text$q$));
SELECT tt.chk('another sales person cannot fill','ERR: %not open for setup%',tt.act('driver2',$q$SELECT crm_save_client_setup('{ua}','{}')::text$q$));
SELECT tt.chk('all filled','{}',tt.fillup('a'));
SELECT tt.chk('dashboard: ready to send','ready',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('sent','%-%-%',tt.act('driver',$q$SELECT crm_submit_for_approval('{la}','')$q$));
SELECT tt.chk('one request at leadership','1|pending|Deal · ZZ One Step Society%lead from Rep One',tt.see($q$SELECT count(*)||'|'||min(status)||'|'||min(title) FROM approval_requests WHERE entity_id='{la}'$q$));
SELECT tt.chk('dashboard: with leadership','leadership',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
UPDATE units SET branch_id=NULL WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.chk('approval refused if a detail was removed','ERR: %not complete%Branch%',tt.act('manager',$q$SELECT approval_decide((SELECT id FROM approval_requests WHERE entity_id='{la}'),'approve','')$q$));
SELECT tt.chk('still not won','ZZ One Step Society — Gate|inactive',tt.see($q$SELECT name||'|'||status FROM units WHERE id='{ua}'$q$));
UPDATE units SET branch_id=(tt.fill('{full}')::jsonb->>'branch_id')::uuid WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.chk('second press refused','ERR: %',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))$q$));
SELECT tt.chk('contract alone cannot be approved','ERR: %Approve the deal%',tt.act('admin',$q$UPDATE client_contracts SET approval_status='approved',status='active',record_type='client' WHERE id='{ca}'$q$));
SELECT tt.chk('sales person cannot approve','ERR: %',tt.act('driver',$q$SELECT crm_decide_contract('{ca}',true)$q$));
SELECT tt.chk('HR cannot approve','ERR: %',tt.act('nobody',$q$SELECT crm_decide_contract('{ca}',true)$q$));
SELECT tt.chk('leadership approves once','approved',tt.act('manager',$q$SELECT approval_decide((SELECT id FROM approval_requests WHERE entity_id='{la}'),'approve','')$q$));
SELECT tt.chk('all live','active|active|active',tt.see($q$SELECT u.status||'|'||c.status||'|'||k.status FROM units u JOIN customers c ON c.id=u.customer_id JOIN client_contracts k ON k.unit_id=u.id WHERE u.id='{ua}'$q$));
SELECT tt.chk('counts as an active client','true',tt.see($q$SELECT is_active_client_site('{ua}')$q$));
SELECT tt.chk('win on the sales person','Rep One|90000%',tt.act('driver',$q$SELECT closed_by_name||'|'||monthly_value FROM crm_deal_wins WHERE lead_id='{la}'$q$));
SELECT tt.chk('lead is won','won',tt.see($q$SELECT stage_key FROM crm_leads WHERE id='{la}'$q$));
SELECT tt.chk('recruitment has the opening','3',tt.see($q$SELECT sum(positions) FROM rec_openings WHERE crm_lead_id='{la}'$q$));
SELECT tt.chk('one win notice, no second one','1|0',tt.see($q$SELECT count(*) FILTER(WHERE title LIKE 'Deal won%')||'|'||count(*) FILTER(WHERE title LIKE 'Approved:%') FROM notifications WHERE user_id='{driver_uid}'$q$));
SELECT tt.chk('label on the client','Rep One',tt.act('admin',$q$SELECT lead_from FROM crm_lead_sources() WHERE unit_id='{ua}'$q$));
SELECT tt.chk('another sales person: own rights only','%',tt.act('driver2',$q$SELECT count(*) FROM crm_lead_sources() WHERE unit_id='{ua}'$q$));
SELECT tt.chk('dashboard: won','won|90000|0',tt.act('driver',$q$SELECT state||'|'||monthly_value::int||'|'||cardinality(details_left) FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
UPDATE units SET hr_executive_id=NULL WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.chk('a won deal shows a detail left open','won|{"HR executive"}',tt.act('driver',$q$SELECT state||'|'||details_left::text FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('sales person can still fill it','{}',tt.fillup('a'));
SELECT tt.chk('still active after filling','active',tt.see($q$SELECT status FROM units WHERE id='{ua}'$q$));

-- Without a rate card nothing goes to leadership.
SELECT tt.deal('b','ZZ No Rate Society',false);
SELECT tt.act('driver',$q$SELECT crm_mark_proposal_sent('{qb}','a@example.com','email')$q$);
SELECT tt.chk('no rate card: stops at the draft','false|%',tt.act('driver',$q$SELECT (x->>'submitted')||'|'||(x->>'rates_missing') FROM crm_client_accepted('{qb}','',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}')) x$q$));
SELECT tt.chk('no request made','0',tt.see($q$SELECT count(*) FROM approval_requests WHERE entity_id='{lb}'$q$));

-- Super Admin approves from the Contracts page (what happened to the first real deal): the whole deal is done.
SELECT tt.deal('c','ZZ Contracts Page Society',true);
SELECT tt.act('driver',$q$SELECT crm_mark_proposal_sent('{qc}','a@example.com','email')$q$);
SELECT tt.act('driver',$q$SELECT crm_client_response('{qc}','accepted','')$q$);
SELECT tt.act('driver',$q$SELECT crm_build_contract_draft('{lc}','{qc}',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'),'{"new":{"name":"ZZ Contracts Page Society"}}','[{"site_name":"Gate","new":{"name":"ZZ Contracts Page Gate"}}]')$q$);
SELECT tt.put('cc',tt.see($q$SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{lc}'$q$));
SELECT tt.chk('leadership: not sent yet','ERR: %has not sent it%',tt.act('manager',$q$SELECT crm_decide_contract('{cc}',true)$q$));
SELECT tt.fillup('c');
SELECT tt.chk('Super Admin approves there','approved',tt.act('admin',$q$SELECT crm_decide_contract('{cc}',true)$q$));
SELECT tt.chk('win counted','Rep One',tt.see($q$SELECT closed_by_name FROM crm_deal_wins WHERE lead_id='{lc}'$q$));
SELECT tt.chk('client live','active',tt.see($q$SELECT u.status FROM units u JOIN client_contracts k ON k.unit_id=u.id WHERE k.id='{cc}'$q$));
SELECT tt.chk('sales person told','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND title='Deal won · ZZ Contracts Page Society'$q$));

-- Same company again: its organisation is used, not doubled.
SELECT tt.deal('d','ZZ One Step Society',true);
SELECT tt.act('driver',$q$SELECT crm_mark_proposal_sent('{qd}','a@example.com','email')$q$);
SELECT tt.chk('second site accepted','false',tt.act('driver',$q$SELECT crm_client_accepted('{qd}','',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))->>'submitted'$q$));
SELECT tt.chk('one organisation','1',tt.see($q$SELECT count(*) FROM customers WHERE name='ZZ One Step Society'$q$));
SELECT tt.fillup('d');
SELECT tt.act('driver',$q$SELECT crm_submit_for_approval('{ld}','')$q$);
SELECT tt.chk('sent back from the Contracts page','rejected',tt.act('manager',$q$SELECT crm_decide_contract((SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{ld}'),false,'Price too low')$q$));
SELECT tt.chk('dashboard: sent back with the reason','sent_back|Price too low',tt.act('driver',$q$SELECT state||'|'||note FROM crm_closing_deals() WHERE lead_id='{ld}'$q$));
SELECT tt.chk('sent again, filled details are kept','true',tt.act('driver',$q$SELECT crm_client_accepted('{qd}','',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))->>'submitted'$q$));
SELECT tt.chk('no spare clients left','1',tt.see($q$SELECT count(*) FROM crm_lead_contracts WHERE lead_id='{ld}'$q$));
SELECT tt.chk('a normal contract is not a deal','no_deal',tt.act('admin',$q$SELECT crm_decide_contract((SELECT id FROM client_contracts WHERE id NOT IN(SELECT contract_id FROM crm_lead_contracts) LIMIT 1),true)$q$));
"""
t.run("sales-one-step", CHECKS, trips=False)
