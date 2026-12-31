"""Faults found and fixed in the 1-Jan-2027 review: travel, stock, access, invoices, exits. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/review-fixes.test.py
"""
import transport_test_common as t

CHECKS = r"""
CREATE FUNCTION tt.pts(_from int,_to int,_day int) RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.fo_travel_add_points(''{g}'',%L::jsonb)->>''status''',
  (SELECT jsonb_agg(jsonb_build_object('t',now()-_day*interval '1 day'+i*interval '1 second','lat',18.5+i*0.0001,'lng',73.8,'acc',10)) FROM generate_series(_from,_to) i)) $$;
-- Travel: the phone was offline when the night job closed the trip; its later points still count.
SELECT tt.act('manager',$q$SELECT public.fo_travel_set_rate('bike',5)$q$);
INSERT INTO fo_travel_trips(candidate_id,travel_date,vehicle_type,kind,status,started_at) VALUES (tt.fill('{fo}')::uuid,((now()-interval '1 day') AT TIME ZONE 'Asia/Kolkata')::date,'bike','tracked','active',now()-interval '1 day');
SELECT tt.put('g', tt.see($q$SELECT id FROM fo_travel_trips WHERE candidate_id='{fo}'$q$));
SELECT tt.act('fo',tt.pts(0,60,1));
SELECT public.fo_travel_nightly_submit();
SELECT tt.put('km1',tt.see($q$SELECT total_km FROM fo_travel_claims WHERE candidate_id='{fo}'$q$));
SELECT tt.chk('late points are accepted','ended',tt.act('fo',tt.pts(130,200,1)));
SELECT tt.chk('and the waiting claim grows','true',tt.see($q$SELECT total_km > '{km1}'::numeric + 0.5 FROM fo_travel_claims WHERE candidate_id='{fo}'$q$));
UPDATE fo_travel_trips SET status='active',ended_at=NULL WHERE id=tt.fill('{g}')::uuid;
SELECT tt.chk('no decision while the officer still travels','ERR: % is still travelling%',tt.act('manager',$q$SELECT transport_review_expenses(ARRAY(SELECT expense_id FROM fo_travel_claims WHERE candidate_id='{fo}'),'approve')$q$));
UPDATE fo_travel_trips SET status='ended',ended_at=now()-interval '23 hours' WHERE id=tt.fill('{g}')::uuid;
SELECT tt.chk('decided after the trip ended','1',tt.act('manager',$q$SELECT transport_review_expenses(ARRAY(SELECT expense_id FROM fo_travel_claims WHERE candidate_id='{fo}'),'approve')$q$));
UPDATE fo_travel_trips SET status='active',ended_at=NULL WHERE id=tt.fill('{g}')::uuid;
SELECT tt.act('fo',$q$SELECT public.fo_travel_stop('{g}','[]'::jsonb)$q$);
SELECT tt.chk('Stop always stops','ended',tt.see($q$SELECT status FROM fo_travel_trips WHERE id='{g}'$q$));
-- FASTag: an older toll added late leaves the newer bank balance alone.
INSERT INTO vehicle_fastags(vehicle_id,fastag_number,balance) VALUES (tt.fill('{v1}')::uuid,'TEST-TAG',1000);
CREATE FUNCTION tt.toll(_a text,_x jsonb) RETURNS text LANGUAGE sql AS $$ SELECT tt.act('driver',format('SELECT public.transport_log_fastag_toll(%L::jsonb)', jsonb_build_object('vehicle_id',tt.fill('{v1}'),'amount',_a,'screenshot_path','people/'||tt.fill('{driver_uid}')||'/'||gen_random_uuid()||'.jpg')||_x)) $$;
SELECT tt.toll('100',jsonb_build_object('balance_after',780,'happened_at',now()-interval '1 hour'));
SELECT tt.toll('120',jsonb_build_object('happened_at',now()-interval '3 hour'));
SELECT tt.chk('late toll keeps the newer balance','780%',tt.see($q$SELECT balance FROM vehicle_fastags WHERE fastag_number='TEST-TAG'$q$));
-- Access: attendance rights never reach a client's money or place settings, other sites, or office staff.
SELECT tt.put('own',(SELECT id::text FROM units WHERE status='active' ORDER BY code LIMIT 1)),tt.put('oth',(SELECT id::text FROM units WHERE status='active' ORDER BY code DESC LIMIT 1));
SET LOCAL session_replication_role=replica;
DELETE FROM candidate_units WHERE candidate_id=tt.fill('{fo}')::uuid;
INSERT INTO candidate_units(candidate_id,unit_id,is_primary) VALUES(tt.fill('{fo}')::uuid,tt.fill('{own}')::uuid,true);
UPDATE candidates SET unit_id=tt.fill('{own}')::uuid WHERE id=tt.fill('{fo}')::uuid;
UPDATE candidates SET unit_id=tt.fill('{oth}')::uuid WHERE id=tt.fill('{nobody}')::uuid;
SET LOCAL session_replication_role=origin;
SELECT tt.chk('client location is refused','%not change its details%',tt.act('fo',$q$UPDATE units SET latitude=1 WHERE id='{own}'$q$));
SELECT tt.chk('client pay rules are refused','%not change its details%',tt.act('fo',$q$UPDATE units SET bonus_enabled=NOT bonus_enabled WHERE id='{own}'$q$));
SELECT tt.chk('holiday switch of the own sheet works','1 rows',tt.act('fo',$q$UPDATE units SET ph_enabled=NOT ph_enabled WHERE id='{own}'$q$));
SELECT tt.chk('holiday switch of another site is refused','%not one of your sites%',tt.act('fo',$q$UPDATE units SET ph_enabled=NOT ph_enabled WHERE id='{oth}'$q$));
SELECT tt.chk('no edit of people at other sites','0 rows',tt.act('fo',$q$UPDATE candidates SET preferred_joining_date='2020-01-01' WHERE id='{nobody}'$q$));
SELECT tt.chk('no card of another site','ERR%',tt.act('fo',$q$INSERT INTO attendance_card_copies(unit_id,period_start,period_end,storage_path,file_name) VALUES('{oth}','2026-12-01','2026-12-31','x','x')$q$));
SELECT tt.chk('a driver gets no client list','0',tt.act('driver',$q$SELECT jsonb_array_length(get_attendance_charter_units(true)->'units')$q$));
-- Rehire: nothing on the request changes after it is sent.
SELECT tt.chk('only the decision columns may move','1',tt.see($q$SELECT count(*) FROM pg_trigger WHERE tgname='a0_rehire_requests_locked' AND tgenabled='O'$q$));
-- Invoices: one bill per day, own financial year, numbers start by themselves in April.
SELECT tt.put('u',(SELECT c.unit_id::text FROM client_contracts c JOIN payroll_windows w ON w.id=c.payroll_window_id WHERE c.status='active' AND c.record_type='client' AND w.window_start_day=21 AND NOT EXISTS(SELECT 1 FROM final_invoice_units f WHERE f.unit_id=c.unit_id) LIMIT 1));
SET LOCAL session_replication_role=replica;
UPDATE invoice_number_series SET state_code='MH' WHERE state_name='Maharashtra';
DELETE FROM attendance_sheets WHERE unit_id=tt.fill('{u}')::uuid;
INSERT INTO attendance_sheets(unit_id,period_start,period_end,status,approved_at) SELECT tt.fill('{u}')::uuid,a,b,'approved',now() FROM (VALUES('2026-11-21'::date,'2026-12-20'::date),('2026-12-01','2026-12-31'),('2027-02-21','2027-03-20')) x(a,b);
SET LOCAL session_replication_role=origin;
CREATE FUNCTION tt.bill(_a text,_b text,_on text) RETURNS text LANGUAGE sql AS $$ SELECT tt.act('admin',format('SELECT fiscal_year FROM generate_final_invoice(ARRAY[''{u}'']::uuid[],%L,%L,%L,''Maharashtra'')',_a,_b,_on)) $$;
SELECT tt.chk('first bill','26-27',tt.bill('2026-11-21','2026-12-20','2026-12-21'));
SELECT tt.chk('overlapping days are refused, with the number','ERR: Some of these days are already on invoice%',tt.bill('2026-12-01','2026-12-31','2027-01-01'));
SELECT tt.chk('arrears go on the real next period','2026-12-21..2027-01-20',tt.see($q$SELECT period_start||'..'||period_end FROM arrears_next_invoice_period('{u}','2026-12-20')$q$));
SELECT tt.chk('28 February belongs to one period only','2027-01-29..2027-02-28|2027-03-01..2027-03-28',tt.see($q$SELECT string_agg(b.ps||'..'||b.pe,'|' ORDER BY d) FROM (VALUES('2027-02-28'::date),('2027-03-01')) x(d), attendance_period_bounds(29,28,x.d) b$q$));
-- Loans and stock: typing mistakes.
SELECT tt.put('prop',tt.see($q$INSERT INTO properties(house_number,name) VALUES('T-1','Test flat') RETURNING id$q$));
SELECT tt.put('loan',tt.see($q$INSERT INTO property_loans(property_id,lender_name,sanctioned_amount,outstanding_amount,status) VALUES('{prop}','B',100000,100000,'active') RETURNING id$q$));
SELECT tt.chk('no repayment in the future','ERR: The payment date cannot%',tt.act('admin',$q$SELECT asset_record_loan_payment('{loan}','2099-01-01',1000,1000,0)$q$));
SELECT tt.chk('no stock to an unknown person','ERR: Choose a person%',tt.act('admin',$q$SELECT inv_transfer_send(jsonb_build_object('source_type','field_officer','source_id','{fo}','destination_type','field_officer','destination_id',gen_random_uuid(),'lines','[]'::jsonb))$q$));
-- An officer whose site is only the home site (no posting row) keeps the card and the holiday switch.
SET LOCAL session_replication_role=replica;
DELETE FROM candidate_units WHERE candidate_id=tt.fill('{fo}')::uuid; DELETE FROM employee_scope_assignments WHERE candidate_id=tt.fill('{fo}')::uuid;
SET LOCAL session_replication_role=origin;
SELECT tt.chk('home site: holiday switch works','1 rows',tt.act('fo',$q$UPDATE units SET ph_enabled=NOT ph_enabled WHERE id='{own}'$q$));
SELECT tt.chk('home site: card can be attached','1 rows',tt.act('fo',$q$INSERT INTO attendance_card_copies(unit_id,period_start,period_end,storage_path,file_name) VALUES('{own}','2026-12-01','2026-12-31','x','x')$q$));
-- The control room manager sees the people who report to them.
SET LOCAL session_replication_role=replica;
INSERT INTO units(code,name,is_billable,status) VALUES('TTOFF','Test office',false,'active');
UPDATE candidates SET unit_id=(SELECT id FROM units WHERE code='TTOFF') WHERE id=tt.fill('{nobody}')::uuid;
UPDATE candidates SET role_key='control_center_head' WHERE id=tt.fill('{viewer}')::uuid;
UPDATE candidates SET reports_to=tt.fill('{viewer}')::uuid WHERE id=tt.fill('{nobody}')::uuid;
SET LOCAL session_replication_role=origin;
SELECT tt.chk('own team is listed live','1',tt.act('viewer',$q$SELECT count(*) FROM nonbillable_live_status() WHERE candidate_id='{nobody}'$q$));
SELECT tt.chk('others are not','0',tt.act('viewer',$q$SELECT count(*) FROM nonbillable_live_status() WHERE candidate_id<>'{nobody}' AND candidate_id<>'{viewer}'$q$));
-- A night duty started after midnight belongs to the evening before; tonight's stays free.
SELECT tt.put('ng',(SELECT id::text FROM candidates WHERE role_key='guard' AND status='active' AND unit_id IS NOT NULL ORDER BY employee_code LIMIT 1)); SELECT tt.put('ngu',(SELECT unit_id::text FROM candidates WHERE id=tt.fill('{ng}')::uuid));
SET LOCAL session_replication_role=replica;
DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{ng}')::uuid; DELETE FROM duty_assignments WHERE candidate_id=tt.fill('{ng}')::uuid; DELETE FROM shift_absence_notices WHERE candidate_id=tt.fill('{ng}')::uuid;
INSERT INTO duty_assignments(candidate_id,unit_id,duty_date,end_date,shift,start_time,duty_hours,designation_id,assigned_by,status,responded_at)
 SELECT id,unit_id,'2027-03-10','2027-03-12','night','20:00',8,designation_id,tt.fill('{fo}')::uuid,'accepted',now() FROM candidates WHERE id=tt.fill('{ng}')::uuid;
CREATE FUNCTION tt.day(_at text) RETURNS text LANGUAGE sql AS $$ SELECT public._punch_day_now(tt.fill('{ng}')::uuid,_at::timestamptz)::text $$;
SELECT tt.chk('00:10 belongs to the evening before','2027-03-10',tt.day('2027-03-11 00:10+05:30'));
SELECT tt.chk('after the duty hours it is a new day','2027-03-11',tt.day('2027-03-11 04:05+05:30'));
SELECT tt.chk('on time is today','2027-03-11',tt.day('2027-03-11 19:55+05:30'));
INSERT INTO self_attendance_punches(candidate_id,unit_id,punch_date,check_in_at) VALUES(tt.fill('{ng}')::uuid,tt.fill('{ngu}')::uuid,'2027-03-10','2027-03-11 00:10+05:30');
SELECT tt.chk('a second tap stays on the same duty','2027-03-10',tt.day('2027-03-11 00:12+05:30'));
UPDATE self_attendance_punches SET check_in_at='2027-03-10 20:00+05:30',check_out_at='2027-03-10 23:00+05:30' WHERE candidate_id=tt.fill('{ng}')::uuid;
SELECT tt.chk('an evening already worked is not used twice','2027-03-11',tt.day('2027-03-11 00:12+05:30'));
SET LOCAL session_replication_role=origin;
SELECT tt.chk('a driver cannot ask for a rehire','ERR%row-level%',tt.act('driver',$q$INSERT INTO rehire_requests(requested_by) VALUES(auth.uid())$q$));
"""
t.run("review-fixes", CHECKS)
