"""Rollback-first verification of the self-attendance work day migration.

Checks: shift-aware punch sync (8h office unchanged, 12h guard OT measured against 12h),
my_workday() context, Staff Attendance day register (all staff, statuses, late, groups,
departments, scope) and attendance_person_month (own month + scope refusal).
Run: RADIANT_PROD_DB_URL=... python3 db/tests/self-attendance-workday.test.py  (never --apply)
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
url = os.environ.get("RADIANT_PROD_DB_URL")
if not url:
    raise SystemExit("Production connection is unavailable")
migration = (ROOT / "db/prod-migrations/20261212170001_self_attendance_workday.sql").read_text()

HO = "0889cfb4-7fd6-44b4-bbac-7d7026e33f0f"
SUPER_ADMIN_SUB = "64d00e62-dc53-4cf1-b22e-5aadc0ca42f1"
SHAHID_SUB = "a78dd340-84da-4d3c-98bd-b6e5fe4e4f9a"
SHAHID_CANDIDATE = "96604755-1098-43c3-a03b-5d8558077a1a"

checks = f"""
CREATE TEMP TABLE wd_fixture(id uuid, kind text);
INSERT INTO wd_fixture SELECT gen_random_uuid(), k FROM unnest(ARRAY['office_present','office_late','office_unmarked','guard12','outsider']) k;
INSERT INTO public.candidates(id, full_name, mobile, role_key, status, is_enabled, unit_id, department_id, reports_to)
SELECT f.id, 'Workday rollback ' || f.kind, 'fixture-' || f.id,
  CASE WHEN f.kind = 'guard12' THEN 'guard' ELSE 'transport' END, 'active', true,
  CASE f.kind WHEN 'guard12' THEN (SELECT u.id FROM public.units u WHERE u.status = 'active' AND u.id <> '{HO}' ORDER BY u.id LIMIT 1)
    WHEN 'outsider' THEN NULL ELSE '{HO}'::uuid END,
  (SELECT d.id FROM public.departments d WHERE d.name = 'Transport' LIMIT 1),
  CASE WHEN f.kind = 'outsider' THEN NULL ELSE '{SHAHID_CANDIDATE}'::uuid END
FROM wd_fixture f;
-- Guards get their reporting manager from the site, so map this one to Shahid explicitly.
INSERT INTO public.candidate_reporting_managers(candidate_id, manager_id, is_primary, source)
SELECT id, '{SHAHID_CANDIDATE}', false, 'manual' FROM wd_fixture WHERE kind = 'guard12';
INSERT INTO public.candidate_units(candidate_id, unit_id, is_primary, is_reliever, shift_hours)
SELECT c.id, c.unit_id, true, false, 12 FROM public.candidates c JOIN wd_fixture f ON f.id = c.id WHERE f.kind = 'guard12';

-- Past-day punches: office 10h (P, 0.5 OT day), late office 8h30 logged in 10:30 IST, guard 12h (P, no OT).
INSERT INTO public.self_attendance_punches(candidate_id, unit_id, punch_date, check_in_at, check_out_at)
SELECT f.id, c.unit_id, d.day,
  (d.day + CASE WHEN f.kind = 'office_late' THEN time '10:30' ELSE time '09:00' END) AT TIME ZONE 'Asia/Kolkata',
  (d.day + CASE WHEN f.kind = 'office_late' THEN time '10:30' ELSE time '09:00' END) AT TIME ZONE 'Asia/Kolkata'
    + CASE f.kind WHEN 'office_present' THEN interval '10 hours' WHEN 'office_late' THEN interval '8 hours 30 minutes' ELSE interval '12 hours' END
FROM wd_fixture f JOIN public.candidates c ON c.id = f.id
CROSS JOIN (SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - 3) AS day) d
WHERE f.kind IN ('office_present', 'office_late', 'guard12');

DO $$
DECLARE r record;
BEGIN
  -- Sync: office 10h = P + 0.5 OT day (unchanged 8h maths); guard on a 12h posting = P with no OT.
  SELECT e.code, e.ot_hours INTO r FROM public.attendance_entries e JOIN wd_fixture f ON f.id = e.candidate_id WHERE f.kind = 'office_present';
  IF r.code IS DISTINCT FROM 'P' OR r.ot_hours <> 0.5 THEN RAISE EXCEPTION 'Office 10h sync changed: % %', r.code, r.ot_hours; END IF;
  SELECT e.code, e.ot_hours INTO r FROM public.attendance_entries e JOIN wd_fixture f ON f.id = e.candidate_id WHERE f.kind = 'guard12';
  IF r.code IS DISTINCT FROM 'P' OR r.ot_hours <> 0 THEN RAISE EXCEPTION '12h guard counted OT inside his shift: % %', r.code, r.ot_hours; END IF;
  IF public.self_punch_shift_hours((SELECT id FROM wd_fixture WHERE kind = 'guard12'), NULL) <> 12 THEN RAISE EXCEPTION 'Posting shift not read'; END IF;
  IF public.self_punch_shift_hours((SELECT id FROM wd_fixture WHERE kind = 'office_present'), NULL) <> 8 THEN RAISE EXCEPTION 'Office shift must be 8h'; END IF;

  -- 18h on a 12h shift = 6h beyond = 0.5 OT day, from the actual check-out.
  UPDATE public.self_attendance_punches p SET check_out_at = p.check_in_at + interval '18 hours' FROM wd_fixture f WHERE f.id = p.candidate_id AND f.kind = 'guard12';
  SELECT e.code, e.ot_hours INTO r FROM public.attendance_entries e JOIN wd_fixture f ON f.id = e.candidate_id WHERE f.kind = 'guard12';
  IF r.code IS DISTINCT FROM 'P' OR r.ot_hours <> 0.5 THEN RAISE EXCEPTION '12h guard OT not measured from check-out: % %', r.code, r.ot_hours; END IF;
  -- 8h on a 12h shift is a half day.
  UPDATE public.self_attendance_punches p SET check_out_at = p.check_in_at + interval '8 hours' FROM wd_fixture f WHERE f.id = p.candidate_id AND f.kind = 'guard12';
  SELECT e.code INTO r FROM public.attendance_entries e JOIN wd_fixture f ON f.id = e.candidate_id WHERE f.kind = 'guard12';
  IF r.code IS DISTINCT FROM 'HD' THEN RAISE EXCEPTION '8h of a 12h shift must be HD: %', r.code; END IF;
  RAISE NOTICE 'PASS sync';
END $$;

GRANT SELECT ON wd_fixture TO authenticated;
-- Super admin: every fixture, statuses, late, group and department filters.
SELECT set_config('request.jwt.claim.sub', '{SUPER_ADMIN_SUB}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE res jsonb; past date := (now() AT TIME ZONE 'Asia/Kolkata')::date - 3; row_data jsonb; wd jsonb; m jsonb;
BEGIN
  wd := public.my_workday();
  IF wd->>'server_now' IS NULL OR wd->'eligible' IS NULL OR jsonb_typeof(wd->'eligible') <> 'boolean' THEN RAISE EXCEPTION 'my_workday shape: %', wd; END IF;

  -- Headline counts cover the whole reach; search narrows only the list (filteredTotal).
  res := public.staff_attendance_day(_date => past, _group => 'staff', _search => 'workday rollback');
  IF (res->>'filteredTotal')::int <> 4 THEN RAISE EXCEPTION 'All office fixtures must appear (got %)', res->>'filteredTotal'; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'staff', _search => 'workday rollback', _filter => 'present')->>'filteredTotal')::int <> 2 THEN RAISE EXCEPTION 'present wrong'; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'staff', _search => 'rollback workday', _filter => 'late')->>'filteredTotal')::int <> 1 THEN RAISE EXCEPTION 'Late filter / word order failed'; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'staff', _search => 'workday rollback', _filter => 'absent')->>'filteredTotal')::int
   + (public.staff_attendance_day(_date => past, _group => 'staff', _search => 'workday rollback', _filter => 'off')->>'filteredTotal')::int <> 2 THEN RAISE EXCEPTION 'Unmarked past staff must be absent (or off)'; END IF;
  IF (res->>'total')::int < 4 OR (res->>'present')::int < 2 OR (res->>'late')::int < 1 THEN RAISE EXCEPTION 'Headline counts lost fixtures: %', res - 'rows'; END IF;
  SELECT r INTO row_data FROM jsonb_array_elements(res->'rows') r WHERE r->>'full_name' = 'Workday rollback office_present';
  -- Office hours (21-Dec): overtime = time after 18:00, so 09:00–19:00 is 1 hour.
  IF (row_data->>'hours')::numeric <> 10 OR (row_data->>'ot_hours')::numeric <> 1 THEN RAISE EXCEPTION 'Hours/OT wrong: %', row_data; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'guards', _search => 'workday rollback')->>'filteredTotal')::int <> 1 THEN RAISE EXCEPTION 'Guard group wrong'; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'all', _search => 'workday rollback')->>'filteredTotal')::int <> 5 THEN RAISE EXCEPTION 'Everyone group wrong'; END IF;
  IF (public.staff_attendance_day(_date => past, _group => 'staff', _department => '00000000-0000-0000-0000-000000000000', _search => 'workday rollback')->>'filteredTotal')::int <> 0 THEN RAISE EXCEPTION 'Department filter ignored'; END IF;
  IF (public.staff_attendance_day(_group => 'staff', _search => 'workday rollback', _filter => 'not_marked')->>'filteredTotal')::int
   + (public.staff_attendance_day(_group => 'staff', _search => 'workday rollback', _filter => 'off')->>'filteredTotal')::int <> 4 THEN RAISE EXCEPTION 'Today unmarked staff must be Not marked (or off)'; END IF;

  m := public.attendance_person_month((SELECT id FROM wd_fixture WHERE kind = 'office_present'), past);
  SELECT d INTO row_data FROM jsonb_array_elements(m->'days') d WHERE (d->>'date')::date = past;
  IF row_data->>'status' <> 'present' OR (row_data->>'ot_hours')::numeric <> 1 THEN RAISE EXCEPTION 'Month day wrong: %', row_data; END IF;
  IF (m->'summary'->>'present')::numeric < 1 OR (m->'summary'->>'ot_hours')::numeric < 1 THEN RAISE EXCEPTION 'Month summary wrong: %', m->'summary'; END IF;
  RAISE NOTICE 'PASS super admin register + month';
END $$;
RESET ROLE;

-- Shahid (scoped manager): sees his reports, never the outsider; month refused for the outsider.
SELECT set_config('request.jwt.claim.sub', '{SHAHID_SUB}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE res jsonb; refused boolean := false;
BEGIN
  res := public.staff_attendance_day(_date => (now() AT TIME ZONE 'Asia/Kolkata')::date - 3, _group => 'all', _search => 'workday rollback');
  IF (res->>'filteredTotal')::int <> 4 THEN RAISE EXCEPTION 'Scoped reach wrong: % %', res->>'filteredTotal', (SELECT string_agg(r->>'full_name', ',') FROM jsonb_array_elements(res->'rows') r); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(res->'rows') r WHERE r->>'full_name' LIKE '%outsider') THEN RAISE EXCEPTION 'Outsider exposed'; END IF;
  BEGIN
    PERFORM public.attendance_person_month((SELECT id FROM wd_fixture WHERE kind = 'outsider'), NULL);
  EXCEPTION WHEN insufficient_privilege THEN refused := true;
  END;
  IF NOT refused THEN RAISE EXCEPTION 'Outsider month not refused'; END IF;
  IF public.attendance_person_month(NULL, NULL)->'person'->>'id' IS DISTINCT FROM '{SHAHID_CANDIDATE}' THEN RAISE EXCEPTION 'Own month not returned'; END IF;
  RAISE NOTICE 'PASS scope';
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.staff_attendance_day(date,text,uuid,text,text,integer)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.attendance_person_month(uuid,date)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.my_workday()', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.my_workday()', 'EXECUTE')
  THEN RAISE EXCEPTION 'Execution privileges wrong'; END IF;
  IF (SELECT late_after FROM public.attendance_location_policies WHERE role_key = 'guard') IS NOT NULL THEN RAISE EXCEPTION 'Guards must not get a late time'; END IF;
END $$;
"""
finish = "COMMIT;" if "--apply" in sys.argv else "ROLLBACK;"
result = subprocess.run(
    ["psql", url, "-X", "-v", "ON_ERROR_STOP=1"],
    input="BEGIN; SET LOCAL statement_timeout='90s';\n" + migration + checks + finish,
    text=True,
    env={**os.environ, "PGCONNECT_TIMEOUT": "15"},
    stdout=subprocess.DEVNULL,
    stderr=subprocess.PIPE,
)
if result.returncode:
    raise SystemExit("Self-attendance work day verification failed: " + result.stderr[-2000:])
print("Self-attendance work day verified; " + ("applied" if finish == "COMMIT;" else "rolled back"))
