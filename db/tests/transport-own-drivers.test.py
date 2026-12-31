"""Transport lists Radiant's own non-billable drivers, never the billable ones at clients (rolled back)."""
import os, subprocess, sys
SQL = """
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO candidates(id,full_name,employee_code,mobile,role_key,designation_id,status,is_enabled,non_billable,gender)
SELECT ('c3000000-0000-4000-8000-00000000000'||n)::uuid,'Sample '||n,'ZZ9'||n,'700000777'||n,'guard',(SELECT id FROM designations WHERE lower(trim(name))='driver' LIMIT 1),
  CASE WHEN n=4 THEN 'inactive' ELSE 'active' END, n<>4, n IN (1,4,5), '' FROM generate_series(1,5) n;
INSERT INTO transport_team_members(manager_id,driver_id) VALUES ('c3000000-0000-4000-8000-000000000001','c3000000-0000-4000-8000-000000000003');
SELECT 'R|'||string_agg(CASE WHEN transport_is_driver(id) THEN 'y' ELSE 'n' END,'' ORDER BY employee_code)
  ||'|'||(SELECT string_agg(right(c.employee_code,1),'' ORDER BY c.employee_code) FROM transport_driver_ids() i JOIN candidates c ON c.id=i WHERE c.employee_code LIKE 'ZZ9%')
FROM candidates WHERE employee_code LIKE 'ZZ9%';
ROLLBACK;
"""
out = subprocess.run([os.environ["PSQL"], os.environ["RADIANT_TEST_DB"], "-At", "-q", "-v", "ON_ERROR_STOP=1"], input=SQL, capture_output=True, text=True)
# non-billable yes, billable no (also when somebody put him in a team), switched off no
ok = "R|ynnny|15" in out.stdout
print("transport-own-drivers:", "passed" if ok else "FAILED " + out.stdout + out.stderr)
sys.exit(0 if ok else 1)
