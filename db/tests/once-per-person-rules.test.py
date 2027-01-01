"""LWF once per person, uniform exchange difference, rehire as a new record. LOCAL test database only, rolled back."""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE candidates SET role_key='operations_manager' WHERE id=tt.fill('{manager}')::uuid;
DO $$ DECLARE i uuid; u1 uuid; u2 uuid; c1 uuid; c2 uuid; d uuid := (SELECT id FROM designations WHERE name='Security Guard' LIMIT 1); cat uuid; cust uuid := (SELECT id FROM customers LIMIT 1);
  s jsonb := '{"deductions":[{"name":"EE LWF - MH","amount":25}],"employer_contributions":[{"name":"ER LWF - MH","amount":75}]}'; BEGIN
  PERFORM tt.put('sg',d::text);
  INSERT INTO units(name,code,customer_id,status,uniform_included) VALUES('QA Site One','QAT1',cust,'active',false) RETURNING id INTO u1; PERFORM tt.put('u1',u1::text);
  INSERT INTO units(name,code,customer_id,status,uniform_included) VALUES('QA Site Two','QAT2',cust,'active',true) RETURNING id INTO u2; PERFORM tt.put('u2',u2::text);
  INSERT INTO client_contracts(contract_code,unit_id,record_type,status,start_date,end_date) VALUES('QATC1',u1,'client','active','2026-01-01','2027-12-31') RETURNING id INTO c1;
  INSERT INTO client_contracts(contract_code,unit_id,record_type,status,start_date,end_date) VALUES('QATC2',u2,'client','active','2026-01-01','2027-12-31') RETURNING id INTO c2;
  INSERT INTO contract_resources(contract_id,designation_id,shift_hours,quantity,salary_structure) VALUES(c1,d,8,1,s),(c2,d,8,1,s);
  INSERT INTO candidates(full_name,mobile,employee_code,aadhaar_number,status,is_enabled,role_key,unit_id,designation_id,reports_to,preferred_joining_date) VALUES('Two Site Guard','7311100031','990031','100020003031','active',true,'guard',u1,d,tt.fill('{fo}')::uuid,'2026-01-01') RETURNING id INTO i; PERFORM tt.put('g',i::text);
  INSERT INTO attendance_entries(unit_id,candidate_id,entry_date,code,designation_id,shift_hours) SELECT u1,i,x::date,'P',d,8 FROM generate_series('2026-12-01'::date,'2026-12-09','1 day') x;
  INSERT INTO attendance_entries(unit_id,candidate_id,entry_date,code,designation_id,shift_hours) SELECT u2,i,x::date,'P',d,8 FROM generate_series('2026-12-10'::date,'2026-12-30','1 day') x;
  INSERT INTO inv_item_categories(name) VALUES('QA Clothes') RETURNING id INTO cat;
  INSERT INTO inv_items(name,item_code,category_id,standard_issue_price) VALUES('QA Shirt','QA-1',cat,400) RETURNING id INTO i; PERFORM tt.put('shirt',i::text);
  INSERT INTO inv_items(name,item_code,category_id,standard_issue_price) VALUES('QA Jacket','QA-2',cat,650) RETURNING id INTO i; PERFORM tt.put('jacket',i::text);
  INSERT INTO inv_items(name,item_code,category_id,standard_issue_price) VALUES('QA Cap','QA-3',cat,150) RETURNING id INTO i; PERFORM tt.put('cap',i::text);
  INSERT INTO inv_items(name,item_code,category_id,standard_issue_price) SELECT 'QA Torch','QA-4',NULL,300 RETURNING id INTO i; PERFORM tt.put('torch',i::text);
END $$;
SET LOCAL session_replication_role = origin;

-- LWF: one client takes each share.
SELECT tt.chk('the client with most duties takes LWF','QAT2|QAT2',tt.act('admin',$q$SELECT (SELECT code FROM units WHERE id=ee_unit)||'|'||(SELECT code FROM units WHERE id=er_unit) FROM lwf_month_sites(ARRAY['{g}'::uuid],'2026-12-15')$q$));
SET LOCAL session_replication_role = replica;
INSERT INTO deductions(candidate_id,unit_id,deduction_type_id,calculation_type,deduction_name,amount,deduction_date,status,source_kind) VALUES(tt.fill('{g}')::uuid,tt.fill('{u1}')::uuid,(SELECT id FROM deduction_types LIMIT 1),'lumpsum','Employee LWF',25,'2026-12-01','active','');
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a typed LWF entry stays where it was typed','QAT1|QAT2',tt.act('admin',$q$SELECT (SELECT code FROM units WHERE id=ee_unit)||'|'||(SELECT code FROM units WHERE id=er_unit) FROM lwf_month_sites(ARRAY['{g}'::uuid],'2026-12-01')$q$));
SELECT tt.chk('somebody at one client only is not in the list','0',tt.act('admin',$q$SELECT count(*) FROM lwf_month_sites(ARRAY['{fo}'::uuid],'2026-12-01')$q$));

SELECT tt.chk('a guard or field person cannot ask','ERR: Not allowed',tt.act('driver',$q$SELECT count(*) FROM lwf_month_sites(ARRAY['{g}'::uuid],'2026-12-01')$q$));

-- Uniform: a hand-over as the office does it.
CREATE FUNCTION tt.hand(_give jsonb, _back jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE b uuid := gen_random_uuid(); i uuid; x jsonb; BEGIN
  IF jsonb_array_length(_back) > 0 THEN
    INSERT INTO inv_issuances(issuance_type,issuance_number,source_type,source_id,destination_type,destination_id,status,kind,batch_id) VALUES('guard_to_fo','QAR'||left(b::text,8),'guard',tt.fill('{g}')::uuid,'field_officer',tt.fill('{fo}')::uuid,'issued','return',b) RETURNING id INTO i;
    FOR x IN SELECT * FROM jsonb_array_elements(_back) LOOP INSERT INTO inv_issuance_lines(issuance_id,item_id,size_value,qty,return_reason) VALUES(i,(x->>'item_id')::uuid,x->>'size_value',(x->>'qty')::numeric,x->>'reason'); END LOOP;
    UPDATE inv_issuances SET status='completed',ack_otp_verified=true,acknowledged_at=clock_timestamp() WHERE id=i;
  END IF;
  IF jsonb_array_length(_give) > 0 THEN
    INSERT INTO inv_issuances(issuance_type,issuance_number,source_type,source_id,destination_type,destination_id,status,kind,batch_id) VALUES('fo_to_guard','QAI'||left(b::text,8),'field_officer',tt.fill('{fo}')::uuid,'guard',tt.fill('{g}')::uuid,'issued','issue',b) RETURNING id INTO i;
    FOR x IN SELECT * FROM jsonb_array_elements(_give) LOOP INSERT INTO inv_issuance_lines(issuance_id,item_id,size_value,qty) VALUES(i,(x->>'item_id')::uuid,x->>'size_value',(x->>'qty')::numeric); END LOOP;
    UPDATE inv_issuances SET status='completed',ack_otp_verified=true,acknowledged_at=clock_timestamp() WHERE id=i;
    RETURN coalesce((SELECT string_agg(trim_scale(amount)::text,',' ORDER BY amount) FROM deductions WHERE source_kind='issuance' AND source_ref LIKE i::text||':%'),'none');
  END IF;
  RETURN 'back';
END $$;
CREATE FUNCTION tt.ln(_item text,_size text,_qty int,_reason text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('item_id',tt.fill('{'||_item||'}'),'size_value',_size,'qty',_qty,'reason',_reason))) $$;
SELECT tt.chk('first shirts are charged in full','800',tt.hand(tt.ln('shirt','40',2),'[]'));
SELECT tt.chk('screen: same shirt, other size costs nothing','%"pays": 0.00%',tt.act('admin',$q$SELECT inv_exchange_preview('{g}','[{"item_id":"{shirt}","size_value":"42","qty":1}]','[{"item_id":"{shirt}","size_value":"40","qty":1,"reason":"size_small"}]')$q$));
SELECT tt.chk('same shirt, other size: no charge','none',tt.hand(tt.ln('shirt','42',1),tt.ln('shirt','40',1,'size_small')));
SELECT tt.chk('screen: dearer piece shows only the extra amount','%"pays": 250.00%',tt.act('admin',$q$SELECT inv_exchange_preview('{g}','[{"item_id":"{jacket}","size_value":"42","qty":1}]','[{"item_id":"{shirt}","size_value":"42","qty":1,"reason":"torn"}]')$q$));
SELECT tt.chk('torn shirt for a dearer jacket: only the extra amount','250',tt.hand(tt.ln('jacket','42',1),tt.ln('shirt','42',1,'torn')));
SELECT tt.chk('the charge explains itself','%Exchange: 1 × QA Shirt given back, ₹400 taken off%',tt.see($q$SELECT description FROM deductions WHERE candidate_id='{g}' AND deduction_name='QA Jacket'$q$));
SELECT tt.chk('a cheaper piece is free and nothing is paid out','none',tt.hand(tt.ln('cap','',1),tt.ln('jacket','42',1,'defective')));
SELECT tt.chk('a lost piece gives no credit','400',tt.hand(tt.ln('shirt','40',1),tt.ln('shirt','40',1,'missing')));
SELECT tt.chk('given back today','back',tt.hand('[]',tt.ln('shirt','40',1,'size_large')));
SELECT tt.chk('new one on a later day: still no charge','none',tt.hand(tt.ln('shirt','38',1),'[]'));
SELECT tt.chk('the same credit is never used twice','400',tt.hand(tt.ln('shirt','38',1),'[]'));
SELECT tt.chk('two given, one back: one is charged','400',tt.hand(tt.ln('shirt','44',2),tt.ln('shirt','38',1,'size_small')));
SELECT tt.chk('a torch is another kind: no credit from a shirt','300',tt.hand(tt.ln('torch','',1),tt.ln('shirt','44',1,'torn')));
SELECT tt.chk('a guard of another area cannot be looked up','ERR: %not in your area%',tt.act('nobody',$q$SELECT inv_exchange_preview('{driver}','[]','[]')$q$));
UPDATE candidates SET unit_id=tt.fill('{u2}')::uuid WHERE id=tt.fill('{g}')::uuid;
SELECT tt.chk('client includes uniform: nothing is charged','none',tt.hand(tt.ln('shirt','46',3),'[]'));

-- Rehire: a new record.
SET LOCAL session_replication_role = replica;
DO $$ DECLARE i uuid; BEGIN
  INSERT INTO candidates(full_name,mobile,employee_code,aadhaar_number,status,is_enabled,role_key,unit_id,designation_id,reports_to,preferred_joining_date,offboarded_at,offboarding_details,bank_account_number,bank_ifsc,documents,pages_employee_id,assigned_asset_ids)
  VALUES('Came Back','7311100041','990041','100020003041','inactive',false,'guard',tt.fill('{u1}')::uuid,tt.fill('{sg}')::uuid,tt.fill('{fo}')::uuid,'2025-03-01','2026-01-31','{"date_of_last_working":"2026-01-30","reason_text":"Resignation"}','123456789012','SBIN0001234','[{"name":"Aadhaar"}]',777001,ARRAY[gen_random_uuid()]) RETURNING id INTO i; PERFORM tt.put('old',i::text);
  INSERT INTO rehire_requests(workflow_key,previous_candidate_id,requested_by,requested_by_candidate_id,status,current_step_order,unit_id,role_key,designation_id,joining_date,reports_to_candidate_id,bank_choice,full_name,aadhaar_number,mobile)
  VALUES('rehire',i,tt.fill('{fo_uid}')::uuid,tt.fill('{fo}')::uuid,'pending',(SELECT max(s.step_order) FROM workflow_steps s JOIN workflow_definitions d ON d.id=s.workflow_id WHERE d.key='rehire' AND s.is_active),tt.fill('{u2}')::uuid,'guard',tt.fill('{sg}')::uuid,'2027-01-05',tt.fill('{fo}')::uuid,'same','Came Back','100020003041','7311100041') RETURNING id INTO i; PERFORM tt.put('rq',i::text);
END $$;
SET LOCAL session_replication_role = origin;
SELECT tt.put('before',tt.see($q$SELECT md5(to_jsonb(c)::text) FROM candidates c WHERE id='{old}'$q$));
SELECT tt.chk('old details: ID, site, officer, dates, reason','990041|%QA Site One|Test fo|2025-03-01|2026-01-30|Resignation',tt.act('fo',$q$SELECT concat_ws('|',d->>'employee_code',d->>'site',d->>'field_officer',d->>'joined_on',d->>'left_on',d->>'reason') FROM rehire_old_details('{old}') d$q$));
SELECT tt.chk('the asker cannot finish it','ERR: %current approver%',tt.act('fo',$q$SELECT rehire_enable('{rq}')$q$));
SELECT tt.chk('the last step finishes it','%"employee_code": "%',tt.act('admin',$q$SELECT rehire_enable('{rq}','ok')$q$));
SELECT tt.put('new',tt.see($q$SELECT new_candidate_id FROM rehire_requests WHERE id='{rq}'$q$));
SELECT tt.chk('the old record is exactly as it was',tt.fill('{before}'),tt.see($q$SELECT md5(to_jsonb(c)::text) FROM candidates c WHERE id='{old}'$q$));
SELECT tt.chk('new record: working, new site, new date, same field officer','active|t|QAT2|2027-01-05|Test fo|guard',tt.see($q$SELECT concat_ws('|',c.status,c.is_enabled,u.code,c.preferred_joining_date,f.full_name,c.role_key) FROM candidates c JOIN units u ON u.id=c.unit_id JOIN candidates f ON f.id=c.reports_to WHERE c.id='{new}'$q$));
SELECT tt.chk('new numeric ID','true',tt.see($q$SELECT (employee_code ~ '^\d+$' AND employee_code<>'990041')::text FROM candidates WHERE id='{new}'$q$));
SELECT tt.chk('personal details came along, old job details did not','7311100041|100020003041|123456789012|1|no pages|0|{}',tt.see($q$SELECT concat_ws('|',mobile,aadhaar_number,bank_account_number,jsonb_array_length(documents),coalesce(pages_employee_id::text,'no pages'),cardinality(assigned_asset_ids),offboarding_details) FROM candidates WHERE id='{new}'$q$));
SELECT tt.chk('one posting, at the new site','1|QAT2',tt.see($q$SELECT count(*)||'|'||max(u.code) FROM candidate_units x JOIN units u ON u.id=x.unit_id WHERE candidate_id='{new}'$q$));
SELECT tt.chk('pressing twice makes no second record','%"already": true%',tt.act('admin',$q$SELECT rehire_enable('{rq}')$q$));
SELECT tt.chk('both records are linked','earlier 990041',tt.act('admin',$q$SELECT (l->0->>'kind')||' '||(l->0->>'employee_code') FROM employee_rehire_links('{new}') l$q$));
SELECT tt.chk('login goes to the new record','true',tt.see($q$SELECT can_phone_login('7311100041')$q$));
SELECT tt.chk('field officers of the new site come first','ok',tt.act('fo',$q$SELECT CASE WHEN count(*)>0 THEN 'ok' END FROM rehire_field_officers('{u2}')$q$));
"""
t.run("once-per-person-rules", CHECKS, trips=False)
