-- Driver FASTag card showed "Balance: not known" after a toll with the message balance typed in:
-- it read only vehicle_fastags. Use the newest of the register balance and the last reported message balance.
CREATE OR REPLACE FUNCTION public.transport_my_vehicles()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 WITH me AS (SELECT public.current_user_candidate_id() cid),
 ok AS (SELECT 1 FROM me WHERE auth.uid() IS NOT NULL AND (public.transport_is_driver(me.cid) OR public.current_user_module_access('vehicles','view'))),
 mine AS (
  SELECT t.vehicle_id, min(t.trip_date) d FROM driver_trips t, me
  WHERE t.driver_id=me.cid AND t.vehicle_id IS NOT NULL
    AND t.status IN ('pending','acknowledged','accepted','started')
    AND t.trip_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 1
  GROUP BY t.vehicle_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id', v.id, 'vehicle_number', v.vehicle_number, 'name', coalesce(v.name,''), 'fuel_type', coalesce(v.fuel_type,''),
   'on_my_trip', m.vehicle_id IS NOT NULL,
   -- Newest known balance: the FASTag register or the balance a driver read from the last toll/recharge message.
   'fastag_balance', (SELECT b.bal FROM (
       SELECT f.balance bal, f.updated_at at FROM vehicle_fastags f WHERE f.vehicle_id=v.id AND f.enabled IS NOT FALSE AND f.balance IS NOT NULL
       UNION ALL
       SELECT x.balance_after, x.happened_at FROM fastag_transactions x WHERE x.vehicle_id=v.id AND x.balance_after IS NOT NULL
     ) b ORDER BY b.at DESC NULLS LAST LIMIT 1)
  ) ORDER BY (m.vehicle_id IS NULL), m.d, v.vehicle_number), '[]'::jsonb)
 FROM vehicles v LEFT JOIN mine m ON m.vehicle_id=v.id
 WHERE v.enabled IS NOT FALSE AND EXISTS (SELECT 1 FROM ok);
$function$;
