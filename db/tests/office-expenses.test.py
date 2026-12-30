"""Office expenses: who may add and see, vendor remembered, order -> bill, notices, daily reminder. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/office-expenses.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
DELETE FROM office_expenses; DELETE FROM office_expense_vendors; DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes;
-- driver = the person who orders, manager = always informed and sees everything, driver2 = same team without the switch, viewer = no access but informed once.
DELETE FROM access_overrides WHERE module_key='office_expenses';
INSERT INTO access_overrides(scope_type,scope_id,module_key,sub_module_key,can_view,can_edit) VALUES
 ('employee',tt.fill('{driver}')::uuid,'office_expenses','',true,true),('employee',tt.fill('{driver}')::uuid,'office_expenses','add',true,true),
 ('employee',tt.fill('{manager}')::uuid,'office_expenses','',true,true),('employee',tt.fill('{manager}')::uuid,'office_expenses','all_expenses',true,true),('employee',tt.fill('{manager}')::uuid,'office_expenses','told',true,false);
INSERT INTO device_push_tokens SELECT (jsonb_populate_record(null::device_push_tokens, jsonb_build_object('id',gen_random_uuid(),'user_id',tt.fill('{driver_uid}'),'token','t','platform','android','created_at',now(),'updated_at',now(),'last_seen_at',now()))).*;
SET LOCAL session_replication_role = origin;
CREATE FUNCTION tt.order(_who text, _id text, _cat text, _date text, _mail text, _items text, _key text DEFAULT gen_random_uuid()::text) RETURNS text LANGUAGE sql AS $$
 SELECT tt.act(_who, format('SELECT office_expense_save(%s,%L,%L,%L::jsonb,%L::jsonb,%L,ARRAY[%L,%L]::uuid[],%L)', coalesce(quote_literal(_id),'NULL'), _cat, _date,
  json_build_object('name','Test Papers','email',_mail,'phone','')::text, _items, '', tt.fill('{manager}'), tt.fill('{viewer}'), _key)) $$;

SELECT tt.chk('others cannot open the list','ERR: You do not have access%',tt.act('driver2',$q$SELECT office_expense_list()$q$));
SELECT tt.chk('others cannot add','ERR: You cannot add%',tt.order('driver2',NULL,'pantry','{today}','a@b.test','[{"name":"Tea","qty":1,"unit":"kg"}]'));
SELECT tt.chk('the person informed cannot add, only see','false|true',tt.act('manager',$q$SELECT (l->>'can_add')||'|'||(l->>'sees_all') FROM office_expense_list() l$q$));
SELECT tt.chk('the usual person is already chosen','Test manager',tt.act('driver',$q$SELECT string_agg(p->>'name',',') FROM jsonb_array_elements(office_expense_form()->'told') p$q$));
SELECT tt.chk('only the two types','ERR: Choose Stationery%',tt.order('driver',NULL,'travel',tt.fill('{today}'),'','[{"name":"Pen","qty":1,"unit":"box"}]'));
SELECT tt.chk('no future date','ERR: The date cannot%',tt.order('driver',NULL,'stationery','2099-01-01','','[{"name":"Pen","qty":1,"unit":"box"}]'));
SELECT tt.chk('a real email','ERR: Check the vendor email%',tt.order('driver',NULL,'stationery',tt.fill('{today}'),'x@y.test, z@y.test','[{"name":"Pen","qty":1,"unit":"box"}]'));
SELECT tt.chk('a quantity','ERR: Enter how many%',tt.order('driver',NULL,'stationery',tt.fill('{today}'),'','[{"name":"Pen","qty":0,"unit":"box"}]'));
SELECT tt.put('key',gen_random_uuid()::text);
SELECT tt.put('x',tt.order('driver',NULL,'stationery',tt.fill('{today}'),'shop@papers.test','[{"name":"Pen","qty":1,"unit":"box"},{"name":"Register","qty":2,"unit":"pcs"}]',tt.fill('{key}')));
SELECT tt.chk('saved','________-%',tt.fill('{x}'));
SELECT tt.chk('double click is one order',tt.fill('{x}'),tt.order('driver',NULL,'stationery',tt.fill('{today}'),'shop@papers.test','[{"name":"Pen","qty":1,"unit":"box"}]',tt.fill('{key}')));
SELECT tt.chk('vendor email is remembered','shop@papers.test',tt.act('driver',$q$SELECT office_expense_form()->'vendors'->0->>'email'$q$));
SELECT tt.chk('not sent yet: nobody else sees it','0',tt.act('manager',$q$SELECT jsonb_array_length(office_expense_list()->'rows')$q$));
SELECT tt.chk('not sent yet: nobody told','0',tt.notes('manager','own_expense%'));
SELECT tt.chk('no bill before the order went','ERR: Send the order first%',tt.act('driver',$q$SELECT office_expense_close('{x}',10,'',NULL,'[{"path":"{x}/a","name":"a"}]')$q$));
SELECT tt.chk('mail goes only to the saved vendor','shop@papers.test',tt.act('driver',$q$SELECT office_expense_to_send('{x}')->>'email'$q$));
SELECT tt.chk('another person cannot send it','ERR: You cannot change%',tt.act('driver2',$q$SELECT office_expense_to_send('{x}')$q$));
SELECT tt.chk('sent: two people told','2',tt.act('driver',$q$SELECT office_expense_sent('{x}','own_mail')$q$));
SELECT tt.chk('sent again tells nobody twice','0',tt.act('driver',$q$SELECT office_expense_sent('{x}','own_mail')$q$));
SELECT tt.chk('notice says who and what','%Pen%',tt.see($q$SELECT title||' '||message FROM notifications WHERE user_id='{manager_uid}' AND type='own_expense_order'$q$));
SELECT tt.chk('one notice each','1/1',tt.notes('manager','own_expense_order')||'/'||tt.notes('viewer','own_expense_order'));
SELECT tt.chk('a person without access is not sent to a closed page','/admin/notifications',tt.see($q$SELECT link FROM notifications WHERE user_id='{viewer_uid}' AND type='own_expense_order'$q$));
SELECT tt.chk('now he sees it with her name','Test driver|ordered',tt.act('manager',$q$SELECT (r->>'by_name')||'|'||(r->>'status') FROM jsonb_array_elements(office_expense_list()->'rows') r$q$));
SELECT tt.chk('open orders show whatever the dates','false',tt.act('driver',$q$SELECT office_expense_list('2020-01-01','2020-01-31')->'rows'->0->>'in_range'$q$));
SELECT tt.chk('it cannot be edited any more','ERR: This order is already sent%',tt.order('driver',tt.fill('{x}'),'stationery',tt.fill('{today}'),'','[{"name":"Pen","qty":1,"unit":"box"}]'));
SELECT tt.chk('it waits on her','1',tt.act('driver',$q$SELECT count(*) FROM my_pending_items() WHERE kind='expense'$q$));
SELECT tt.chk('not on him','0',tt.act('manager',$q$SELECT count(*) FROM my_pending_items() WHERE kind='expense'$q$));
-- The daily reminder: not on the day it was sent, one a day after that, the old one replaced.
SELECT send_office_expense_reminders();
SELECT tt.chk('no reminder on the first day','0',tt.notes('driver','own_expense_open'));
UPDATE office_expenses SET sent_at=now()-interval '3 days' WHERE id=tt.fill('{x}')::uuid;
SELECT send_office_expense_reminders(); SELECT send_office_expense_reminders();
SELECT tt.chk('one reminder a day','1',tt.notes('driver','own_expense_open'));
SELECT tt.chk('and on the phone','1',tt.see($q$SELECT count(*) FROM presence_check_pushes WHERE user_id='{driver_uid}'$q$));
UPDATE notifications SET created_at=created_at-interval '1 day' WHERE type='own_expense_open';
SELECT send_office_expense_reminders();
SELECT tt.chk('next day: again, never piling up','1',tt.see($q$SELECT count(*) FROM notifications WHERE user_id='{driver_uid}' AND type='own_expense_open' AND read_at IS NULL$q$));
SELECT tt.chk('a bill file is needed','ERR: Attach the bill%',tt.act('driver',$q$SELECT office_expense_close('{x}',540.5,'',NULL,'[]')$q$));
SELECT tt.chk('only files of this order','ERR: %',tt.act('driver',$q$SELECT office_expense_close('{x}',540.5,'',NULL,'[{"path":"other/a.pdf","name":"a"}]')$q$));
SELECT tt.chk('storage: her own order','true',tt.act('driver',$q$SELECT office_expense_file_allowed('{x}/a.pdf','edit')$q$));
SELECT tt.chk('storage: he may read','true',tt.act('manager',$q$SELECT office_expense_file_allowed('{x}/a.pdf','view')$q$));
SELECT tt.chk('storage: others may not','false',tt.act('driver2',$q$SELECT office_expense_file_allowed('{x}/a.pdf','view')$q$));
SELECT tt.chk('the file must really be there','ERR: Attach the bill%',tt.act('driver',$q$SELECT office_expense_close('{x}',540.5,'',NULL,'[{"path":"{x}/a.pdf","name":"a.pdf"}]')$q$));
SELECT tt.see($q$INSERT INTO storage.objects(bucket_id,name) VALUES('office-expenses','{x}/a.pdf') RETURNING name$q$);
SELECT tt.chk('closed with the bill','(null)%',coalesce(nullif(tt.act('driver',$q$SELECT office_expense_close('{x}',540.5,'INV-9','{today}','[{"path":"{x}/a.pdf","name":"a.pdf"}]')$q$),''),'(null)'));
SELECT tt.chk('he sees amount and bill','540.50|INV-9|a.pdf',tt.act('manager',$q$SELECT (r->>'amount')::numeric||'|'||(r->>'bill_no')||'|'||(r->'bill_files'->0->>'name') FROM jsonb_array_elements(office_expense_list()->'rows') r$q$));
SELECT tt.chk('he is told it is done','1',tt.notes('manager','own_expense_done'));
UPDATE notifications SET created_at=created_at-interval '1 day' WHERE type='own_expense_open';
SELECT tt.put('n',tt.notes('driver','own_expense_open')); SELECT send_office_expense_reminders();
SELECT tt.chk('reminders stop',tt.fill('{n}'),tt.notes('driver','own_expense_open'));
SELECT tt.chk('nothing waits any more','0',tt.act('driver',$q$SELECT count(*) FROM my_pending_items() WHERE kind='expense'$q$));
SELECT tt.chk('a done order is not cancelled','ERR: This order is already closed%',tt.act('driver',$q$SELECT office_expense_cancel('{x}','no')$q$));
SELECT tt.put('y',tt.order('driver',NULL,'pantry',tt.fill('{today}'),'','[{"name":"Coffee","qty":0.5,"unit":"kg"}]'));
SELECT tt.chk('no email: cannot be mailed','ERR: Enter the vendor email%',tt.act('driver',$q$SELECT office_expense_sent('{y}','own_mail')$q$));
SELECT tt.chk('ordered by phone','2',tt.act('driver',$q$SELECT office_expense_sent('{y}','phone')$q$));
SELECT tt.chk('cancel needs a reason','ERR: Write why%',tt.act('driver',$q$SELECT office_expense_cancel('{y}','')$q$));
SELECT tt.act('driver',$q$SELECT office_expense_cancel('{y}','Not needed')$q$);
SELECT tt.chk('cancelled','cancelled|Not needed',tt.see($q$SELECT status||'|'||cancel_reason FROM office_expenses WHERE id='{y}'$q$));
SELECT tt.chk('tables are closed to the API','ERR: permission denied%',tt.act('admin',$q$SELECT count(*) FROM office_expenses$q$));
SELECT tt.chk('Super Admin sees everything','2',tt.act('admin',$q$SELECT jsonb_array_length(office_expense_list()->'rows')$q$));
SELECT tt.chk('reminders cannot be fired by a person','ERR: permission denied%',tt.act('driver',$q$SELECT send_office_expense_reminders()$q$));
-- Who handles expenses: switched on the page, by an admin only.
SELECT tt.chk('only an admin changes it','ERR: Only an admin%',tt.act('manager',$q$SELECT office_expense_handler_set('{driver2}','add',true)$q$));
SELECT tt.chk('others only learn that they cannot','false',tt.act('driver',$q$SELECT office_expense_handlers()->>'can_manage'$q$));
SELECT tt.chk('the two lists','Test driver|Test manager',tt.act('admin',$q$SELECT (h->'add'->0->>'name')||'|'||(h->'supervisor'->0->>'name') FROM office_expense_handlers() h$q$));
SELECT tt.chk('switch on for a second person','2',tt.act('admin',$q$SELECT jsonb_array_length(office_expense_handler_set('{driver2}','add',true)->'add')$q$));
SELECT tt.put('z',tt.order('driver2',NULL,'pantry',tt.fill('{today}'),'tea@shop.test','[{"name":"Tea","qty":1,"unit":"kg"}]'));
SELECT tt.chk('she orders at once','2',tt.act('driver2',$q$SELECT office_expense_sent('{z}','own_mail')$q$));
SELECT tt.chk('she sees only her own','Test driver2|false',tt.act('driver2',$q$SELECT string_agg(r->>'by_name',',')||'|'||(l->>'sees_all') FROM office_expense_list() l, jsonb_array_elements(l->'rows') r GROUP BY l$q$));
SELECT tt.chk('a new supervisor','Test manager2',tt.act('admin',$q$SELECT x->'supervisor'->0->>'name' FROM (SELECT office_expense_handler_set('{manager}','supervisor',false), office_expense_handler_set('{manager2}','supervisor',true) x) y$q$));
SELECT tt.chk('the new one sees everything','true|3',tt.act('manager2',$q$SELECT (l->>'sees_all')||'|'||jsonb_array_length(l->'rows') FROM office_expense_list() l$q$));
SELECT tt.chk('the old one no longer','ERR: You do not have access%',tt.act('manager',$q$SELECT office_expense_list()$q$));
SELECT tt.chk('the form offers the new one','Test manager2',tt.act('driver2',$q$SELECT string_agg(p->>'name',',') FROM jsonb_array_elements(office_expense_form()->'told') p$q$));
SELECT tt.chk('the open order moves to the new one','false|true',tt.see($q$SELECT ('{manager}'=ANY(inform))::text||'|'||('{manager2}'=ANY(inform))::text FROM office_expenses WHERE id='{z}'$q$));
SELECT tt.chk('one person may do both','true|true',tt.act('admin',$q$SELECT (h->'add' @> '[{"name":"Test manager2"}]')::text||'|'||(h->'supervisor' @> '[{"name":"Test manager2"}]')::text FROM office_expense_handler_set('{manager2}','add',true) h$q$));
SELECT tt.chk('off again leaves nothing behind','0',tt.see($q$SELECT count(*) FROM access_overrides WHERE module_key='office_expenses' AND scope_id='{manager}'$q$));
SELECT tt.act('admin',$q$SELECT office_expense_handler_set('{driver2}','add',false)$q$);
SELECT tt.chk('switched off','ERR: You do not have access%',tt.act('driver2',$q$SELECT office_expense_list()$q$));
SELECT tt.chk('her order stays','1',tt.see($q$SELECT count(*) FROM office_expenses WHERE id='{z}'$q$));
"""
t.run("office-expenses", CHECKS, trips=False)
