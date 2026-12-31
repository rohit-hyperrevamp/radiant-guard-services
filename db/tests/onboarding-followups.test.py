"""Aadhaar not verified (with a reason) and a rehired person's bank account, in the pending documents. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/onboarding-followups.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
SELECT tt.put('u'||n,id::text) FROM (SELECT id,row_number() OVER (ORDER BY id) n FROM units WHERE status='active' LIMIT 2) x;
SELECT tt.put('g',gen_random_uuid()::text), tt.put('old',gen_random_uuid()::text);
INSERT INTO candidates(id,full_name,employee_code,mobile,status,is_enabled,unit_id,non_billable,preferred_joining_date) VALUES (tt.fill('{g}')::uuid,'Test Guard','TTG1','8000000991','active',true,tt.fill('{u1}')::uuid,false,'2025-01-01');
INSERT INTO candidates(id,full_name,employee_code,mobile,status,is_enabled,unit_id,non_billable,bank_account_number,bank_ifsc,bank_name,preferred_joining_date) VALUES (tt.fill('{old}')::uuid,'Test Old','TTG2','8000000992','inactive',false,tt.fill('{u1}')::uuid,false,'000011112222','TEST0000001','Old Bank','2025-01-01');
DELETE FROM field_officer_scope WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO field_officer_scope(candidate_id,unit_id) VALUES (tt.fill('{fo}')::uuid,tt.fill('{u1}')::uuid);
SET LOCAL session_replication_role = origin;
UPDATE employee_document_policies SET deadline_days=7 WHERE purpose='recheck';
CREATE FUNCTION tt.pend(who text) RETURNS text LANGUAGE sql AS $x$ SELECT coalesce(string_agg(array_to_string(missing||missing_details,'+')||'@'||(due-(now() AT TIME ZONE 'Asia/Kolkata')::date),',' ORDER BY 1),'none')
  FROM (SELECT * FROM _document_followup_pending_rows(tt.fill('{'||who||'}')::uuid)) p WHERE purpose='recheck' $x$;
CREATE FUNCTION tt.rows(who text, cand text) RETURNS text LANGUAGE sql AS $x$ SELECT tt.act(who, format($q$SELECT coalesce(string_agg(kind||':'||reason,','),'none') FROM employee_recheck_list('{%s}')$q$, cand)) $x$;

SELECT tt.chk('nothing asked','none',tt.pend('g'));
UPDATE candidates SET other_info=coalesce(other_info,'{}')||'{"aadhaar_unverified":{"reason":"OTP not received"}}' WHERE id=tt.fill('{g}')::uuid;
SELECT tt.chk('reason gives a pending item, 7 days','aadhaar_verification@7',tt.pend('g'));
SELECT tt.chk('admin sees the reason','aadhaar:OTP not received',tt.rows('admin','g'));
SELECT tt.chk('site officer sees it','aadhaar:OTP not received',tt.rows('fo','g'));
SELECT tt.chk('a driver does not','none',tt.rows('driver','g'));
SELECT tt.chk('table is closed','ERR: permission denied%',tt.act('admin','SELECT count(*) FROM employee_rechecks'));
UPDATE employee_document_policies SET deadline_days=3 WHERE purpose='recheck';
SELECT tt.chk('days can be changed','aadhaar_verification@3',tt.pend('g'));
UPDATE employee_document_policies SET deadline_days=7 WHERE purpose='recheck';
UPDATE candidates SET other_info=other_info||'{"digilocker_verified":true}' WHERE id=tt.fill('{g}')::uuid;
SELECT tt.chk('verified: gone by itself','none',tt.pend('g'));

SELECT tt.chk('old details: last 4 only','%"bank_last4": "2222"%',tt.act('admin',$q$SELECT rehire_old_details('{old}')$q$));
SELECT tt.chk('old details never carry the number','0',tt.act('admin',$q$SELECT (rehire_old_details('{old}')::text LIKE '%000011112222%')::int$q$));
SELECT tt.chk('a driver cannot read them','ERR: Not allowed',tt.act('driver',$q$SELECT rehire_old_details('{old}')$q$));

CREATE FUNCTION tt.rh(more text) RETURNS text LANGUAGE plpgsql AS $x$ DECLARE i uuid; BEGIN
  INSERT INTO rehire_requests(previous_candidate_id,aadhaar_number,full_name,unit_id,bank_choice,bank_account_number,bank_ifsc,bank_account_holder,bank_proof_url,bank_reason)
  SELECT tt.fill('{old}')::uuid,'999900001111','Test Old',tt.fill('{u1}')::uuid,j->>'c',j->>'a',j->>'i',j->>'h',j->>'p',j->>'r' FROM (SELECT more::jsonb j) x RETURNING id INTO i; PERFORM tt.put('r',i::text); RETURN 'ok';
  EXCEPTION WHEN check_violation THEN RETURN 'ERR: '||SQLERRM; END $x$;
SET LOCAL session_replication_role = replica; ALTER TABLE rehire_requests ENABLE ALWAYS TRIGGER a1_rehire_requests_bank; ALTER TABLE rehire_requests ENABLE ALWAYS TRIGGER zz_rehire_bank_apply;
SELECT tt.chk('new account needs the photo','ERR: Attach the passbook%',tt.rh('{"c":"new","a":"3333 4444 55","i":"test0000002","h":"Test Old"}'));
SELECT tt.chk('later needs a reason','ERR: Say why%',tt.rh('{"c":"later","r":" "}'));
SELECT tt.chk('later','ok',tt.rh('{"c":"later","r":"Old account blocked"}'));
UPDATE candidates SET status='active',is_enabled=true WHERE id=tt.fill('{old}')::uuid;
SELECT tt.chk('nothing before approval','none',tt.pend('old'));
UPDATE rehire_requests SET status='completed' WHERE id=tt.fill('{r}')::uuid;
SELECT tt.chk('bank asked, 7 days','bank+bank_account+bank_ifsc@7',tt.pend('old'));
SELECT tt.chk('officer sees why','bank:Old account blocked',tt.rows('fo','old'));
SELECT tt.chk('old account kept','000011112222',tt.see($q$SELECT bank_account_number FROM candidates WHERE id='{old}'$q$));
UPDATE candidates SET bank_account_number='777788889999' WHERE id=tt.fill('{old}')::uuid;
SELECT tt.chk('number in, passbook left','bank@7',tt.pend('old'));
SELECT tt.chk('new account','ok',tt.rh('{"c":"new","a":"3333 4444 55","i":"test0000002","h":"Test Old","p":"rehire/x.jpg"}'));
UPDATE rehire_requests SET status='completed' WHERE id=tt.fill('{r}')::uuid;
SELECT tt.chk('new account on the record','3333444455|TEST0000002',tt.see($q$SELECT bank_account_number||'|'||bank_ifsc FROM candidates WHERE id='{old}'$q$));
SELECT tt.chk('and nothing pending','none',tt.pend('old'));
SET LOCAL session_replication_role = origin;
"""

t.run("onboarding-followups", CHECKS, trips=False)
