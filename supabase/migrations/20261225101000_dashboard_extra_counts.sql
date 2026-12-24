-- Dashboard transport / inventory tiles: only the three figures they show. Same rules as in
-- dashboard_counts, without its employee, contract, sheet and payroll scans (~0.9 s a call).
-- dashboard_counts stays for app versions still open.
CREATE OR REPLACE FUNCTION public.dashboard_extra_counts(p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'vehicles', (SELECT count(*) FROM vehicles),
    'fuelTotal', coalesce((SELECT sum(coalesce(amount, 0)) FROM vehicle_fuel_entries
                            WHERE entry_date >= p_start AND entry_date <= p_end), 0),
    'items', (SELECT count(*) FROM inv_items)
  );
$function$;

REVOKE ALL ON FUNCTION public.dashboard_extra_counts(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_extra_counts(date, date) TO authenticated, service_role;
