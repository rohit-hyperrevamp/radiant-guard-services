"""Shared runner for the rollback-first Transport migration tests.

Each test applies the Transport migrations up to its own (they build on each
other), runs its checks as real users (driver / Transport Manager) inside the
same transaction, and rolls back unless --apply is given.
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIGRATIONS = [
    "20261212160001_transport_core.sql",
    "20261212160002_transport_expenses.sql",
    "20261212160003_transport_trips.sql",
    "20261212160004_transport_service_documents.sql",
    "20261212160005_transport_fastag.sql",
    "20261212160006_transport_team_dashboard_alerts.sql",
    "20261212160007_transport_driver_role_access.sql",
]

# Picks a mapped driver with a login and his Transport Manager (psql variables
# :driver, :driver_uid, :manager, :manager_uid, :vehicle).
PEOPLE = r"""
SELECT t.driver_id AS driver, public.get_user_id_by_candidate(t.driver_id) AS driver_uid,
       t.manager_id AS manager, public.get_user_id_by_candidate(t.manager_id) AS manager_uid
FROM public.transport_team_members t JOIN public.candidates c ON c.id=t.driver_id AND c.is_enabled AND c.status='active'
WHERE public.get_user_id_by_candidate(t.driver_id) IS NOT NULL AND public.get_user_id_by_candidate(t.manager_id) IS NOT NULL
ORDER BY c.full_name LIMIT 1 \gset
SELECT id AS vehicle FROM public.vehicles WHERE enabled IS NOT FALSE ORDER BY vehicle_number LIMIT 1 \gset
SELECT id AS vehicle2 FROM public.vehicles WHERE enabled IS NOT FALSE ORDER BY vehicle_number OFFSET 1 LIMIT 1 \gset
-- DO blocks cannot read psql variables: expose them as t.* settings.
SELECT set_config('t.driver', :'driver', true), set_config('t.driver_uid', :'driver_uid', true),
       set_config('t.manager', :'manager', true), set_config('t.manager_uid', :'manager_uid', true),
       set_config('t.vehicle', :'vehicle', true), set_config('t.vehicle2', :'vehicle2', true);
"""


def as_user(var: str) -> str:
    """psql lines that switch to the API role as the given user uid variable."""
    return (
        "RESET ROLE;\n"
        f"SELECT set_config('request.jwt.claim.sub', :'{var}', true), set_config('request.jwt.claim.role','authenticated',true),\n"
        f" set_config('request.jwt.claims', json_build_object('sub', :'{var}', 'role','authenticated')::text, true);\n"
        "SET LOCAL ROLE authenticated;\n"
    )


def run(name: str, upto: str, checks: str) -> None:
    url = os.environ.get("RADIANT_PROD_DB_URL")
    if not url:
        raise SystemExit("Production connection is unavailable")
    sql = ["BEGIN; SET LOCAL statement_timeout='60s'; SET LOCAL client_min_messages=warning; SET LOCAL lock_timeout='10s'; SET idle_in_transaction_session_timeout='20s';"]
    for m in MIGRATIONS:
        sql.append((ROOT / "db/prod-migrations" / m).read_text())
        if m.startswith(upto):
            break
    sql.append(PEOPLE)
    sql.append(checks)
    sql.append("RESET ROLE;")
    finish = "COMMIT;" if "--apply" in sys.argv else "ROLLBACK;"
    sql.append(finish)
    result = subprocess.run(
        ["psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1"],
        input="\n".join(sql), text=True,
        env={**os.environ, "PGCONNECT_TIMEOUT": "15"},
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )
    if result.returncode:
        raise SystemExit(f"{name} verification failed: " + result.stderr[-1500:])
    print(f"{name} verified; " + ("applied" if finish == "COMMIT;" else "rolled back"))
