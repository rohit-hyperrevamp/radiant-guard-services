"""Rollback-first verification of hidden employee details (20261212180000_sensitive_view.sql).

Checks, as real signed-in users inside one transaction that is rolled back:
  * Leadership (employees::view_sensitive) reveals a guard's Aadhaar and the reveal is logged.
  * HR without the switch is refused, asks for access (reason required), Leadership rejects
    without a reason (refused) then approves; HR can then reveal that one field of that one
    person (logged as 'grant'), but not another field.
  * Everyone can reveal their own details (basis 'self').
  * The reveal log is not writable through the API roles.
Pass --apply to commit the migration instead of rolling back.
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
url = os.environ.get("RADIANT_PROD_DB_URL")
if not url:
    raise SystemExit("Production connection is unavailable")
migration = (ROOT / "db/prod-migrations/20261212180000_sensitive_view.sql").read_text()

checks = r"""
DO $$
DECLARE lead record; hr record; guard record; req uuid; v text; n int; ok boolean;
  as_user text := 'SELECT set_config(''request.jwt.claims'', json_build_object(''sub'', %L, ''role'', ''authenticated'', ''email'', %L)::text, true)';
BEGIN
  -- people -------------------------------------------------------------------------------------
  SELECT c.id, u.id AS uid, u.email INTO lead FROM public.candidates c
    JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE c.role_key = 'leadership' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
     AND NOT EXISTS (SELECT 1 FROM public.access_overrides o WHERE o.module_key = 'employees' AND o.sub_module_key = 'view_sensitive')
   ORDER BY c.created_at LIMIT 1;
  SELECT c.id, u.id AS uid, u.email INTO hr FROM public.candidates c
    JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
   WHERE c.role_key = 'hr' AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
   ORDER BY c.created_at LIMIT 1;
  SELECT c.id INTO guard FROM public.candidates c
   WHERE c.status IN ('active','approved') AND coalesce(c.aadhaar_number,'') <> '' AND coalesce(c.pan_number,'') <> ''
     AND c.id NOT IN (lead.id, hr.id) ORDER BY c.created_at DESC LIMIT 1;
  IF lead.id IS NULL OR hr.id IS NULL OR guard.id IS NULL THEN RAISE EXCEPTION 'test people not found'; END IF;

  -- defaults ------------------------------------------------------------------------------------
  IF NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE role_key='leadership' AND module_key='employees' AND sub_module_key='view_sensitive' AND can_view)
  THEN RAISE EXCEPTION 'leadership must have view_sensitive'; END IF;
  IF EXISTS (SELECT 1 FROM public.role_permissions WHERE role_key='hr' AND module_key='employees' AND sub_module_key='view_sensitive' AND can_view)
  THEN RAISE EXCEPTION 'hr must not have view_sensitive by default'; END IF;
  IF public.approval_first_step('employee_sensitive_view') IS NULL THEN RAISE EXCEPTION 'workflow missing'; END IF;
  IF has_table_privilege('authenticated', 'public.sensitive_reveal_log', 'INSERT')
     OR has_table_privilege('anon', 'public.sensitive_reveal_log', 'SELECT')
  THEN RAISE EXCEPTION 'reveal log must not be writable / public'; END IF;
  IF has_function_privilege('authenticated', 'public.sensitive_view_grant_id(text,uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.reveal_sensitive_value(text,uuid,text,text)', 'EXECUTE')
  THEN RAISE EXCEPTION 'internal helpers must stay private'; END IF;

  -- leadership reveals ----------------------------------------------------------------------------
  EXECUTE format(as_user, lead.uid, lead.email);
  IF NOT public.current_user_can_view_sensitive() THEN RAISE EXCEPTION 'leadership cannot view sensitive'; END IF;
  v := public.reveal_sensitive_value('employee', guard.id, 'aadhaar_number', 'test');
  IF v IS DISTINCT FROM (SELECT nullif(aadhaar_number,'') FROM public.candidates WHERE id = guard.id) THEN RAISE EXCEPTION 'wrong value revealed'; END IF;
  SELECT count(*) INTO n FROM public.sensitive_reveal_log WHERE actor_candidate_id = lead.id AND subject_id = guard.id AND field = 'aadhaar_number' AND basis = 'permission';
  IF n <> 1 THEN RAISE EXCEPTION 'leadership reveal not logged (%).', n; END IF;

  -- hr: refused, requests, gets a grant ---------------------------------------------------------------
  EXECUTE format(as_user, hr.uid, hr.email);
  IF public.current_user_can_view_sensitive() THEN RAISE EXCEPTION 'hr should not view sensitive by default'; END IF;
  ok := false;
  BEGIN PERFORM public.reveal_sensitive_value('employee', guard.id, 'aadhaar_number', 'test');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'hr reveal must be refused'; END IF;
  ok := false;
  BEGIN PERFORM public.request_sensitive_view('employee', guard.id, 'aadhaar_number', '');
  EXCEPTION WHEN others THEN ok := position('why' in SQLERRM) > 0; END;
  IF NOT ok THEN RAISE EXCEPTION 'request without a reason must be refused'; END IF;
  req := public.request_sensitive_view('employee', guard.id, 'aadhaar_number', 'Bank KYC mismatch check');
  IF req IS NULL OR public.request_sensitive_view('employee', guard.id, 'aadhaar_number', 'Asking again please') <> req
  THEN RAISE EXCEPTION 'duplicate pending request must be reused'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.my_sensitive_access() WHERE request_id = req AND status = 'pending') THEN RAISE EXCEPTION 'pending request not listed'; END IF;
  -- own details are always visible to the person
  PERFORM public.reveal_sensitive_value('employee', hr.id, 'pan_number', 'own profile');
  IF NOT EXISTS (SELECT 1 FROM public.sensitive_reveal_log WHERE actor_candidate_id = hr.id AND subject_id = hr.id AND basis = 'self') THEN RAISE EXCEPTION 'self reveal not logged'; END IF;

  -- approvers were notified; leadership must give a reason to refuse, then approves
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = req::text AND title LIKE 'Approval needed:%') THEN RAISE EXCEPTION 'approvers not notified'; END IF;
  EXECUTE format(as_user, lead.uid, lead.email);
  ok := false;
  BEGIN PERFORM public.approval_decide(req, 'reject', '');
  EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'reject without a reason must be refused'; END IF;
  IF public.approval_decide(req, 'approve', 'ok for today') <> 'approved' THEN RAISE EXCEPTION 'approve failed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = req::text AND title LIKE 'Approved:%') THEN RAISE EXCEPTION 'requester not notified'; END IF;

  EXECUTE format(as_user, hr.uid, hr.email);
  v := public.reveal_sensitive_value('employee', guard.id, 'aadhaar_number', 'after approval');
  IF v IS DISTINCT FROM (SELECT nullif(aadhaar_number,'') FROM public.candidates WHERE id = guard.id) THEN RAISE EXCEPTION 'grant reveal wrong'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sensitive_reveal_log WHERE actor_candidate_id = hr.id AND subject_id = guard.id AND basis = 'grant' AND approval_request_id = req)
  THEN RAISE EXCEPTION 'grant reveal not logged'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.my_sensitive_access() WHERE request_id = req AND status = 'approved' AND expires_at > now() + interval '23 hours')
  THEN RAISE EXCEPTION 'grant window wrong'; END IF;
  ok := false;
  BEGIN PERFORM public.reveal_sensitive_value('employee', guard.id, 'pan_number', 'other field');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'grant must cover only the approved field'; END IF;
  -- an expired grant stops working
  UPDATE public.approval_requests SET decided_at = now() - interval '25 hours' WHERE id = req;
  ok := false;
  BEGIN PERFORM public.reveal_sensitive_value('employee', guard.id, 'aadhaar_number', 'late');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'expired grant must be refused'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
"""

finish = "COMMIT;" if "--apply" in sys.argv else "ROLLBACK;"
script = "BEGIN; SET LOCAL statement_timeout='60s';\n" + migration + (checks if finish == "ROLLBACK;" else "") + finish
result = subprocess.run(["psql", url, "-X", "-v", "ON_ERROR_STOP=1"], input=script, text=True,
                        env={**os.environ, "PGCONNECT_TIMEOUT": "15"}, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
if result.returncode:
    raise SystemExit("Sensitive view verification failed: " + result.stderr[-1500:])
print("Sensitive view verified; " + ("applied" if finish == "COMMIT;" else "rolled back"))
