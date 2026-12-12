-- Driver FASTag card showed "Balance: not known" after a toll with the message balance typed in:
-- it read only vehicle_fastags. Vehicles without a FASTag account now use the last reported message balance
-- plus later recharges minus later tolls.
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
   -- A FASTag account keeps the balance itself (tolls and recharges update it). Without one, start
   -- from the balance the driver last read from a toll message and apply later recharges/tolls.
   'fastag_balance', coalesce(
     (SELECT f.balance FROM vehicle_fastags f WHERE f.vehicle_id=v.id AND f.enabled IS NOT FALSE ORDER BY f.updated_at DESC LIMIT 1),
     (SELECT a.balance_after + coalesce((
         SELECT sum(CASE WHEN y.kind='recharge' THEN y.amount ELSE -y.amount END)
         FROM fastag_transactions y
         WHERE y.vehicle_id=v.id AND (y.happened_at, y.created_at) > (a.happened_at, a.created_at)), 0)
      FROM fastag_transactions a
      WHERE a.vehicle_id=v.id AND a.balance_after IS NOT NULL
      ORDER BY a.happened_at DESC, a.created_at DESC LIMIT 1))
  ) ORDER BY (m.vehicle_id IS NULL), m.d, v.vehicle_number), '[]'::jsonb)
 FROM vehicles v LEFT JOIN mine m ON m.vehicle_id=v.id
 WHERE v.enabled IS NOT FALSE AND EXISTS (SELECT 1 FROM ok);
$function$;
