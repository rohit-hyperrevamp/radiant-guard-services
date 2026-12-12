"""Shared runner for the Uniform Manager migration tests (rollback-first).

Each test applies the inventory migrations 20261212150000..its own file in
order inside one transaction, runs its assertion SQL, then ROLLBACK (COMMIT
only with --apply). Needs RADIANT_PROD_DB_URL and psql on PATH.
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIGRATIONS = [
    "20261212150000_inv_core_lockdown.sql",
    "20261212150100_inv_variants_costs.sql",
    "20261212150200_inv_purchase_orders.sql",
    "20261212150300_inv_transfers.sql",
    "20261212150400_inv_guard_handover.sql",
    "20261212150500_inv_requests.sql",
    "20261212150600_inv_reports_alerts.sql",
    "20261212150700_inv_followups.sql",
]


def run(upto: str, checks: str, label: str) -> None:
    url = os.environ.get("RADIANT_PROD_DB_URL")
    if not url:
        raise SystemExit("Production connection is unavailable")
    files = MIGRATIONS[: MIGRATIONS.index(upto) + 1]
    body = "\n".join((ROOT / "db/prod-migrations" / f).read_text() for f in files)
    finish = "COMMIT;" if "--apply" in sys.argv else "ROLLBACK;"
    script = "BEGIN; SET LOCAL statement_timeout='120s';\n" + body + "\n" + checks + "\n" + finish
    result = subprocess.run(
        ["psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1"], input=script, text=True,
        env={**os.environ, "PGCONNECT_TIMEOUT": "15"}, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    if result.returncode:
        raise SystemExit(f"{label} verification failed: " + result.stderr[-2000:])
    notices = [l for l in result.stderr.splitlines() if "NOTICE" in l]
    for n in notices:
        print(n)
    print(f"{label} verified; " + ("applied" if finish == "COMMIT;" else "rolled back"))
