-- Adding a driver to a Transport Manager's team was refused for everyone ("permission denied for function
-- effective_permissions_for"): the check ran as the caller, who may not call that internal helper. Run the check as
-- its owner. Who may add drivers is still decided by the table's policies and rbac_guard.
ALTER FUNCTION public.transport_team_member_check() SECURITY DEFINER;
