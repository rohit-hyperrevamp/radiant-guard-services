-- Adding someone to a sheet is automatic: most duties = regular client. Everything is rolled back.
BEGIN;
DO $$
DECLARE u uuid[]; d uuid[]; c uuid; uid uuid; k int;
BEGIN
  SELECT array_agg(unit_id), array_agg(designation_id) INTO u, d FROM (
    SELECT DISTINCT ON (cc.unit_id) cc.unit_id, r.designation_id FROM client_contracts cc JOIN units x ON x.id=cc.unit_id AND x.status='active' AND coalesce(x.is_billable,true)
      JOIN contract_resources r ON r.contract_id=cc.id
      LEFT JOIN payroll_windows w ON w.id=cc.payroll_window_id
     WHERE cc.record_type='client' AND cc.status='active' AND cc.start_date<='2026-12-21' AND (cc.end_date IS NULL OR cc.end_date>='2026-12-31')
       AND w.window_start_day=21 AND r.designation_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM payroll_runs p WHERE p.unit_id=cc.unit_id AND p.period_end>'2026-12-20') AND NOT EXISTS (SELECT 1 FROM attendance_sheets s WHERE s.unit_id=cc.unit_id AND s.period_end>'2026-12-20')
     ORDER BY cc.unit_id LIMIT 2) q;
  IF coalesce(cardinality(u),0)<2 THEN RAISE EXCEPTION 'two open client sites needed'; END IF;
  SELECT x.id INTO c FROM candidates x WHERE x.role_key='guard' AND x.status='active' AND x.is_enabled
     AND NOT EXISTS (SELECT 1 FROM attendance_entries a WHERE a.candidate_id=x.id AND a.entry_date>='2026-11-21') LIMIT 1;
  SELECT au.id INTO uid FROM auth.users au JOIN candidates x ON au.email='phone-'||x.mobile||'@radiantguard.local' WHERE x.role_key='super_admin' AND x.status='active' LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',uid::text,true), set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
  DELETE FROM candidate_units WHERE candidate_id=c; DELETE FROM attendance_role_choices WHERE candidate_id=c;
  INSERT INTO candidate_units(candidate_id,unit_id,designation_id,is_primary,is_reliever) VALUES(c,u[1],d[1],true,false);
  UPDATE candidates SET unit_id=u[1], preferred_joining_date='2026-01-01' WHERE id=c;

  PERFORM save_attendance_role_line(c,u[2],d[2],0,false,'2026-12-21','2027-01-20');
  IF (SELECT unit_id FROM candidates WHERE id=c)<>u[1] OR NOT EXISTS (SELECT 1 FROM candidate_units WHERE candidate_id=c AND unit_id=u[1] AND is_primary) THEN RAISE EXCEPTION '1: adding moved the main client'; END IF;
  IF NOT EXISTS (SELECT 1 FROM candidate_units WHERE candidate_id=c AND unit_id=u[2] AND NOT is_primary) THEN RAISE EXCEPTION '2: not posted at the second client'; END IF;
  PERFORM save_attendance_role_line(c,u[2],d[2],0,false,'2026-12-21','2027-01-20');
  SELECT count(*) INTO k FROM candidate_units WHERE candidate_id=c AND unit_id=u[2];
  IF k<>1 THEN RAISE EXCEPTION '3: adding twice made % lines',k; END IF;

  INSERT INTO attendance_entries(candidate_id,unit_id,designation_id,entry_date,code) SELECT c,u[1],d[1],'2026-12-21'::date+i,'P' FROM generate_series(0,2) i;
  INSERT INTO attendance_entries(candidate_id,unit_id,designation_id,entry_date,code) SELECT c,u[2],d[2],'2026-12-25'::date+i,'P' FROM generate_series(0,1) i;
  IF (SELECT unit_id FROM candidates WHERE id=c)<>u[1] THEN RAISE EXCEPTION '4: fewer duties became the main client'; END IF;
  INSERT INTO attendance_entries(candidate_id,unit_id,designation_id,entry_date,code) SELECT c,u[2],d[2],'2026-12-27'::date+i,'P' FROM generate_series(0,4) i;
  IF (SELECT unit_id FROM candidates WHERE id=c)<>u[2] OR EXISTS (SELECT 1 FROM attendance_entries WHERE candidate_id=c AND unit_id=u[2] AND (is_reliever OR code<>'P')) THEN RAISE EXCEPTION '5: most duties did not become the main client'; END IF;

  PERFORM save_attendance_role_line(c,u[2],d[2],0,true,'2026-12-21','2027-01-20',true,null,d[2],(SELECT max(shift_hours) FROM attendance_entries WHERE candidate_id=c AND unit_id=u[2]),false);
  IF EXISTS (SELECT 1 FROM attendance_entries WHERE candidate_id=c AND unit_id=u[2] AND code='P') THEN RAISE EXCEPTION '6: always OT did not hold'; END IF;
  PERFORM save_attendance_role_line(c,u[2],d[2],0,false,'2026-12-21','2027-01-20');
  IF NOT EXISTS (SELECT 1 FROM attendance_role_choices WHERE candidate_id=c AND unit_id=u[2] AND is_reliever) THEN RAISE EXCEPTION '7: adding again removed always OT'; END IF;
  PERFORM save_attendance_role_line(c,u[2],d[2],0,false,'2026-12-21','2027-01-20',true,null,d[2],0,true);
  IF EXISTS (SELECT 1 FROM attendance_role_choices WHERE candidate_id=c AND unit_id=u[2]) OR (SELECT count(*) FROM attendance_entries WHERE candidate_id=c AND unit_id=u[2] AND code='P' AND NOT is_reliever)<>7 THEN RAISE EXCEPTION '8: always OT could not be taken back'; END IF;
  RAISE NOTICE 'attendance-line-automatic: 8/8 passed';
END $$;
ROLLBACK;
