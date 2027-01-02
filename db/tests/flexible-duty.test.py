"""Flexible duty: parts, 8 hours together, end-or-continue questions, midnight, guards unchanged; driver's own vehicle.
LOCAL test database only, rolled back. Time is moved by passing it in and by writing the parts back in time.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/flexible-duty.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
UPDATE presence_check_dispatch_config SET enabled=false;
DELETE FROM device_push_tokens; DELETE FROM presence_check_pushes; DELETE FROM duty_ring_log; DELETE FROM self_duty_days; DELETE FROM self_duty_parts;
UPDATE candidates SET unit_id=(SELECT id FROM units WHERE status='active' ORDER BY id LIMIT 1) WHERE id IN (SELECT v::uuid FROM tt.kv WHERE k IN ('fo','driver','manager','nobody'));
UPDATE candidates SET role_key='guard' WHERE id=tt.fill('{nobody}')::uuid;
DELETE FROM attendance_sheets WHERE unit_id=(SELECT id FROM units WHERE status='active' ORDER BY id LIMIT 1);
UPDATE attendance_location_policies SET shift_start=NULL, shift_end=NULL WHERE role_key='field_officer';
UPDATE attendance_location_policies SET shift_start='09:30', shift_end='18:00' WHERE role_key IN ('driver','operations_manager');
INSERT INTO device_push_tokens(user_id,token,platform) SELECT get_user_id_by_candidate(tt.fill('{fo}')::uuid),'flex-fo','android';
SET LOCAL session_replication_role = origin;
-- t('09:00') = that time today; '+' adds a day.
CREATE FUNCTION tt.t(_c text) RETURNS timestamptz LANGUAGE sql AS $x$ SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date + replace(_c,'+','')::time + CASE WHEN _c LIKE '+%' THEN interval '1 day' ELSE '0' END) AT TIME ZONE 'Asia/Kolkata' $x$;
-- One worked day from the start: parts "09:00-13:00,17:00-" (open end = still on duty).
CREATE FUNCTION tt.day(_who text, _parts text) RETURNS uuid LANGUAGE plpgsql AS $x$
DECLARE id_ uuid; c uuid := tt.fill(_who)::uuid; x text; n int := 0; w numeric; e timestamptz; BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM self_duty_parts WHERE candidate_id=c; DELETE FROM self_duty_days WHERE candidate_id=c; DELETE FROM self_attendance_punches WHERE candidate_id=c; DELETE FROM attendance_entries WHERE candidate_id=c; DELETE FROM presence_check_pushes;
  INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,unit_id) SELECT c,(now() AT TIME ZONE 'Asia/Kolkata')::date,tt.t(split_part(_parts,'-',1)),unit_id FROM candidates WHERE id=c RETURNING id INTO id_;
  PERFORM _flex_duty_open(id_); DELETE FROM self_duty_parts WHERE punch_id=id_;
  FOREACH x IN ARRAY string_to_array(_parts,',') LOOP
    SELECT coalesce(sum(extract(epoch FROM end_at-start_at))/3600,0) INTO w FROM self_duty_parts WHERE punch_id=id_; e := _flex_regular_end(id_);
    INSERT INTO self_duty_parts(punch_id,candidate_id,punch_date,start_at,end_at) VALUES (id_,c,(now() AT TIME ZONE 'Asia/Kolkata')::date,tt.t(split_part(x,'-',1)),CASE WHEN split_part(x,'-',2)<>'' THEN tt.t(split_part(x,'-',2)) END);
    IF w>=8 THEN UPDATE self_duty_days SET ot_from=coalesce(ot_from,greatest(tt.t(split_part(x,'-',1)),e)), ot_confirmed_at=greatest(tt.t(split_part(x,'-',1)),e) WHERE punch_id=id_; END IF;
  END LOOP;
  UPDATE self_duty_days SET regular_end_at=_flex_regular_end(id_) WHERE punch_id=id_;
  INSERT INTO attendance_entries(unit_id,candidate_id,entry_date,code,shift_hours,ot_hours) SELECT unit_id,c,(now() AT TIME ZONE 'Asia/Kolkata')::date,'P',0,0 FROM candidates WHERE id=c;
  SET LOCAL session_replication_role = origin; RETURN id_; END $x$;
-- The person's own End at a chosen time (the real button uses the server clock).
CREATE FUNCTION tt.fin(_who text, _at text) RETURNS void LANGUAGE sql AS $x$ UPDATE self_attendance_punches SET check_out_at=tt.t(_at) WHERE candidate_id=tt.fill(_who)::uuid $x$;
CREATE FUNCTION tt.ticks(_from text, _to text) RETURNS void LANGUAGE plpgsql AS $x$ DECLARE m timestamptz := tt.t(_from); BEGIN WHILE m <= tt.t(_to) LOOP PERFORM flex_duty_tick(m); m := m + interval '1 minute'; END LOOP; END $x$;
CREATE FUNCTION tt.cont(_who text, _at text) RETURNS void LANGUAGE sql AS $x$ SELECT _flex_continue(id, tt.t(_at)) FROM self_attendance_punches WHERE candidate_id=tt.fill(_who)::uuid $x$;
-- "P ot 0.5 | 17:00 | asked 4"
CREATE FUNCTION tt.got(_who text) RETURNS text LANGUAGE sql AS $x$ SELECT e.code||' ot '||trim_scale(e.ot_hours)||' | '||coalesce(to_char(p.check_out_at AT TIME ZONE 'Asia/Kolkata','HH24:MI'),'open')||' | rings '||(SELECT count(*) FROM presence_check_pushes)
  FROM self_attendance_punches p JOIN attendance_entries e ON e.candidate_id=p.candidate_id AND e.entry_date=p.punch_date WHERE p.candidate_id=tt.fill(_who)::uuid $x$;
CREATE FUNCTION tt.sum(_who text) RETURNS text LANGUAGE sql AS $x$ SELECT round(f.regular,2)||' + '||round(f.ot,2) FROM self_attendance_punches p, _flex_totals(p.id) f WHERE p.candidate_id=tt.fill(_who)::uuid $x$;

-- A real Start duty, through the trigger: the day is open, the end is 8 hours later and the question comes (2-Jan: it was saved as already ended).
SET LOCAL session_replication_role = replica;
DELETE FROM self_duty_parts WHERE candidate_id=tt.fill('{fo}')::uuid; DELETE FROM self_duty_days WHERE candidate_id=tt.fill('{fo}')::uuid; DELETE FROM self_attendance_punches WHERE candidate_id=tt.fill('{fo}')::uuid;
SET LOCAL session_replication_role = origin;
ALTER TABLE self_attendance_punches DISABLE TRIGGER USER; ALTER TABLE self_attendance_punches ENABLE TRIGGER a_flex_duty_parts;
INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at,unit_id) SELECT id,(now() AT TIME ZONE 'Asia/Kolkata')::date,now(),unit_id FROM candidates WHERE id=tt.fill('{fo}')::uuid;
SELECT tt.chk('just started: open, ends in 8 hours','open 8',(SELECT CASE WHEN x.end_at IS NULL THEN 'open' ELSE 'ended' END||' '||coalesce(round(extract(epoch FROM d.regular_end_at-x.start_at)/3600)::text,'none') FROM self_duty_parts x JOIN self_duty_days d USING (punch_id) WHERE x.candidate_id=tt.fill('{fo}')::uuid));
ALTER TABLE self_attendance_punches ENABLE TRIGGER USER;

SELECT tt.day('{fo}','09:00-'); SELECT tt.fin('{fo}','13:00');
SELECT tt.chk('4 hours = half day','HD ot 0 | 13:00 | rings 0',tt.got('{fo}'));
SELECT tt.day('{fo}','01:00-05:00,17:00-');
SELECT tt.ticks('20:50','20:59');
SELECT tt.chk('4 + 4: silent before 8 hours','P ot 0 | open | rings 0',tt.got('{fo}'));
SELECT tt.ticks('21:00','21:14');
SELECT tt.chk('4 + 4 done: asks once','P ot 0 | open | rings 1',tt.got('{fo}'));
SELECT tt.chk('rings the end screen','/admin/dashboard?ring=end',(SELECT link FROM presence_check_pushes));
SELECT tt.ticks('21:15','21:59');
SELECT tt.chk('every 15 minutes, 4 times','P ot 0 | open | rings 4',tt.got('{fo}'));
SELECT tt.ticks('22:00','22:05');
SELECT tt.chk('no answer: closed at 8 hours, no OT','P ot 0 | 21:00 | rings 4',tt.got('{fo}'));
SELECT tt.chk('told','1',tt.notes('fo','own_duty_closed'));
SELECT tt.day('{fo}','01:00-05:00,17:00-'); SELECT tt.fin('{fo}','21:40');
SELECT tt.chk('End pressed late without Continue: no OT','P ot 0 | 21:40 | rings 0',tt.got('{fo}'));
SELECT tt.chk('hours without OT','8.00 + 0.00',tt.sum('{fo}'));
SELECT tt.day('{fo}','08:00-'); SELECT tt.ticks('16:00','16:20'); SELECT tt.cont('{fo}','16:20'); SELECT tt.ticks('16:21','17:19');
SELECT tt.chk('Continue: quiet for an hour','P ot 0 | open | rings 2',tt.got('{fo}'));
SELECT tt.ticks('17:20','17:20');
SELECT tt.chk('asks again after an hour','P ot 0 | open | rings 3',tt.got('{fo}'));
SELECT tt.cont('{fo}','17:25'); SELECT tt.cont('{fo}','18:25'); SELECT tt.fin('{fo}','19:00');
SELECT tt.chk('OT from the regular end to End','8.00 + 3.00',tt.sum('{fo}'));
SELECT tt.chk('OT days in half steps','P ot 0.5 | 19:00 | rings 3',tt.got('{fo}'));
SELECT tt.day('{fo}','08:00-'); SELECT tt.cont('{fo}','16:00'); SELECT tt.cont('{fo}','18:00'); SELECT tt.ticks('19:00','20:05');
SELECT tt.chk('hourly question not answered: OT only to the last yes','P ot 0.5 | 18:00 | rings 4',tt.got('{fo}'));
SELECT tt.chk('that is 2 hours','8.00 + 2.00',tt.sum('{fo}'));
SELECT tt.day('{fo}','20:00-'); SELECT tt.ticks('23:50','+00:01');
SELECT tt.chk('started 8 PM: closed 11:59 PM','A ot 0 | 23:59 | rings 0',tt.got('{fo}'));
SELECT tt.day('{fo}','15:30-'); SELECT tt.ticks('23:30','+00:01');
SELECT tt.chk('question open at midnight: regular only','P ot 0 | 23:30 | rings 2',tt.got('{fo}'));
SELECT tt.day('{fo}','14:00-'); SELECT tt.cont('{fo}','22:00'); SELECT tt.cont('{fo}','23:10'); SELECT tt.ticks('23:11','+00:01');
SELECT tt.chk('OT confirmed: counts to 11:59 PM','8.00 + 1.98',tt.sum('{fo}'));
SELECT tt.day('{fo}','14:00-'); SELECT tt.cont('{fo}','22:00'); SELECT tt.ticks('22:01','+00:01');
SELECT tt.chk('OT question open at midnight: last yes','8.00 + 0.00',tt.sum('{fo}'));
SELECT tt.day('{fo}','01:00-09:00,18:00-'); SELECT tt.fin('{fo}','20:30');
SELECT tt.chk('8 hours done, started again: all OT','8.00 + 2.50',tt.sum('{fo}'));
SELECT tt.chk('its attendance','P ot 0.5 | 20:30 | rings 0',tt.got('{fo}'));
SELECT tt.day('{driver}','09:40-');
SELECT tt.chk('driver on office hours: not before 6 PM','18:00',(SELECT to_char(regular_end_at AT TIME ZONE 'Asia/Kolkata','HH24:MI') FROM self_duty_days WHERE candidate_id=tt.fill('{driver}')::uuid));
SELECT tt.day('{driver}','01:00-');
SELECT tt.chk('driver called at 1 AM: 8 hours','09:00',(SELECT to_char(regular_end_at AT TIME ZONE 'Asia/Kolkata','HH24:MI') FROM self_duty_days WHERE candidate_id=tt.fill('{driver}')::uuid));
SELECT tt.day('{manager}','09:00-'); SELECT tt.ticks('18:00','19:00');
SELECT tt.chk('operations manager: closed at 6 PM','P ot 0 | 18:00 | rings 0',tt.got('{manager}'));
-- a manager's correction is a yes
SELECT tt.day('{fo}','08:00-'); SELECT tt.fin('{fo}','12:00');
SELECT tt.act('admin',$q$UPDATE self_attendance_punches SET check_out_at=tt_t WHERE false$q$);
CREATE FUNCTION public.tt_fix(_c uuid,_at timestamptz) RETURNS void LANGUAGE sql SECURITY DEFINER AS $x$ UPDATE self_attendance_punches SET check_out_at=_at WHERE candidate_id=_c $x$;
SELECT tt.put('at18',tt.t('18:00')::text);
SELECT tt.act('admin',$q$SELECT public.tt_fix('{fo}','{at18}')$q$);
SELECT tt.chk('manager writes 6 PM: OT counts','8.00 + 2.00',tt.sum('{fo}'));
-- real buttons, real clock
SET LOCAL session_replication_role = replica;
DELETE FROM self_attendance_punches; DELETE FROM attendance_entries WHERE candidate_id IN (SELECT v::uuid FROM tt.kv WHERE k IN ('fo','driver','nobody')); DELETE FROM self_duty_days; DELETE FROM self_duty_parts;
UPDATE attendance_location_policies SET mode='anywhere', require_selfie=false;
SET LOCAL session_replication_role = origin;
SELECT tt.chk('start','1 rows',tt.act('fo',$q$INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES ('{fo}','{today}',now())$q$));
SELECT tt.chk('is a flexible day','true',tt.act('fo',$q$SELECT my_flex_duty()->>'tracked'$q$));
SELECT tt.chk('Continue before the end changes nothing','(null)',tt.act('fo',$q$SELECT flex_duty_continue()->>'ot_from'$q$));
SELECT tt.chk('end','1 rows',tt.act('fo',$q$UPDATE self_attendance_punches SET check_out_at=now() WHERE candidate_id='{fo}'$q$));
SELECT tt.chk('can start again','true',tt.act('fo',$q$SELECT my_flex_duty()->>'can_start_again'$q$));
SELECT tt.chk('starts again','true',tt.act('fo',$q$SELECT duty_start_again(18.5,73.8,10)->>'on_duty'$q$));
SELECT tt.chk('second tap harmless','2',tt.act('fo',$q$SELECT jsonb_array_length(duty_start_again()->'parts')$q$));
SELECT tt.chk('ends again','1 rows',tt.act('fo',$q$UPDATE self_attendance_punches SET check_out_at=now() WHERE candidate_id='{fo}'$q$));
SELECT tt.chk('Continue after the end','ERR: Your duty is already closed%',tt.act('fo',$q$SELECT flex_duty_continue()$q$));
SELECT tt.chk('month view reads it','%"parts"%',tt.act('fo',$q$SELECT attendance_person_month()::text$q$));
SELECT tt.chk('no direct writes','ERR: permission denied%',tt.act('fo',$q$UPDATE self_duty_days SET ot_from=now()$q$));
-- guards and billable people
SELECT tt.act('nobody',$q$INSERT INTO self_attendance_punches(candidate_id,punch_date,check_in_at) VALUES ('{nobody}','{today}',now())$q$);
SELECT tt.chk('guard: not a flexible day','0',(SELECT count(*)::text FROM self_duty_days WHERE candidate_id=tt.fill('{nobody}')::uuid));
SELECT tt.chk('guard: app keeps the old screens','(null)',tt.act('nobody',$q$SELECT my_flex_duty()$q$));
SELECT tt.chk('guard: no second start','ERR: Your duty today is already completed%',tt.act('nobody',$q$SELECT duty_start_again()$q$));
UPDATE candidates SET non_billable=false WHERE id=tt.fill('{driver}')::uuid;
SELECT tt.chk('billable driver: old way','(null)',tt.act('driver',$q$SELECT my_flex_duty()$q$));
UPDATE candidates SET non_billable=true WHERE id=tt.fill('{driver}')::uuid;
-- old rule for everyone else: 11 hours = P + half an OT day
UPDATE candidates SET role_key='hr' WHERE id=tt.fill('{nobody}')::uuid;
SELECT tt.chk('office staff unchanged','P ot 0.5%',(SELECT tt.got('{nobody}') FROM (SELECT 1 FROM (UPDATE_PLACEHOLDER) z) y));
-- vehicles
SELECT tt.chk('only managers give vehicles','ERR: You cannot assign%',tt.act('nobody',$q$SELECT driver_vehicle_assign('{driver}','{v3}')$q$));
SELECT tt.put('a',tt.act('admin',$q$SELECT driver_vehicle_assign('{driver}','{v3}')$q$));
SELECT tt.chk('driver told','1',tt.notes('driver','own_vehicle'));
SELECT tt.chk('not his before he accepts','false',tt.act('driver',$q$SELECT transport_driver_vehicle_ok('{driver}','{v3}')$q$));
SELECT tt.chk('one driver per vehicle','ERR: TEST03 is already given to Test driver%',tt.act('admin',$q$SELECT driver_vehicle_assign('{driver2}','{v3}')$q$));
SELECT tt.chk('reject needs a reason','ERR: Please say why%',tt.act('driver',$q$SELECT driver_vehicle_answer('{a}',false,' ')$q$));
SELECT tt.chk('someone else cannot answer','ERR: This vehicle is no longer%',tt.act('driver2',$q$SELECT driver_vehicle_answer('{a}',true)$q$));
SELECT tt.act('driver',$q$SELECT driver_vehicle_answer('{a}',true)$q$);
SELECT tt.chk('accepted: preselected','true',tt.act('driver',$q$SELECT x->>'is_mine' FROM jsonb_array_elements(transport_my_vehicles()) x WHERE x->>'id'='{v3}'$q$));
SELECT tt.chk('manager told','1',tt.notes('manager','vehicles_assignment'));
SELECT tt.act('admin',$q$SELECT driver_vehicle_assign('{driver}',NULL)$q$);
SELECT tt.chk('taken back','(null)',tt.act('driver',$q$SELECT x->>'is_mine' FROM jsonb_array_elements(transport_my_vehicles()) x WHERE x->>'id'='{v3}'$q$));
SELECT tt.chk('old migration text still there: rings job runs','%rang%',(SELECT duty_rings_tick()::text));
"""
CHECKS = CHECKS.replace("""SELECT tt.chk('office staff unchanged','P ot 0.5%',(SELECT tt.got('{nobody}') FROM (SELECT 1 FROM (UPDATE_PLACEHOLDER) z) y));""",
"""SET LOCAL session_replication_role = replica; UPDATE self_attendance_punches SET check_in_at=tt.t('08:00') WHERE candidate_id=tt.fill('{nobody}')::uuid; SET LOCAL session_replication_role = origin;
SELECT tt.fin('{nobody}','19:00');
SELECT tt.chk('office staff unchanged','P ot 0.5 | 19:00%',tt.got('{nobody}'));""").replace("""SELECT tt.act('admin',$q$UPDATE self_attendance_punches SET check_out_at=tt_t WHERE false$q$);\n""", "")

t.run("flexible-duty", CHECKS, trips=False)
