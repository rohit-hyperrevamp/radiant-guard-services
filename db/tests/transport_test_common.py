"""Shared runner for the Transport database tests.

LOCAL TEST DATABASE ONLY. The database must already hold the current structure (all
migrations applied); nothing is migrated here. Every test adds its own made-up people and
vehicles, acts as them through the API role, and is ALWAYS rolled back.

  RADIANT_TEST_DB="host=/tmp/rl26 port=55432 user=postgres dbname=my_copy" python3 db/tests/transport-trips.test.py

In a check:  SELECT tt.chk('what', 'expected', tt.act('driver', $q$ SELECT ... $q$));
 * tt.act(person, sql) runs one statement as that person; returns its first value, or 'ERR: message'.
 * expected is a LIKE pattern ('ERR: %already has a trip%').
 * {name} inside the sql is replaced by the value saved with tt.put(name, value).
People: driver, driver2, manager (driver's), manager2 (driver2's), viewer (Transport view only),
        fo (field officer), nobody (HR, no Transport), admin. Vehicles: v1, v2, v3, voff (switched off).
"""
import os
import re
import subprocess
import sys

PSQL = os.environ.get("PSQL", "psql")

SETUP = r"""
CREATE SCHEMA tt; GRANT USAGE ON SCHEMA tt TO authenticated;
CREATE TABLE tt.kv(k text PRIMARY KEY, v text);
CREATE TABLE tt.res(n serial, label text, want text, got text, ok boolean);
CREATE FUNCTION tt.put(_k text, _v text) RETURNS text LANGUAGE sql AS
 $$ INSERT INTO tt.kv VALUES(_k,_v) ON CONFLICT (k) DO UPDATE SET v=excluded.v RETURNING v $$;
CREATE FUNCTION tt.fill(_s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; BEGIN FOR r IN SELECT * FROM tt.kv LOOP _s := replace(_s, '{'||r.k||'}', coalesce(r.v,'')); END LOOP; RETURN _s; END $$;
-- Run one statement as a person, exactly like the API does (role authenticated + JWT claims).
CREATE FUNCTION tt.act(_who text, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE u text := (SELECT v FROM tt.kv WHERE k=_who||'_uid'); s text := tt.fill(_sql); out text; n bigint;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'unknown person %', _who; END IF;
 BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text, true),
          set_config('request.jwt.claim.sub', u, true), set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('role','authenticated',true);
  IF s ~* '^\s*(insert|update|delete)' AND s !~* 'returning' THEN EXECUTE s; GET DIAGNOSTICS n = ROW_COUNT; out := n || ' rows';
  ELSE EXECUTE s INTO out; END IF;
 EXCEPTION WHEN others THEN out := 'ERR: ' || SQLERRM; END;
 PERFORM set_config('role','none',true), set_config('request.jwt.claims','',true), set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claim.role','',true);
 RETURN coalesce(out,'(null)');
END $$;
-- Look at the tables as the owner (no access rules).
CREATE FUNCTION tt.see(_sql text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE out text; BEGIN EXECUTE tt.fill(_sql) INTO out; RETURN coalesce(out,'(null)'); END $$;
CREATE FUNCTION tt.chk(_label text, _want text, _got text) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO tt.res(label,want,got,ok) VALUES(_label,_want,_got, coalesce(_got,'') LIKE _want) $$;
-- An expense as the phone sends it.
CREATE FUNCTION tt.exp(_who text, _type text, _amount text, _mode text, _more jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
 SELECT tt.act(_who, format('SELECT public.transport_submit_expense(%L::jsonb)', jsonb_build_object('vehicle_id',tt.fill('{v1}'),'expense_type',_type,
  'amount',_amount,'payment_mode',_mode,'receipt_photo','people/'||tt.fill('{'||_who||'_uid}')||'/'||gen_random_uuid()||'.jpg') || _more)) $$;
CREATE FUNCTION tt.notes(_who text, _type text) RETURNS text LANGUAGE sql AS
 $$ SELECT count(*)::text FROM public.notifications WHERE user_id=tt.fill('{'||_who||'_uid}')::uuid AND type LIKE _type $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE p record; i uuid; a uuid; n int := 0; drv uuid := (SELECT id FROM public.designations WHERE lower(trim(name))='driver' LIMIT 1);
BEGIN
 IF drv IS NULL THEN RAISE EXCEPTION 'the test database has no Driver designation'; END IF;
 FOR p IN SELECT * FROM (VALUES ('driver','transport',true),('driver2','transport',true),('manager','operations_manager',false),('manager2','operations_manager',false),
   ('viewer','branch_manager',false),('fo','field_officer',false),('nobody','hr',false),('admin','super_admin',false)) x(k,r,d) LOOP
  n := n + 1; i := gen_random_uuid(); a := gen_random_uuid();
  INSERT INTO auth.users(id,email) VALUES (a, 'phone-80000009'||lpad(n::text,2,'0')||'@radiantguard.local');
  INSERT INTO public.candidates(id,full_name,employee_code,mobile,role_key,designation_id,status,is_enabled,non_billable,application_date,preferred_joining_date,gender)
  VALUES (i,'Test '||p.k,'TT'||n,'80000009'||lpad(n::text,2,'0'),p.r,CASE WHEN p.d THEN drv END,'active',true,true,'2025-01-01','2025-01-01','male');
  PERFORM tt.put(p.k,i::text), tt.put(p.k||'_uid',a::text);
 END LOOP;
 INSERT INTO public.transport_team_members(manager_id,driver_id) VALUES
  (tt.fill('{manager}')::uuid,tt.fill('{driver}')::uuid),(tt.fill('{manager2}')::uuid,tt.fill('{driver2}')::uuid);
 FOR n IN 1..4 LOOP
  i := gen_random_uuid();
  INSERT INTO public.vehicles(id,vehicle_id,vehicle_number,fuel_type,enabled) VALUES (i,'TTV'||n,'TEST0'||n,'Diesel',n<4);
  PERFORM tt.put(CASE WHEN n=4 THEN 'voff' ELSE 'v'||n END, i::text);
 END LOOP;
 PERFORM tt.put('today', (now() AT TIME ZONE 'Asia/Kolkata')::date::text);
END $$;
SET LOCAL session_replication_role = origin;
"""

# driver is on a finished trip with v1 today, driver2 with v2: drivers may claim only for vehicles from their own trips.
TRIPS = r"""
SET LOCAL session_replication_role = replica;
INSERT INTO public.driver_trips(driver_id,vehicle_id,trip_date,status,to_location) VALUES
 (tt.fill('{driver}')::uuid,tt.fill('{v1}')::uuid,tt.fill('{today}')::date,'completed','Earlier'),
 (tt.fill('{driver2}')::uuid,tt.fill('{v2}')::uuid,tt.fill('{today}')::date,'completed','Earlier');
SET LOCAL session_replication_role = origin;
"""


def target() -> str:
    db = os.environ.get("RADIANT_TEST_DB", "")
    host = re.search(r"host=(\S+)", db)
    if not host or not (host.group(1).startswith("/") or host.group(1) in ("localhost", "127.0.0.1")):
        raise SystemExit("Set RADIANT_TEST_DB to a LOCAL test database (host=/socket/folder or localhost). Never the live one.")
    return db


def run(name: str, checks: str, trips: bool = True) -> None:
    sql = "\n".join(["BEGIN; SET LOCAL statement_timeout='50s'; SET LOCAL client_min_messages=warning;", SETUP, TRIPS if trips else "", "\\o /dev/null", checks, "\\o",
                     "SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, label, want, got FROM tt.res ORDER BY n;", "ROLLBACK;"])
    r = subprocess.run([PSQL, target(), "-X", "-q", "-At", "-F", " | ", "-v", "ON_ERROR_STOP=1"], input=sql, text=True, capture_output=True)
    if r.returncode:
        raise SystemExit(f"{name}: the test itself broke: " + r.stderr[-1500:])
    rows = [x for x in r.stdout.splitlines() if x.startswith(("PASS", "FAIL"))]
    bad = [x for x in rows if x.startswith("FAIL")]
    if "-v" in sys.argv or bad:
        print("\n".join(rows))
    print(f"{name}: {len(rows) - len(bad)} of {len(rows)} checks passed; rolled back")
    if bad or not rows:
        raise SystemExit(1)
