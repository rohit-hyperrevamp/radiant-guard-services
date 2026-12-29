"""Compliance order: payroll processed -> summaries -> government files -> client files; edits, checked, sent. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/compliance-payroll-first.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='payroll' WHERE id=tt.fill('{viewer}')::uuid;
UPDATE candidates SET role_key='leadership' WHERE id=tt.fill('{manager}')::uuid;
-- driver may only look at Compliance; nobody has no access at all.
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{viewer}')::uuid,'payroll','',true,true),('employee',tt.fill('{driver}')::uuid,'compliance','',true,false),('employee',tt.fill('{driver}')::uuid,'payroll','',false,false),
 ('employee',tt.fill('{fo}')::uuid,'compliance','',false,false),('employee',tt.fill('{fo}')::uuid,'payroll','',false,false) ON CONFLICT DO NOTHING;
-- A clean month with two clients: one processed, one with attendance only.
DELETE FROM pages_payslip_archive; DELETE FROM payroll_runs WHERE period_end BETWEEN '2026-10-01' AND '2026-10-31'; DELETE FROM attendance_entries WHERE entry_date BETWEEN '2026-08-25' AND '2026-10-31';
DO $$ DECLARE a uuid; b uuid; BEGIN
 SELECT unit_id INTO a FROM client_contracts WHERE record_type='client' AND status='active' ORDER BY unit_id LIMIT 1;
 SELECT unit_id INTO b FROM client_contracts WHERE record_type='client' AND status='active' AND unit_id<>a ORDER BY unit_id LIMIT 1;
 PERFORM tt.put('a',a::text), tt.put('b',b::text);
 INSERT INTO payroll_runs(unit_id,period_start,period_end,payroll_status) VALUES (a,'2026-10-01','2026-10-31','processed'),(b,'2026-10-01','2026-10-31','open');
 INSERT INTO attendance_entries(unit_id,candidate_id,entry_date,code) VALUES (b,tt.fill('{fo}')::uuid,'2026-10-10','P');
END $$;
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.dl(_who text,_head text,_fmt text,_unit text DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
 SELECT tt.act(_who, format('INSERT INTO compliance_downloads(month,head,format,range_from,range_to,unit_id) VALUES (''2026-10-01'',%L,%L,''2026-10-01'',''2026-10-31'',%L) RETURNING head',_head,_fmt,tt.fill(_unit))) $f$;
CREATE FUNCTION tt.up(_who text,_head text,_kind text,_unit text DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
 SELECT tt.act(_who, format('INSERT INTO compliance_files(month,head,kind,unit_id,storage_path,file_name) VALUES (''2026-10-01'',%L,%L,%L,%L,''x.pdf'') RETURNING kind',_head,_kind,tt.fill(_unit),'2026-10/'||_head||'/'||gen_random_uuid()||'-x.pdf')) $f$;

SELECT tt.chk('one processed, one waiting','1 processed, 1 waiting',tt.act('viewer',$q$SELECT (b->>'approved')||' processed, '||(b->>'waiting')||' waiting' FROM compliance_month_board('2026-10-01') b$q$));
SELECT tt.chk('month is closed and says why','Payroll of 1 client is not approved%October 2026.',tt.act('viewer',$q$SELECT compliance_month_board('2026-10-01')->>'closed'$q$));
SELECT tt.chk('leadership sees the card','1',tt.act('manager',$q$SELECT compliance_month_board('2026-10-01')->>'waiting'$q$));
SELECT tt.chk('others do not','ERR: %access%',tt.act('fo',$q$SELECT compliance_month_board('2026-10-01')$q$));
SELECT tt.chk('PF summary refused','ERR: Payroll of 1 client%',tt.dl('viewer','pf','xlsx'));
SELECT tt.chk('ESIC summary refused','ERR: Payroll of 1 client%',tt.dl('viewer','esic','pdf'));
SELECT tt.chk('PT summary refused','ERR: Payroll of 1 client%',tt.dl('viewer','pt','pdf'));
SELECT tt.chk('Super Admin is refused as well','ERR: Payroll of 1 client%',tt.dl('admin','pf','xlsx'));
SELECT tt.chk('GST does not wait for payroll','gst',tt.dl('viewer','gst','xlsx'));
SELECT tt.chk('client without processed payroll is refused','ERR: %not approved%',tt.dl('viewer','client','pdf','{b}'));
SELECT tt.chk('processed client: one register may be made','client',tt.dl('viewer','client','pdf','{a}'));
SELECT tt.chk('processed client: full file waits for the government files','ERR: Upload the PF and ESIC files%',tt.dl('viewer','client','zip','{a}'));
SELECT tt.chk('government file needs its summary first','ERR: Download the PF summary%',tt.up('viewer','pf','pf_challan'));

UPDATE payroll_runs SET payroll_status='processed' WHERE unit_id=tt.fill('{b}')::uuid AND period_end='2026-10-31';
SELECT tt.chk('all processed: open','(null)',tt.act('viewer',$q$SELECT compliance_month_board('2026-10-01')->>'closed'$q$));
SELECT tt.chk('PF summary','pf',tt.dl('viewer','pf','xlsx'));
SELECT tt.chk('ESIC summary','esic',tt.dl('viewer','esic','xlsx'));
SELECT tt.chk('uploads','pf_challan pf_ecr esic_challan',tt.up('viewer','pf','pf_challan')||' '||tt.up('viewer','pf','pf_ecr')||' '||tt.up('viewer','esic','esic_challan'));
SELECT tt.chk('one is still missing','["esic_ecr"]',tt.act('viewer',$q$SELECT compliance_month_board('2026-10-01')->>'files_missing'$q$));
SELECT tt.chk('sent before generating is refused','ERR: %',tt.act('viewer',$q$SELECT compliance_client_mark('{b}','2026-10-01','sent','','Email','x')$q$));
SELECT tt.chk('last upload','esic_ecr',tt.up('viewer','esic','esic_ecr'));
SELECT tt.chk('full client file opens','client',tt.dl('viewer','client','zip','{a}'));
SELECT tt.chk('processing reopened: closed again','ERR: Payroll of 1 client%',(SELECT tt.dl('viewer','pf','pdf') FROM (SELECT tt.act('admin',$q$UPDATE payroll_runs SET payroll_status='open' WHERE unit_id='{b}' AND period_end='2026-10-31' RETURNING 1$q$)) x));

-- Checked, edited, sent.
SELECT tt.chk('checked','%',tt.act('viewer',$q$SELECT compliance_client_mark('{a}','2026-10-01','check','2|10|9|50','','')$q$));
SELECT tt.chk('board counts it','1',tt.act('viewer',$q$SELECT compliance_month_board('2026-10-01')->>'checked'$q$));
SELECT tt.chk('an edit is saved','fines',tt.act('viewer',$q$INSERT INTO compliance_register_edits(unit_id,month,doc,edits) VALUES ('{a}','2026-10-01','fines','{"head":{"work":"x"}}') RETURNING doc$q$));
SELECT tt.chk('and it has to be checked again','0',tt.act('viewer',$q$SELECT compliance_month_board('2026-10-01')->>'checked'$q$));
SELECT tt.chk('sent','%',tt.act('viewer',$q$SELECT compliance_client_mark('{a}','2026-10-01','sent','','Email','Client HR')$q$));
SELECT tt.chk('sent is counted','1',tt.act('manager',$q$SELECT compliance_month_board('2026-10-01')->>'sent'$q$));
SELECT tt.chk('status cannot be typed directly','ERR: %',tt.act('viewer',$q$UPDATE compliance_client_status SET sent_at=now() RETURNING 1$q$));
SELECT tt.chk('viewer only: cannot edit','ERR: %',tt.act('driver',$q$INSERT INTO compliance_register_edits(unit_id,month,doc,edits) VALUES ('{a}','2026-10-01','damage','{}') RETURNING doc$q$));
SELECT tt.chk('viewer only: cannot mark as sent','ERR: %',tt.act('driver',$q$SELECT compliance_client_mark('{b}','2026-10-01','check','','','')$q$));
SELECT tt.chk('client paper','client_payment',tt.up('viewer','client','client_payment','{a}'));
SELECT tt.chk('client paper needs its client','ERR: %',tt.up('viewer','client','client_payment'));
SELECT tt.chk('only an admin changes the stamp','ERR: %',tt.act('viewer',$q$INSERT INTO compliance_stamp(storage_path) VALUES ('stamp/x.png') RETURNING 1$q$));
SELECT tt.chk('others see no files','0',tt.act('fo',$q$SELECT count(*) FROM compliance_files$q$));

-- Months paid in Pages stay open.
SET LOCAL session_replication_role = replica;
INSERT INTO pages_payslip_archive(source_paysheet_id,unit_id,period_year,period_month,period_start,period_end) VALUES (-1,tt.fill('{a}')::uuid,2026,8,'2026-08-01','2026-08-31');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('old month is open','true|(null)|[]',tt.act('viewer',$q$SELECT (b->>'old')||'|'||coalesce(b->>'closed','(null)')||'|'||(b->>'files_missing') FROM compliance_month_board('2026-08-01') b$q$));
SELECT tt.chk('running month is closed','%is not over yet%',tt.act('viewer',$q$SELECT compliance_month_board(date_trunc('month',now()+interval '1 month')::date)->>'closed'$q$));
"""

t.run("compliance payroll first", CHECKS, trips=False)
