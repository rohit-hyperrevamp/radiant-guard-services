"""Field officer travel: km, rate, one claim a day, never approved by itself, no rate = no approval."""
from transport_test_common import run

run("Field travel claims", r"""
CREATE FUNCTION tt.rev(_who text,_a text,_r text DEFAULT '',_m text DEFAULT '') RETURNS text LANGUAGE sql AS
 $$ SELECT tt.act(_who, format('SELECT public.transport_review_expenses(ARRAY[%L::uuid],%L,%L,NULL,%L)', tt.fill('{e}'),_a,_r,_m)) $$;
DELETE FROM public.fo_travel_rates;
SELECT tt.chk('refused: '||k,'ERR: %',tt.act('fo','SELECT public.fo_travel_add_manual('''||j||''')')) FROM (VALUES ('0 km','{"km":"0","vehicle_type":"bike"}'),('minus km','{"km":"-4","vehicle_type":"bike"}'),('501 km','{"km":"501","vehicle_type":"bike"}'),('no vehicle type','{"km":"5"}')) x(k,j);
SELECT tt.chk('nothing to send yet','ERR: No travel recorded%',tt.act('fo',$q$SELECT public.fo_travel_submit_day()$q$));
SELECT tt.put('m', tt.act('fo',$q$SELECT public.fo_travel_add_manual('{"km":"12.5","vehicle_type":"bike","note":"Two sites"}')$q$));
SELECT tt.put('c', tt.act('fo',$q$SELECT public.fo_travel_submit_day()$q$));
SELECT tt.put('e', tt.see($q$SELECT expense_id FROM fo_travel_claims WHERE id='{c}'$q$));
SELECT tt.chk('claim waits, own vehicle, no amount (no rate)','submitted|Own|field_travel|12.50|no rate',tt.see($q$SELECT concat_ws('|',e.status,e.payment_mode,e.expense_type,c.total_km,coalesce(c.amount::text,'no rate')) FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id=c.expense_id WHERE c.id='{c}'$q$));
SELECT tt.chk('no rate = cannot approve','ERR: The travel claim of Test fo%no per-km rate%',tt.rev('manager','approve'));
SELECT tt.chk('officer cannot set the rate','ERR: You cannot change travel rates%',tt.act('fo',$q$SELECT public.fo_travel_set_rate('bike',5)$q$));
SELECT tt.chk('officer cannot write the rate table','ERR: %',tt.act('fo',$q$INSERT INTO fo_travel_rates(vehicle_type,rate_per_km) VALUES('bike',50)$q$));
SELECT tt.chk('minus rate','ERR: Enter a rate%',tt.act('manager',$q$SELECT public.fo_travel_set_rate('bike',-1)$q$));
SELECT tt.act('manager',$q$SELECT public.fo_travel_set_rate('bike',4.25)$q$);
SELECT tt.chk('rate set, but still not approvable until applied','ERR: The travel claim%',tt.rev('manager','approve'));
SELECT tt.chk('apply rates: 12.5 km x 4.25','53.13',tt.act('manager',$q$SELECT public.fo_travel_reprice_claim('{e}')->>'amount'$q$));
SELECT tt.act('fo',$q$SELECT public.fo_travel_add_manual('{"km":"7.5","vehicle_type":"bike"}')$q$);
SELECT tt.chk('more km the same day: one claim, 20 km x 4.25','1|20.00|85.00|submitted',tt.see($q$SELECT concat_ws('|',(SELECT count(*) FROM vehicle_fuel_entries WHERE submitted_by='{fo}'),c.total_km,e.amount,e.status) FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id=c.expense_id WHERE c.id='{c}'$q$));
SELECT tt.chk('reviewers told once','1',tt.notes('manager','vehicles_expense_travel_submitted'));
SELECT tt.chk('officer not told of his own claim','0',tt.notes('fo','%'));
SELECT tt.chk('officer sees only his claim','1|1',tt.act('fo',$q$SELECT (SELECT count(*) FROM fo_travel_claims)||'|'||(SELECT count(*) FROM vehicle_fuel_entries)$q$));
SELECT tt.chk('driver sees no travel claims','0',tt.act('driver',$q$SELECT count(*) FROM fo_travel_claims$q$));
SELECT tt.chk('officer cannot approve','ERR: You cannot review%',tt.rev('fo','approve'));
SELECT tt.chk('manager approves','1',tt.rev('manager','approve'));
SELECT tt.chk('approved twice does nothing','0',tt.rev('manager2','approve'));
SELECT tt.chk('no km can be added after approval','ERR: Today''s travel claim was already reviewed%',tt.act('fo',$q$SELECT public.fo_travel_add_manual('{"km":"5","vehicle_type":"bike"}')$q$));
SELECT tt.chk('no km can be removed after approval','ERR: This day was already reviewed%',tt.act('fo',$q$SELECT public.fo_travel_remove_manual('{m}')$q$));
SELECT tt.act('manager',$q$SELECT public.fo_travel_set_rate('bike',9)$q$);
SELECT tt.chk('a later rate never changes an approved claim','ERR: This claim was already reviewed',tt.act('manager',$q$SELECT public.fo_travel_reprice_claim('{e}')$q$));
SELECT tt.chk('own-vehicle money is owed','85.00',tt.act('manager',$q$SELECT public.transport_dashboard_summary(30)->'owed'->>'amount'$q$));
SELECT tt.chk('paid back','1',tt.rev('manager','reimburse','','UPI'));
SELECT tt.chk('officer told: approved and paid','2',tt.notes('fo','driver_expense_%'));
-- GPS trip yesterday, left running; the nightly job closes and sends it, never approves it.
INSERT INTO public.fo_travel_trips(id,candidate_id,travel_date,vehicle_type,kind,status,started_at) VALUES (gen_random_uuid(),tt.fill('{fo}')::uuid,tt.fill('{today}')::date-1,'bike','tracked','active',now()-interval '1 day');
SELECT tt.put('g', tt.see($q$SELECT id FROM fo_travel_trips WHERE candidate_id='{fo}' AND kind='tracked'$q$));
-- 10 steps of 0.01 degree north = 1.112 km each, 2 minutes apart; one bad-accuracy fix and one impossible jump are ignored.
SELECT tt.act('fo',format($q$SELECT public.fo_travel_add_points('{g}',%L::jsonb)$q$,(SELECT jsonb_agg(x) FROM (
 SELECT jsonb_build_object('t',now()-interval '1 day'+i*interval '2 min','lat',18.5+i*0.01,'lng',73.8,'acc',10) x FROM generate_series(0,10) i
 UNION ALL SELECT jsonb_build_object('t',now()-interval '1 day'+interval '3 min','lat',19.5,'lng',73.8,'acc',900)
 UNION ALL SELECT jsonb_build_object('t',now()-interval '1 day'+interval '5 min','lat',28.5,'lng',77.2,'acc',10)) z)));
SELECT tt.chk('GPS km: 11.12, bad fixes ignored','11.1%',tt.see($q$SELECT tracked_km FROM fo_travel_trips WHERE id='{g}'$q$));
SELECT tt.chk('nightly job sends 1 claim','1',public.fo_travel_nightly_submit()::text);
SELECT tt.chk('it waits for review: 11.12 km x 9','submitted|11.12|100.08',tt.see($q$SELECT concat_ws('|',e.status,c.total_km,e.amount) FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id=c.expense_id WHERE c.travel_date='{today}'::date-1$q$));
SELECT tt.chk('running it again sends nothing','0',public.fo_travel_nightly_submit()::text);
-- Punching out sends the day (own made-up day: two days ago).
INSERT INTO public.fo_travel_trips(candidate_id,travel_date,vehicle_type,kind,status,started_at,ended_at,manual_km) VALUES (tt.fill('{fo}')::uuid,tt.fill('{today}')::date-2,'bike','manual','ended',now()-interval '2 days',now()-interval '2 days',4);
SET LOCAL session_replication_role = replica;
INSERT INTO public.self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES (tt.fill('{fo}')::uuid,tt.fill('{today}')::date-2,now()-interval '2 days');
SET LOCAL session_replication_role = origin;
UPDATE public.self_attendance_punches SET check_out_at=now()-interval '1 day 16 hours' WHERE candidate_id=tt.fill('{fo}')::uuid AND punch_date=tt.fill('{today}')::date-2;
SELECT tt.chk('punch-out sends the day, waiting for review','submitted|punch_out|36.00',tt.see($q$SELECT concat_ws('|',e.status,c.source,e.amount) FROM fo_travel_claims c JOIN vehicle_fuel_entries e ON e.id=c.expense_id WHERE c.candidate_id='{fo}' AND c.travel_date='{today}'::date-2$q$));
""")
