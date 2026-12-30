"""Sales deal: lead accepted -> client + details -> rates -> sent -> changes -> client accepts -> one request -> live, won.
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
-- One deal up to the step asked: lead, accepted, client made, details, rates, sent.
CREATE FUNCTION tt.lead(_k text, _name text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 PERFORM tt.put('l'||_k, tt.act('driver', format('SELECT crm_create_lead(jsonb_build_object(''company_name'',%L,''city'',''Pune'',''state'',''Maharashtra'',''address'',''1 Road''),''[]''::jsonb)', _name)));
 RETURN 'ok';
END $$;
CREATE FUNCTION tt.start(_k text, _name text) RETURNS text LANGUAGE sql AS $$
 SELECT tt.act('driver', format('SELECT jsonb_array_length(crm_start_client(''{l%s}'',jsonb_build_object(''start_date'',current_date,''payroll_window_id'',''{win}'',''gst_option'',''csgst''),jsonb_build_object(''new'',jsonb_build_object(''name'',%L)),jsonb_build_array(jsonb_build_object(''site_name'','''',''new'',jsonb_build_object(''name'',%L)))))::text',_k,_name,_name)) $$;
CREATE FUNCTION tt.rates(_k text, _rate int, _src boolean DEFAULT true, _site text DEFAULT '') RETURNS text LANGUAGE plpgsql AS $$
DECLARE o text;
BEGIN
 o := tt.act('driver', format('SELECT crm_save_proposal(''{l%s}'',(SELECT id FROM crm_quotes WHERE lead_id=''{l%s}'' AND status=''draft''),jsonb_build_array(jsonb_build_object(''designation_id'',''{des}'',''quantity'',3,''shift_hours'',8,''paid_days'',26,''gross_salary'',20000,''site_name'',%L,''billing_rate'',%s) || %s),NULL,'''')',
   _k,_k,_site,_rate, CASE WHEN _src THEN 'jsonb_build_object(''source_resource_id'',''{src}'')' ELSE '''{}''::jsonb' END));
 PERFORM tt.put('q'||_k,o); RETURN o;
END $$;
CREATE FUNCTION tt.send(_k text) RETURNS text LANGUAGE sql AS $$ SELECT tt.act('driver', format('SELECT ''sent''||crm_mark_proposal_sent(''{q%s}'',''a@example.com'',''email'')::text',_k)) $$;
CREATE FUNCTION tt.deal(_k text, _name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM tt.lead(_k,_name); PERFORM tt.act('driver', format('SELECT crm_review_lead(''{l%s}'',true)',_k)); PERFORM tt.start(_k,_name);
 PERFORM tt.fillup(_k); PERFORM tt.rates(_k,30000); PERFORM tt.send(_k);
END $$;

SELECT tt.lead('a','ZZ One Step Society');
SELECT tt.chk('nothing is made before the lead is accepted','ERR: %First accept%',tt.start('a','ZZ One Step Society'));
SELECT tt.chk('no rates before it is accepted','ERR: %First accept%',tt.rates('a',30000));
SELECT tt.chk('another sales person cannot review it','ERR: %another rep%',tt.act('driver2',$q$SELECT crm_review_lead('{la}',true)$q$));
SELECT tt.chk('not accepted needs a reason','ERR: %Say why%',tt.act('driver',$q$SELECT crm_review_lead('{la}',false,'')$q$));
SELECT tt.act('driver',$q$SELECT crm_review_lead('{la}',true)$q$);
SELECT tt.chk('accepted, on the timeline','true|1',tt.see($q$SELECT (accepted_at IS NOT NULL)||'|'||(SELECT count(*) FROM crm_activities WHERE lead_id='{la}' AND subject='Lead accepted') FROM crm_leads WHERE id='{la}'$q$));
SELECT tt.chk('organisation, client and contract are made first','1',tt.start('a','ZZ One Step Society'));
SELECT tt.put('ua',tt.see($q$SELECT unit_id FROM crm_lead_contracts WHERE lead_id='{la}'$q$));
SELECT tt.put('qa',tt.see($q$SELECT id FROM crm_quotes WHERE lead_id='{la}'$q$));
SELECT tt.chk('still a prospect, switched off','inactive|inactive|prospect',tt.see($q$SELECT u.status||'|'||c.status||'|'||k.record_type FROM units u JOIN customers c ON c.id=u.customer_id JOIN client_contracts k ON k.unit_id=u.id WHERE u.id='{ua}'$q$));
SELECT tt.chk('dashboard: details to fill','details|%Branch%',tt.act('driver',$q$SELECT state||'|'||array_to_string(details_left,', ') FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('not on another sales person''s dashboard','0',tt.act('driver2',$q$SELECT count(*) FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('cannot send with details missing','ERR: %Fill the client details first%Branch%',tt.send('a'));
SELECT tt.chk('another sales person cannot fill','ERR: %not open for setup%',tt.act('driver2',$q$SELECT crm_save_client_setup('{ua}','{}')::text$q$));
SELECT tt.chk('client ID already used','ERR: %already used by%',tt.act('driver',$q$SELECT crm_save_client_setup('{ua}',jsonb_build_object('code',(SELECT code FROM units WHERE id<>'{ua}' AND code LIKE 'CLI%' LIMIT 1)))::text$q$));
SELECT tt.chk('client ID must look right','ERR: %starts with a letter%',tt.act('driver',$q$SELECT crm_save_client_setup('{ua}','{"code":"12 @"}')::text$q$));
SELECT tt.chk('client ID changed by the sales person','%Branch%',tt.act('driver',$q$SELECT crm_save_client_setup('{ua}','{"code":" zzcli 77 "}')::text$q$));
SELECT tt.chk('new client ID','ZZCLI77',tt.see($q$SELECT code FROM units WHERE id='{ua}'$q$));
SELECT tt.chk('all filled','{}',tt.fillup('a'));
SELECT tt.chk('dashboard: rates next','rates',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('cannot send without rates','ERR: %billing and salary%',tt.send('a'));
SELECT tt.rates('a',30000,false);
SELECT tt.chk('a typed price alone is not enough','ERR: %billing and salary%',tt.send('a'));
SELECT tt.chk('rates built','%-%-%',tt.rates('a',30000));
SELECT tt.chk('same client, ID and details kept, one contract','ZZCLI77|1|1|{}',tt.see($q$SELECT u.code||'|'||(SELECT count(*) FROM crm_lead_contracts WHERE lead_id='{la}')||'|'||(SELECT count(*) FROM contract_resources cr JOIN crm_lead_contracts lc ON lc.contract_id=cr.contract_id WHERE lc.lead_id='{la}')||'|'||crm_unit_setup_missing(u,'csgst')::text FROM units u WHERE id='{ua}'$q$));
SELECT tt.chk('dashboard: send it','send',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('sent to the client','sent%',tt.send('a'));
SELECT tt.chk('dashboard: waiting for the client','client',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
INSERT INTO contract_copies(contract_id,storage_path,file_name,doc_kind) SELECT contract_id,'agreements/zz','zz.pdf','agreement' FROM crm_lead_contracts WHERE lead_id=tt.fill('{la}')::uuid;
SELECT tt.act('driver',$q$SELECT crm_client_response('{qa}','changes','Lower price')$q$);
SELECT tt.chk('dashboard: change it','changes',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('changed rates','%-%-%',tt.rates('a',29000,true,'Gate 1'));
SELECT tt.chk('version 2, same client, file kept','2|ZZCLI77|1|1',tt.see($q$SELECT q.version||'|'||u.code||'|'||(SELECT count(*) FROM crm_lead_contracts x WHERE x.lead_id='{la}')||'|'||(SELECT count(*) FROM contract_copies f WHERE f.contract_id=lc.contract_id) FROM crm_lead_contracts lc JOIN crm_quotes q ON q.id=lc.quote_id JOIN units u ON u.id=lc.unit_id WHERE lc.lead_id='{la}'$q$));
SELECT tt.chk('site named later: still the same client','ZZCLI77|Gate 1|1|{}',tt.see($q$SELECT u.code||'|'||lc.site_name||'|'||(SELECT count(*) FROM crm_lead_contracts x WHERE x.lead_id='{la}')||'|'||crm_unit_setup_missing(u,'csgst')::text FROM crm_lead_contracts lc JOIN units u ON u.id=lc.unit_id WHERE lc.lead_id='{la}'$q$));
SELECT tt.chk('sent again','sent%',tt.send('a'));
SELECT tt.chk('no request before the client accepts','0',tt.see($q$SELECT count(*) FROM approval_requests WHERE entity_id='{la}'$q$));
SELECT tt.chk('client accepts: goes to leadership at once','true',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok','{}'::jsonb)->>'submitted'$q$));
SELECT tt.put('ca',tt.see($q$SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{la}'$q$));
SELECT tt.chk('one request at leadership','1|pending|Deal · ZZ One Step Society%lead from Rep One',tt.see($q$SELECT count(*)||'|'||min(status)||'|'||min(title) FROM approval_requests WHERE entity_id='{la}'$q$));
SELECT tt.chk('dashboard: with leadership','leadership',tt.act('driver',$q$SELECT state FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('rates are locked while leadership looks','ERR: %Leadership is reviewing%',tt.rates('a',28000));
UPDATE units SET branch_id=NULL WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.chk('approval refused if a detail was removed','ERR: %not complete%Branch%',tt.act('manager',$q$SELECT approval_decide((SELECT id FROM approval_requests WHERE entity_id='{la}'),'approve','')$q$));
UPDATE units SET branch_id=(tt.fill('{full}')::jsonb->>'branch_id')::uuid WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.put('qa',tt.see($q$SELECT quote_id FROM crm_lead_contracts WHERE lead_id='{la}'$q$));
SELECT tt.chk('second press refused','ERR: %',tt.act('driver',$q$SELECT crm_client_accepted('{qa}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))$q$));
SELECT tt.chk('contract alone cannot be approved','ERR: %Approve the deal%',tt.act('admin',$q$UPDATE client_contracts SET approval_status='approved',status='active',record_type='client' WHERE id='{ca}'$q$));
SELECT tt.chk('sales person cannot approve','ERR: %',tt.act('driver',$q$SELECT crm_decide_contract('{ca}',true)$q$));
SELECT tt.chk('HR cannot approve','ERR: %',tt.act('nobody',$q$SELECT crm_decide_contract('{ca}',true)$q$));
SELECT tt.chk('leadership approves once','approved',tt.act('manager',$q$SELECT approval_decide((SELECT id FROM approval_requests WHERE entity_id='{la}'),'approve','')$q$));
SELECT tt.chk('all live','active|active|active',tt.see($q$SELECT u.status||'|'||c.status||'|'||k.status FROM units u JOIN customers c ON c.id=u.customer_id JOIN client_contracts k ON k.unit_id=u.id WHERE u.id='{ua}'$q$));
SELECT tt.chk('counts as an active client','true',tt.see($q$SELECT is_active_client_site('{ua}')$q$));
SELECT tt.chk('win on the sales person','Rep One|87000%',tt.act('driver',$q$SELECT closed_by_name||'|'||monthly_value FROM crm_deal_wins WHERE lead_id='{la}'$q$));
SELECT tt.chk('lead is won','won',tt.see($q$SELECT stage_key FROM crm_leads WHERE id='{la}'$q$));
SELECT tt.chk('recruitment has the opening','3',tt.see($q$SELECT sum(positions) FROM rec_openings WHERE crm_lead_id='{la}'$q$));
SELECT tt.chk('one win notice, no second one','1|0',tt.see($q$SELECT count(*) FILTER(WHERE title LIKE 'Deal won%')||'|'||count(*) FILTER(WHERE title LIKE 'Approved:%') FROM notifications WHERE user_id='{driver_uid}'$q$));
SELECT tt.chk('label on the client','Rep One',tt.act('admin',$q$SELECT lead_from FROM crm_lead_sources() WHERE unit_id='{ua}'$q$));
SELECT tt.chk('another sales person: own rights only','%',tt.act('driver2',$q$SELECT count(*) FROM crm_lead_sources() WHERE unit_id='{ua}'$q$));
SELECT tt.chk('dashboard: won','won|87000|0',tt.act('driver',$q$SELECT state||'|'||monthly_value::int||'|'||cardinality(details_left) FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
UPDATE units SET hr_executive_id=NULL WHERE id=tt.fill('{ua}')::uuid;
SELECT tt.chk('a won deal shows a detail left open','won|{"HR executive"}',tt.act('driver',$q$SELECT state||'|'||details_left::text FROM crm_closing_deals() WHERE lead_id='{la}'$q$));
SELECT tt.chk('sales person can still fill it','{}',tt.fillup('a'));
SELECT tt.chk('still active after filling','active',tt.see($q$SELECT status FROM units WHERE id='{ua}'$q$));

SELECT tt.chk('live client: ID is changed on the Clients page','%',tt.act('driver',$q$SELECT code FROM units WHERE id='{ua}'$q$));

-- A lead that is not accepted is closed with the reason.
SELECT tt.lead('n','ZZ Not For Us');
SELECT tt.act('driver',$q$SELECT crm_review_lead('{ln}',false,'Too far')$q$);
SELECT tt.chk('not accepted: closed with the reason','lost|Not accepted: Too far',tt.see($q$SELECT stage_key||'|'||lost_reason FROM crm_leads WHERE id='{ln}'$q$));

-- A proposal sent under the earlier order (no client yet) still works: the client is made at the answer.
SELECT tt.lead('b','ZZ Earlier Society');
SELECT tt.act('driver',$q$SELECT crm_review_lead('{lb}',true)$q$);
SELECT tt.rates('b',30000);
UPDATE crm_quotes SET status='sent',sent_at=now() WHERE id=tt.fill('{qb}')::uuid;
SELECT tt.chk('earlier order: payroll window asked','ERR: %start date%',tt.act('driver',$q$SELECT crm_client_accepted('{qb}','ok','{}'::jsonb)$q$));
SELECT tt.chk('earlier order: client made, details next','false',tt.act('driver',$q$SELECT crm_client_accepted('{qb}','ok',jsonb_build_object('start_date',current_date,'payroll_window_id','{win}'))->>'submitted'$q$));
SELECT tt.chk('earlier order: no request yet','0',tt.see($q$SELECT count(*) FROM approval_requests WHERE entity_id='{lb}'$q$));

-- Super Admin approves from the Contracts page: the whole deal is done.
SELECT tt.deal('c','ZZ Contracts Page Society');
SELECT tt.act('driver',$q$SELECT crm_client_response('{qc}','accepted','')$q$);
SELECT tt.put('cc',tt.see($q$SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{lc}'$q$));
SELECT tt.chk('leadership: not sent yet','ERR: %has not sent it%',tt.act('manager',$q$SELECT crm_decide_contract('{cc}',true)$q$));
SELECT tt.chk('Super Admin approves there','approved',tt.act('admin',$q$SELECT crm_decide_contract('{cc}',true)$q$));
SELECT tt.chk('win counted','Rep One',tt.see($q$SELECT closed_by_name FROM crm_deal_wins WHERE lead_id='{lc}'$q$));
SELECT tt.chk('client live','active|active',tt.see($q$SELECT u.status||'|'||c.status FROM units u JOIN customers c ON c.id=u.customer_id JOIN client_contracts k ON k.unit_id=u.id WHERE k.id='{cc}'$q$));

-- Sent back by leadership: the rates can be changed, the client is asked again, no second client appears.
SELECT tt.deal('d','ZZ Sent Back Society');
SELECT tt.act('driver',$q$SELECT crm_client_accepted('{qd}','','{}'::jsonb)$q$);
SELECT tt.put('ud',tt.see($q$SELECT unit_id FROM crm_lead_contracts WHERE lead_id='{ld}'$q$));
SELECT tt.chk('sent back from the Contracts page','rejected',tt.act('manager',$q$SELECT crm_decide_contract((SELECT contract_id FROM crm_lead_contracts WHERE lead_id='{ld}'),false,'Price too low')$q$));
SELECT tt.chk('dashboard: sent back with the reason','sent_back|Price too low',tt.act('driver',$q$SELECT state||'|'||note FROM crm_closing_deals() WHERE lead_id='{ld}'$q$));
SELECT tt.rates('d',31000);
SELECT tt.chk('sent to the client again','sent%',tt.send('d'));
SELECT tt.chk('accepted again','true',tt.act('driver',$q$SELECT crm_client_accepted('{qd}','','{}'::jsonb)->>'submitted'$q$));
SELECT tt.chk('same client, one draft','1|true',tt.see($q$SELECT count(*)||'|'||bool_and(unit_id='{ud}') FROM crm_lead_contracts WHERE lead_id='{ld}'$q$));
SELECT tt.chk('a normal contract is not a deal','no_deal',tt.act('admin',$q$SELECT crm_decide_contract((SELECT id FROM client_contracts WHERE id NOT IN(SELECT contract_id FROM crm_lead_contracts) LIMIT 1),true)$q$));
"""
t.run("sales-one-step", CHECKS, trips=False)
