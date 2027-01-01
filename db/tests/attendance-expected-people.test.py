"""Names for a new attendance sheet: main client of last month, weekly off, who may ask. LOCAL test database only, rolled back.

  RADIANT_TEST_DB="host=127.0.0.1 port=55432 user=postgres dbname=my_copy" python3 db/tests/attendance-expected-people.test.py
"""
import transport_test_common as t

CHECKS = r"""
SET LOCAL session_replication_role = replica;
SELECT tt.put('u', (SELECT id::text FROM units ORDER BY id LIMIT 1)), tt.put('w', (SELECT id::text FROM units ORDER BY id OFFSET 1 LIMIT 1));
SELECT tt.put('g', (SELECT id::text FROM designations WHERE name='Security Guard' LIMIT 1));
DELETE FROM attendance_entries WHERE unit_id IN (tt.fill('{u}')::uuid, tt.fill('{w}')::uuid);
DELETE FROM candidate_units WHERE unit_id IN (tt.fill('{u}')::uuid, tt.fill('{w}')::uuid);
UPDATE candidates SET unit_id=NULL WHERE unit_id IN (tt.fill('{u}')::uuid, tt.fill('{w}')::uuid);
UPDATE units SET is_billable=true WHERE id=tt.fill('{u}')::uuid;
DELETE FROM attendance_entries WHERE candidate_id IN (tt.fill('{nobody}')::uuid, tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid, tt.fill('{viewer}')::uuid);
UPDATE candidates SET status='active', is_enabled=true, non_billable=false, preferred_joining_date='2025-01-01', designation_id=tt.fill('{g}')::uuid
 WHERE id IN (tt.fill('{nobody}')::uuid, tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid, tt.fill('{viewer}')::uuid);
CREATE FUNCTION tt.work(_who text, _unit text, _from date, _to date, _off int DEFAULT -1) RETURNS void LANGUAGE sql AS $x$
 INSERT INTO attendance_entries(unit_id,candidate_id,entry_date,code,ot_hours,designation_id,shift_hours,is_reliever)
 SELECT tt.fill('{'||_unit||'}')::uuid, tt.fill('{'||_who||'}')::uuid, d::date, CASE WHEN extract(dow FROM d)=_off THEN 'WO' ELSE 'P' END, 0, tt.fill('{g}')::uuid, 8, false
 FROM generate_series(_from,_to,interval '1 day') d $x$;
CREATE FUNCTION tt.exp_row(_who text, _start date DEFAULT '2027-01-01') RETURNS text LANGUAGE sql AS $x$
 SELECT tt.act('admin', format($q$SELECT coalesce((SELECT concat_ws('|',listed,days_here,days_main,coalesce(weekly_off::text,'-')) FROM attendance_expected_people('{u}',%L,%L) WHERE candidate_id='{%s}'),'not there')$q$, _start, (_start+interval '1 month - 1 day')::date, _who)) $x$;

SELECT tt.work('driver','u','2026-12-01','2026-12-20',2), tt.work('driver','w','2026-12-21','2026-12-31');
SELECT tt.work('driver2','u','2026-12-01','2026-12-05'), tt.work('driver2','w','2026-12-06','2026-12-31',0);
SELECT tt.chk('most duties here: on the sheet, grey WO on Sunday though off on Tuesdays','t|17|17|0', tt.exp_row('driver'));
SELECT tt.chk('most duties elsewhere: only offered','f|5|22|0', tt.exp_row('driver2'));
-- One day at another client on 1 January must not move anyone.
SELECT tt.work('driver','w','2027-01-01','2027-01-01');
UPDATE candidates SET unit_id=tt.fill('{w}')::uuid WHERE id=tt.fill('{driver}')::uuid;
SELECT tt.chk('a first January duty elsewhere changes nothing','t|17|17|0', tt.exp_row('driver'));
SELECT tt.chk('February printed on 2 January: December still decides','t|17|17|0', tt.exp_row('driver','2027-02-01'));
SELECT tt.work('driver2','u','2027-01-01','2027-01-28');
SELECT tt.chk('February: January decides, so the guard moves here','t|28|28|0', tt.exp_row('driver2','2027-02-01'));
DELETE FROM attendance_entries WHERE entry_date>='2027-01-01' AND candidate_id IN (tt.fill('{driver}')::uuid, tt.fill('{driver2}')::uuid);
-- Posted here without duties.
UPDATE candidates SET unit_id=tt.fill('{u}')::uuid WHERE id IN (tt.fill('{nobody}')::uuid, tt.fill('{viewer}')::uuid);
UPDATE candidates SET preferred_joining_date='2026-12-28' WHERE id=tt.fill('{viewer}')::uuid;
SELECT tt.chk('new joiner posted here: on the sheet, Sunday off','t|0|0|0', tt.exp_row('viewer'));
SELECT tt.chk('old posting without duties: only offered','f|0|0|0', tt.exp_row('nobody'));
-- Last worked here in November while the site has December: not on the sheet by itself.
SELECT tt.work('nobody','u','2026-11-01','2026-11-20');
SELECT tt.chk('stopped in November: only offered','f|20|20|0', tt.exp_row('nobody'));
DELETE FROM attendance_entries WHERE unit_id=tt.fill('{u}')::uuid AND entry_date>='2026-12-01';
SELECT tt.chk('site without December yet: November is used','t|20|20|0', tt.exp_row('nobody'));
UPDATE candidates SET is_enabled=false, status='inactive' WHERE id=tt.fill('{nobody}')::uuid;
SELECT tt.chk('someone who left is never listed','not there', tt.exp_row('nobody'));
UPDATE candidates SET role_key='guard' WHERE id=tt.fill('{driver2}')::uuid;
SELECT tt.chk('a guard may not ask for a client''s names','ERR: Not allowed%', tt.act('driver2',$q$SELECT count(*) FROM attendance_expected_people('{w}','2027-01-01','2027-01-31')$q$));
SELECT tt.chk('nothing was written','0', tt.see($q$SELECT count(*)::text FROM attendance_entries WHERE unit_id='{u}' AND entry_date>='2027-01-01'$q$));
"""
t.run("attendance-expected-people", CHECKS, trips=False)
