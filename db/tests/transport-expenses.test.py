"""Driver expense: submit -> approve / reject -> paid back; amounts owed; notices; own claim."""
from transport_test_common import run

run("Transport expenses", r"""
CREATE FUNCTION tt.rev(_who text,_id text,_a text,_r text DEFAULT '',_m text DEFAULT '') RETURNS text LANGUAGE sql AS
 $$ SELECT tt.act(_who, format('SELECT public.transport_review_expenses(ARRAY[%L::uuid],%L,%L,NULL,%L,''REF1'')', tt.fill('{'||_id||'}'),_a,_r,_m)) $$;
CREATE FUNCTION tt.st(_id text) RETURNS text LANGUAGE sql AS $$ SELECT tt.see('SELECT status FROM vehicle_fuel_entries WHERE id=''{'||_id||'}''') $$;
CREATE FUNCTION tt.owed() RETURNS text LANGUAGE sql AS $$ SELECT tt.act('manager','SELECT d->>''owed'' FROM jsonb_array_elements(public.transport_drivers_register()->''drivers'') d WHERE d->>''id''=''{driver}''') $$;
SELECT tt.put('own', tt.fill('people/{driver_uid}/'));
SELECT tt.put('fuel', tt.exp('driver','fuel','5000.50','cash',jsonb_build_object('quantity','50','odometer_km','12345','fuel_type','diesel','odometer_photo',tt.fill('{own}o.jpg'),'receipt_photo',tt.fill('{own}r1.jpg'))));
SELECT tt.chk('driver submits fuel','________-%',tt.fill('{fuel}'));
SELECT tt.chk('saved: waiting, Cash, Diesel, rate worked out','submitted|Cash|Diesel|100.01|5000.50',tt.act('driver',$q$SELECT concat_ws('|',status,payment_mode,fuel_type,rate,amount) FROM vehicle_fuel_entries WHERE id='{fuel}'$q$));
SELECT tt.put('toll', tt.exp('driver','toll','120','UPI'));
SELECT tt.put('card', tt.exp('driver','washing','300','PetroCard'));
SELECT tt.put('park', tt.exp('driver','parking','40','Cash'));
SELECT tt.put('d2', tt.exp('driver2','parking','75','Cash',jsonb_build_object('vehicle_id',tt.fill('{v2}'))));
SELECT tt.chk('cash toll / card / parking saved','3',tt.see($q$SELECT count(*) FROM vehicle_fuel_entries WHERE id::text IN ('{toll}','{card}','{park}')$q$));
SELECT tt.chk('refused: '||k,w,tt.exp('driver',t,a,m,x)) FROM (VALUES
 ('amount 0','parking','0','Cash','{}'::jsonb,'ERR: Enter the amount%'),('minus amount','parking','-50','Cash','{}','ERR: Enter the amount%'),
 ('blank amount','parking','','Cash','{}','ERR: Enter the amount%'),('not a number','parking','NaN','Cash','{}','ERR: Enter the amount%'),('too large','parking','200001','Cash','{}','ERR: Enter the amount%'),
 ('no bill photo','parking','50','Cash','{"receipt_photo":""}','ERR: Add a photo of the bill%'),('somebody else''s photo','parking','50','Cash','{"receipt_photo":"people/x/y.jpg"}','ERR: Add a photo of the bill%'),
 ('fuel without odometer photo','fuel','50','Cash','{"quantity":"1","odometer_km":"5"}','ERR: Add a photo of the odometer%'),('fuel without litres','fuel','50','Cash','{"odometer_km":"5"}','ERR: Enter the litres%'),
 ('fuel without km','fuel','50','Cash','{"quantity":"1"}','ERR: Enter the odometer km%'),('unknown type','gift','50','Cash','{}','ERR: Choose what%'),
 ('FASTag recharge as own expense','fastag','50','Cash','{}','ERR: Choose what%'),('unknown payment','parking','50','Credit','{}','ERR: Choose how it was paid%'),
 ('no vehicle','parking','50','Cash','{"vehicle_id":""}','ERR: Choose the vehicle%')) q(k,t,a,m,x,w);
SELECT tt.chk('refused: vehicle not on his trips','ERR: This vehicle is not on any%',tt.exp('driver','parking','50','Cash',jsonb_build_object('vehicle_id',tt.fill('{v3}'))));
SELECT tt.chk('refused: switched-off vehicle','ERR: Choose the vehicle%',tt.exp('driver','parking','50','Cash',jsonb_build_object('vehicle_id',tt.fill('{voff}'))));
SELECT tt.chk('refused: same bill photo twice','ERR: This bill is already submitted%',tt.exp('driver','parking','50','Cash',jsonb_build_object('receipt_photo',tt.fill('{own}r1.jpg'))));
SELECT tt.chk('driver sees only his own rows','4|1',tt.act('driver',$q$SELECT count(*)||'|'||count(DISTINCT submitted_by) FROM vehicle_fuel_entries$q$));
SELECT tt.chk('other driver sees only his','1',tt.act('driver2',$q$SELECT count(*) FROM vehicle_fuel_entries$q$));
SELECT tt.chk('driver cannot approve his own','ERR: You cannot review%',tt.rev('driver','fuel','approve'));
SELECT tt.chk('driver cannot approve another''s','ERR: You cannot review%',tt.rev('driver','d2','approve'));
SELECT tt.chk('driver cannot change status directly','0 rows',tt.act('driver',$q$UPDATE vehicle_fuel_entries SET status='approved' WHERE id='{fuel}'$q$));
SELECT tt.chk('driver cannot raise the amount','0 rows',tt.act('driver',$q$UPDATE vehicle_fuel_entries SET amount=9999 WHERE id='{fuel}'$q$));
SELECT tt.chk('driver cannot delete it','0 rows',tt.act('driver',$q$DELETE FROM vehicle_fuel_entries WHERE id='{fuel}'$q$));
SELECT tt.chk('driver cannot add an approved row directly','ERR: %',tt.act('driver',$q$INSERT INTO vehicle_fuel_entries(vehicle_id,amount,status) VALUES('{v1}',5,'approved')$q$));
SELECT tt.chk('his manager is told, 4 claims','4',tt.notes('manager','vehicles_expense_submitted'));
SELECT tt.chk('other manager is told only about his driver','1',tt.notes('manager2','vehicles_expense_submitted'));
SELECT tt.chk('the driver who sent it is not told','0',tt.notes('driver','%'));
SELECT tt.chk('nothing owed before approval','0',tt.owed());
SELECT tt.chk('paying back before approval does nothing','0',tt.rev('manager','fuel','reimburse','','UPI'));
SELECT tt.chk('manager approves','1',tt.rev('manager','fuel','approve'));
SELECT tt.chk('second approval does nothing','0',tt.rev('manager2','fuel','approve'));
SELECT tt.chk('reject without a reason','ERR: Write why%',tt.rev('manager','park','reject'));
SELECT tt.chk('reject with a reason','1',tt.rev('manager','park','reject','No bill visible'));
SELECT tt.chk('driver reads the reason','rejected|No bill visible',tt.act('driver',$q$SELECT status||'|'||reject_reason FROM vehicle_fuel_entries WHERE id='{park}'$q$));
SELECT tt.rev('manager','toll','approve'), tt.rev('manager','card','approve');
SELECT tt.chk('owed = cash + UPI only (5000.50 + 120), not card, not rejected','5120.50',tt.owed());
SELECT tt.chk('same amount on the leadership card','5120.50',tt.act('manager',$q$SELECT public.transport_dashboard_summary(30)->'owed'->>'amount'$q$));
SELECT tt.chk('company card is never paid back','0',tt.rev('manager','card','reimburse','','UPI'));
SELECT tt.chk('pay back needs how','ERR: Choose how the money%',tt.rev('manager','fuel','reimburse'));
SELECT tt.chk('pay back','1',tt.rev('manager','fuel','reimburse','','UPI'));
SELECT tt.chk('pay back twice does nothing','0',tt.rev('manager','fuel','reimburse','','UPI'));
SELECT tt.chk('a paid claim cannot be rejected','0',tt.rev('manager','fuel','reject','changed my mind'));
SELECT tt.chk('record of payment','reimbursed|UPI|REF1',tt.see($q$SELECT concat_ws('|',status,reimbursed_mode,reimbursed_ref) FROM vehicle_fuel_entries WHERE id='{fuel}'$q$));
SELECT tt.chk('owed falls to 120','120.00',tt.owed());
SELECT tt.chk('driver told: approved 3, rejected 1, paid 1','3|1|1',tt.notes('driver','driver_expense_approve')||'|'||tt.notes('driver','driver_expense_reject')||'|'||tt.notes('driver','driver_expense_reimburse'));
SELECT tt.chk('the reviewer is not told of his own action','4',tt.notes('manager','%'));
SELECT tt.put('mgr', tt.exp('manager','parking','500','Cash'));
SELECT tt.chk('manager''s own claim: saved as waiting','submitted',tt.st('mgr'));
SELECT tt.chk('manager cannot approve his own claim in review','0',tt.rev('manager','mgr','approve'));
SELECT tt.chk('another manager can','1',tt.rev('manager2','mgr','approve'));
SELECT tt.chk('manager cannot pay his own claim back','0',tt.rev('manager','mgr','reimburse','','Cash'));
""")
