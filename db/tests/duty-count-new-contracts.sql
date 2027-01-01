-- New client contracts get the guard's duty count by themselves. Everything is rolled back.
BEGIN;
DO $$
DECLARE src client_contracts%rowtype; r client_contracts%rowtype; uid uuid; own uuid;
  w21 uuid; w1 uuid; n int;
BEGIN
  SELECT au.id INTO uid FROM auth.users au JOIN candidates x ON au.email='phone-'||x.mobile||'@radiantguard.local' WHERE x.role_key='super_admin' AND x.status='active' LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',uid::text,true), set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true), set_config('app.crm_deal','on',true);
  SELECT id INTO w21 FROM payroll_windows WHERE window_start_day=21 AND window_end_day=20 LIMIT 1;
  SELECT id INTO w1 FROM payroll_windows WHERE window_start_day=1 LIMIT 1;
  SELECT c.* INTO src FROM client_contracts c JOIN units u ON u.id=c.unit_id AND coalesce(u.is_billable,true) LEFT JOIN customers o ON o.id=u.customer_id
    WHERE c.record_type='client' AND c.status='active' AND NOT coalesce(o.is_own_company,false) AND NOT EXISTS (SELECT 1 FROM payroll_runs p WHERE p.unit_id=c.unit_id AND p.status='approved' AND p.period_end>'2026-11-20') LIMIT 1;
  UPDATE client_contracts SET status='expired' WHERE id=src.id;
  SELECT count(*) INTO n FROM duty_count_auto_log;

  r := src; r.id := gen_random_uuid(); r.contract_code := 'TEST-DC-1'; r.prospect_code := 'TEST-DP-1'; r.record_type := 'prospect'; r.status := 'inactive'; r.approval_status := 'pending';
  r.salary_guard_count_from := null; r.payroll_window_id := w21; r.start_date := '2027-02-10'; r.end_date := '2028-02-09';
  INSERT INTO client_contracts SELECT r.*;
  IF (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id) IS NOT NULL THEN RAISE EXCEPTION '1: a draft was switched on'; END IF;
  UPDATE client_contracts SET record_type='client', status='active', approval_status='approved' WHERE id=r.id;
  IF (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id) IS DISTINCT FROM '2027-01-21'::date THEN RAISE EXCEPTION '2: deal became % not 21-Jan', (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id); END IF;
  UPDATE client_contracts SET salary_guard_count_from=null WHERE id=r.id; UPDATE client_contracts SET status='active' WHERE id=r.id;
  IF (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id) IS NOT NULL THEN RAISE EXCEPTION '3: switched off by hand did not stay off'; END IF;
  UPDATE client_contracts SET status='expired' WHERE id=r.id;

  r.id := gen_random_uuid(); r.contract_code := 'TEST-DC-2'; r.prospect_code := 'TEST-DP-2'; r.record_type := 'client'; r.status := 'active'; r.approval_status := 'approved'; r.payroll_window_id := w1; r.start_date := '2026-06-01';
  INSERT INTO client_contracts SELECT r.*;
  IF (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id) IS DISTINCT FROM '2026-12-01'::date THEN RAISE EXCEPTION '4: an old start date reached a month before December'; END IF;
  IF (SELECT count(*) FROM duty_count_auto_log)<>n+2 THEN RAISE EXCEPTION '5: not logged'; END IF;
  UPDATE client_contracts SET status='expired' WHERE id=r.id;

  UPDATE customers SET is_own_company=true WHERE id=(SELECT customer_id FROM units WHERE id=src.unit_id);
  r.id := gen_random_uuid(); r.contract_code := 'TEST-DC-3'; r.prospect_code := 'TEST-DP-3';
  INSERT INTO client_contracts SELECT r.*;
  IF (SELECT salary_guard_count_from FROM client_contracts WHERE id=r.id) IS NOT NULL THEN RAISE EXCEPTION '6: Radiant office switched on'; END IF;
  RAISE NOTICE 'duty-count-new-contracts: 6/6 passed';
END $$;
ROLLBACK;
