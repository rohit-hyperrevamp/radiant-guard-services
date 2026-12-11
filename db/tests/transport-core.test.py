"""Rollback-first verification of 20261212160001_transport_core."""
from transport_test_common import as_user, run

run("Transport core", "20261212160001", r"""
DO $$
BEGIN
 IF (SELECT public FROM storage.buckets WHERE id='transport-files') IS DISTINCT FROM false THEN RAISE EXCEPTION 'transport-files must be private'; END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND policyname='Authenticated read vehicle-fuel-proofs') THEN RAISE EXCEPTION 'old world-readable fuel proof policy must be gone'; END IF;
 IF (SELECT count(*) FROM role_permissions WHERE module_key='vehicles' AND sub_module_key='drivers')
    <> (SELECT count(*) FROM role_permissions WHERE module_key='vehicles' AND sub_module_key='trips') THEN RAISE EXCEPTION 'drivers sub-module must mirror trips'; END IF;
 IF has_function_privilege('authenticated','public.transport_manager_user_ids(uuid)','EXECUTE') THEN RAISE EXCEPTION 'manager user ids must stay private'; END IF;
 IF NOT public.transport_is_driver(current_setting('t.driver')::uuid) THEN RAISE EXCEPTION 'mapped driver must count as driver'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.transport_manager_user_ids(current_setting('t.driver')::uuid) u WHERE u=current_setting('t.manager_uid')::uuid) THEN RAISE EXCEPTION 'driver manager must be notified'; END IF;
 IF (SELECT tgfoid::regproc::text FROM pg_trigger WHERE tgname='rbac_guard' AND tgrelid='public.vehicle_fuel_entries'::regclass) <> 'transport_rbac_guard' THEN RAISE EXCEPTION 'expense guard not replaced'; END IF;
END $$;
""" + as_user("driver_uid") + r"""
DO $$
BEGIN
 IF jsonb_array_length(public.transport_my_vehicles()) = 0 THEN RAISE EXCEPTION 'driver must see vehicles to pick'; END IF;
 IF (public.transport_my_vehicles()->0) ? 'insurance_end' THEN RAISE EXCEPTION 'driver vehicle list must stay minimal'; END IF;
END $$;
""")
