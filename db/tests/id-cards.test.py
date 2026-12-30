"""ID cards to print: each recruiter's own side, what is missing, printed mark, one message a person. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/id-cards.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
DELETE FROM id_card_prints; DELETE FROM presence_check_pushes; DELETE FROM device_push_tokens;
UPDATE candidates SET role_key='hr', designation_id=NULL, department_id=(SELECT id FROM departments WHERE name='Recruitment') WHERE id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
UPDATE candidates SET department_id=(SELECT id FROM departments WHERE name='HR') WHERE id=tt.fill('{nobody}')::uuid;
DELETE FROM access_overrides WHERE module_key='recruitment' AND sub_module_key IN ('staff_hiring','field_hiring');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve)
 SELECT 'employee',p.id,o.module_key,o.sub_module_key,o.can_view,o.can_edit,o.can_delete,o.can_approve
 FROM access_overrides o, (VALUES (tt.fill('{driver}')::uuid),(tt.fill('{driver2}')::uuid)) p(id)
 WHERE o.scope_type='department' AND o.scope_id=(SELECT id FROM departments WHERE name='Recruitment') AND o.module_key IN ('recruitment','employees');
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{driver}')::uuid,'recruitment','staff_hiring',true,true),('employee',tt.fill('{driver2}')::uuid,'recruitment','field_hiring',true,true);
-- Six people: guard and office staff ready, guard without photo, guard waiting for approval, guard with a temporary ID, and an old employee.
UPDATE candidates SET preferred_joining_date='2020-01-01' WHERE status='active'; UPDATE candidates SET status='inactive' WHERE status IN ('approved','pending');
SELECT tt.put('m',(SELECT mobile FROM candidates WHERE id=tt.fill('{fo}')::uuid)); UPDATE candidates SET mobile='7199999999' WHERE id=tt.fill('{fo}')::uuid;
DO $$ DECLARE r record; i uuid; BEGIN
 FOR r IN SELECT * FROM (VALUES ('g','Card Guard','C1','active',false,true,'2026-12-10'),('s','Card Staff','C2','active',true,true,'2026-12-10'),('n','Card Nophoto','C3','active',false,false,'2026-12-10'),
   ('p','Card Waiting','','pending',false,true,'2026-12-10'),('t','Card Temporary','TEMP901','active',false,true,'2026-12-10'),('o','Card Oldtimer','C6','active',false,true,'2020-01-01')) v(k,nm,code,st,nb,ph,j) LOOP
  i := gen_random_uuid();
  INSERT INTO candidates SELECT (jsonb_populate_record(null::candidates, to_jsonb(c)||jsonb_build_object('id',i,'full_name',r.nm,'employee_code',coalesce(r.code,''),'candidate_code','CARD-'||r.k,'status',r.st,'non_billable',r.nb,'is_enabled',true,'is_disabled',false,
    'photo_url',CASE WHEN r.ph THEN 'https://x/p.jpg?token=1' ELSE '' END,'preferred_joining_date',r.j,'mobile',CASE r.k WHEN 'g' THEN tt.fill('{m}') ELSE '71000000'||ascii(r.k) END,'email',r.k||'@card.test','role_key','employee',
    'designation_id',(SELECT id FROM designations LIMIT 1)))).* FROM candidates c WHERE c.id=tt.fill('{fo}')::uuid;
  PERFORM tt.put('c_'||r.k,i::text);
 END LOOP; END $$;
INSERT INTO device_push_tokens SELECT (jsonb_populate_record(null::device_push_tokens, jsonb_build_object('id',gen_random_uuid(),'user_id',tt.fill('{fo_uid}'),'token','t','platform','android','created_at',now(),'updated_at',now(),'last_seen_at',now()))).*;
SET LOCAL session_replication_role = origin;

SELECT tt.chk('field recruiter: guard ready only','Card Guard',tt.act('driver2',$q$SELECT string_agg(r->>'full_name',',') FROM jsonb_array_elements(id_card_list('ready')->'rows') r$q$));
SELECT tt.chk('staff recruiter: office staff only','Card Staff',tt.act('driver',$q$SELECT string_agg(r->>'full_name',',') FROM jsonb_array_elements(id_card_list('ready')->'rows') r$q$));
SELECT tt.chk('HR without a side sees both','2',tt.act('nobody',$q$SELECT id_card_list('ready')->'counts'->>'ready'$q$));
SELECT tt.chk('what is missing is named','Card Nophoto:["photo"],Card Temporary:["employee_id"],Card Waiting:["approval"]',tt.act('driver2',$q$SELECT string_agg((r->>'full_name')||':'||(r->>'missing'),',' ORDER BY r->>'full_name') FROM jsonb_array_elements(id_card_list('waiting')->'rows') r$q$));
SELECT tt.chk('older employee comes up when searched','Card Oldtimer',tt.act('driver2',$q$SELECT string_agg(r->>'full_name',',') FROM jsonb_array_elements(id_card_list('ready',ARRAY['oldtimer','card'])->'rows') r$q$));
SELECT tt.chk('a guard cannot open the list','ERR: %',tt.act('fo',$q$SELECT id_card_list('ready')$q$));
SELECT tt.chk('a guard cannot mark printed','ERR: %',tt.act('fo',$q$SELECT id_card_mark_printed(ARRAY['{c_g}']::uuid[])$q$));
SELECT tt.chk('nobody writes the table directly','ERR: %',tt.act('admin',$q$INSERT INTO id_card_prints(candidate_id) VALUES('{c_g}')$q$));
SELECT tt.chk('other side is never marked','0',tt.act('driver',$q$SELECT id_card_mark_printed(ARRAY['{c_g}']::uuid[])->>'printed'$q$));
SELECT tt.chk('an unfinished card is never marked','0',tt.act('driver2',$q$SELECT id_card_mark_printed(ARRAY['{c_n}','{c_p}','{c_t}']::uuid[])->>'printed'$q$));
SELECT tt.chk('printed, told in the app and on the phone','{"told": 1, "phones": 1, "printed": 1}',tt.act('driver2',$q$SELECT id_card_mark_printed(ARRAY['{c_g}','{c_n}']::uuid[])$q$));
SELECT tt.chk('double click does nothing','0',tt.act('driver2',$q$SELECT id_card_mark_printed(ARRAY['{c_g}']::uuid[])->>'printed'$q$));
SELECT tt.chk('one message for the person','1|Your ID card is ready',tt.see($q$SELECT count(*)||'|'||min(title) FROM notifications WHERE user_id='{fo_uid}' AND type='own_id_card'$q$));
SELECT tt.chk('one phone message, no alarm','1|false',tt.see($q$SELECT count(*)||'|'||bool_or(alarm)::text FROM presence_check_pushes WHERE user_id='{fo_uid}'$q$));
SELECT tt.chk('it moves to Printed','0/1',tt.act('driver2',$q$SELECT (c->>'ready')||'/'||(c->>'printed') FROM (SELECT id_card_list('printed')->'counts' c) x$q$));
SELECT tt.chk('someone without a login: printed, nobody told','{"told": 0, "phones": 0, "printed": 1}',tt.act('driver',$q$SELECT id_card_mark_printed(ARRAY['{c_s}']::uuid[])$q$));
SET LOCAL session_replication_role = replica;
UPDATE candidates SET photo_url='https://x/p.jpg?token=2' WHERE id=tt.fill('{c_g}')::uuid;
SELECT tt.chk('a new link to the same photo is no change','1',tt.act('driver2',$q$SELECT id_card_list('printed')->'counts'->>'printed'$q$));
UPDATE candidates SET photo_url='https://x/new.jpg?token=2' WHERE id=tt.fill('{c_g}')::uuid;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('a new photo asks for a new print','true',tt.act('driver2',$q$SELECT id_card_list('ready')->'rows'->0->>'changed'$q$));
"""
t.run("id-cards", CHECKS, trips=False)
