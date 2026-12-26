"""FASTag: toll log, balance, recharge request -> seen -> recharged / cancelled, notices."""
from transport_test_common import run

run("Transport FASTag", r"""
INSERT INTO public.vehicle_fastags(vehicle_id,fastag_number,balance,enabled) VALUES (tt.fill('{v1}')::uuid,'TEST-TAG',1000,true);
CREATE FUNCTION tt.toll(_who text,_amount text,_more jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT tt.act(_who, format('SELECT public.transport_log_fastag_toll(%L::jsonb)',
 jsonb_build_object('vehicle_id',tt.fill('{v1}'),'amount',_amount,'screenshot_path','people/'||tt.fill('{'||_who||'_uid}')||'/'||gen_random_uuid()||'.jpg') || _more)) $$;
CREATE FUNCTION tt.bal() RETURNS text LANGUAGE sql AS $$ SELECT tt.see('SELECT balance FROM vehicle_fastags WHERE fastag_number=''TEST-TAG''') $$;
SELECT tt.chk('driver logs a toll of 120.50','________-%',tt.toll('driver','120.50','{"toll_plaza":"Test plaza"}'));
SELECT tt.chk('balance 1000 - 120.50','879.50',tt.bal());
SELECT tt.chk('toll with the bank''s balance uses that balance','________-%',tt.toll('driver','80','{"balance_after":"790"}'));
SELECT tt.chk('balance = bank message','790',tt.bal());
SELECT tt.chk('driver sees the balance on his card','790',tt.act('driver',$q$SELECT public.transport_my_vehicles()->0->>'fastag_balance'$q$));
SELECT tt.chk('refused: '||k,w,tt.toll('driver',a,x)) FROM (VALUES ('0','0','{}'::jsonb,'ERR: Enter the toll%'),('minus','-5','{}','ERR: Enter the toll%'),('over 50,000','50001','{}','ERR: Enter the toll%'),
 ('no screenshot','10','{"screenshot_path":""}','ERR: Add the toll message%'),('somebody else''s screenshot','10','{"screenshot_path":"people/x/y.jpg"}','ERR: Add the toll message%'),
 ('future time','10','{"happened_at":"2099-01-01T00:00:00Z"}','ERR: The toll time%')) q(k,a,x,w);
SELECT tt.chk('refused: vehicle not on his trips','ERR: This vehicle is not on any%',tt.toll('driver2','10'));
SELECT tt.chk('refused tolls did not move the balance','790',tt.bal());
SELECT tt.chk('driver reads his own 2 tolls','2',tt.act('driver',$q$SELECT count(*) FROM fastag_transactions$q$));
SELECT tt.chk('other driver reads none','0',tt.act('driver2',$q$SELECT count(*) FROM fastag_transactions$q$));
SELECT tt.chk('driver cannot read the FASTag login','0',tt.act('driver',$q$SELECT count(*) FROM vehicle_fastags$q$));
SELECT tt.chk('driver cannot set the balance','0 rows',tt.act('driver',$q$UPDATE vehicle_fastags SET balance=9999$q$));
SELECT tt.put('r', tt.act('driver',$q$SELECT public.transport_request_fastag_recharge('{v1}',790,'Low')$q$));
SELECT tt.chk('driver asks for a recharge','________-%',tt.fill('{r}'));
SELECT tt.chk('asking again returns the same request',tt.fill('{r}'),tt.act('driver',$q$SELECT public.transport_request_fastag_recharge('{v1}',700,'again')$q$));
SELECT tt.chk('his manager is told once, the other manager not','1|0',tt.notes('manager','vehicles_fastag_recharge')||'|'||tt.notes('manager2','vehicles_fastag_recharge'));
SELECT tt.chk('driver cannot recharge it himself','ERR: You cannot handle%',tt.act('driver',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',500,'X')$q$));
SELECT tt.chk('view-only person cannot either','ERR: You cannot handle%',tt.act('viewer',$q$SELECT public.transport_fastag_recharge_action('{r}','acknowledge')$q$));
SELECT tt.chk('manager: seen','acknowledged',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r}','acknowledge')$q$));
SELECT tt.chk('recharge without a reference','ERR: Enter the payment%',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',500,'')$q$));
SELECT tt.chk('recharge of 0','ERR: Enter the recharge amount%',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',0,'X')$q$));
SELECT tt.chk('recharge of minus 5','ERR: Enter the recharge amount%',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',-5,'X')$q$));
SELECT tt.chk('manager recharges 500','recharged',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',500,'UTR1')$q$));
SELECT tt.chk('balance 790 + 500','1290',tt.bal());
SELECT tt.chk('recharging twice is refused','ERR: This request is already recharged',tt.act('manager2',$q$SELECT public.transport_fastag_recharge_action('{r}','recharged',500,'UTR2')$q$));
SELECT tt.chk('one company expense of 500, not owed to anyone','1|500.00|Company|approved',tt.see($q$SELECT concat_ws('|',count(*),sum(amount),min(payment_mode),min(status)) FROM vehicle_fuel_entries WHERE expense_type='fastag' AND vehicle_id='{v1}'$q$));
SELECT tt.chk('driver told: seen and recharged','1|1',tt.notes('driver','driver_fastag_acknowledged')||'|'||tt.notes('driver','driver_fastag_recharged'));
SELECT tt.chk('the manager who did it is not told','1',tt.notes('manager','%'));
SELECT tt.put('r2', tt.act('driver',$q$SELECT public.transport_request_fastag_recharge('{v1}',50,'')$q$));
SELECT tt.chk('a new request can follow; cancel works','cancelled',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r2}','cancel',NULL,'Enough balance')$q$));
SELECT tt.chk('a cancelled request cannot be recharged','ERR: This request is already cancelled',tt.act('manager',$q$SELECT public.transport_fastag_recharge_action('{r2}','recharged',10,'X')$q$));
""")
