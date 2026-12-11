"""Rollback-first verification of finance calculation version 5."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
url = os.environ.get("RADIANT_PROD_DB_URL")
if not url:
    raise SystemExit("Production connection is unavailable")
migration = (ROOT / "db/prod-migrations/20261212010000_finance_calculation_version_5.sql").read_text()
checks = """
DO $$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.claim_finance_totals(integer)'::regprocedure) INTO definition;
 IF position('calculation_version<5' in definition)=0 THEN RAISE EXCEPTION 'claim must require calculation 5'; END IF;
 SELECT pg_get_functiondef('public.dispatch_finance_refresh()'::regprocedure) INTO definition;
 IF position('calculation_version<5' in definition)=0 THEN RAISE EXCEPTION 'dispatch must require calculation 5'; END IF;
 SELECT pg_get_functiondef('public.publish_finance_totals(jsonb)'::regprocedure) INTO definition;
 IF position('::integer>=5' in definition)=0 OR position(',0)<5' in definition)=0 THEN RAISE EXCEPTION 'publish must reject version-4 calculations'; END IF;
 IF has_function_privilege('authenticated','public.publish_finance_totals(jsonb)','EXECUTE')
 OR has_function_privilege('anon','public.publish_finance_totals(jsonb)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.publish_finance_totals(jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Existing privileged publication boundary must be retained'; END IF;
END $$;
"""
finish = "COMMIT;" if "--apply" in sys.argv else "ROLLBACK;"
result = subprocess.run(["psql", url, "-X", "-v", "ON_ERROR_STOP=1"], input="BEGIN; SET LOCAL statement_timeout='30s';\n" + migration + checks + finish, text=True, env={**os.environ, "PGCONNECT_TIMEOUT": "15"}, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
if result.returncode:
    raise SystemExit("Finance version 5 verification failed: " + result.stderr[-1200:])
print("Finance version 5 verified; " + ("applied" if finish == "COMMIT;" else "rolled back"))
