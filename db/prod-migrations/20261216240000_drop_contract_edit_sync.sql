-- Owner 16-Dec (19:15 IST): today's contract-screen changes undone; the "Edit syncs the rate in force"
-- rule from 20261216230000 is removed (BFL rates were put back to their 16:45 state, backup _bak_bfl_revert_1645_20261216).
DROP TRIGGER IF EXISTS zz_contract_resource_sync_rate_in_force ON public.contract_resources;
DROP FUNCTION IF EXISTS public.contract_resource_sync_rate_in_force();
