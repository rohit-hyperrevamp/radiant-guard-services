-- Insurance / PUC expiry: one notice per person per paper type a day, not one per vehicle.
CREATE OR REPLACE FUNCTION public.send_vehicle_expiry_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 WITH ins AS (SELECT DISTINCT ON (i.vehicle_id) i.vehicle_id, i.id, i.end_date FROM vehicle_insurances i
              WHERE i.enabled IS NOT FALSE AND i.end_date IS NOT NULL ORDER BY i.vehicle_id, i.end_date DESC),
 puc AS (SELECT DISTINCT ON (p.vehicle_id) p.vehicle_id, p.id, p.expiry_date AS end_date FROM vehicle_pucs p
         WHERE p.enabled IS NOT FALSE AND p.expiry_date IS NOT NULL ORDER BY p.vehicle_id, p.expiry_date DESC),
 due AS (
  SELECT 'insurance' AS kind, 'insurance' AS word, x.*, x.end_date - today AS days_left FROM ins x WHERE x.end_date - today IN (30,15,7)
  UNION ALL SELECT 'puc', 'PUC', x.*, x.end_date - today FROM puc x WHERE x.end_date - today IN (30,15,7)),
 due_v AS MATERIALIZED (SELECT d.*, v.vehicle_number, coalesce(v.name,'') AS vname FROM due d JOIN vehicles v ON v.id = d.vehicle_id AND v.enabled IS NOT FALSE),
 tot AS (SELECT kind, word, count(*) AS c, min(days_left) AS soonest, (array_agg(id ORDER BY days_left))[1] AS one,
           string_agg(vehicle_number || ' on ' || to_char(end_date, 'DD Mon YYYY'), ', ' ORDER BY days_left, vehicle_number) AS list
           FROM due_v GROUP BY 1, 2),
 logins AS MATERIALIZED (
  SELECT c.id AS cid, au.id AS user_id FROM candidates c JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE EXISTS (SELECT 1 FROM due_v) AND c.is_enabled AND coalesce(c.status,'') IN ('active','approved')),
 people AS MATERIALIZED (SELECT DISTINCT user_id FROM logins WHERE public.candidate_gets_vehicle_expiry_alerts(cid)),
 ins_n AS (
  INSERT INTO notifications (user_id, type, title, message, link, entity_type, entity_id)
  SELECT p.user_id, 'vehicles_expiry_' || t.kind || ':' || t.soonest,
   CASE WHEN t.c = 1 THEN upper(left(t.word,1)) || substr(t.word,2) || ' ends in ' || t.soonest || ' days'
        ELSE upper(left(t.word,1)) || substr(t.word,2) || ' ends soon for ' || t.c || ' vehicles' END,
   CASE WHEN t.c = 1 THEN d.vehicle_number || CASE WHEN d.vname <> '' THEN ' (' || d.vname || ')' ELSE '' END || ': '
          || t.word || ' ends on ' || to_char(d.end_date,'DD Mon YYYY') || '. Renew it before then.'
        ELSE left(t.list, 400) || '. Renew them before then.' END,
   CASE t.kind WHEN 'insurance' THEN '/admin/vehicles/insurances?status=due' ELSE '/admin/vehicles/pucs?status=due' END,
   'vehicle_' || t.kind, CASE WHEN t.c = 1 THEN d.id::text ELSE 'digest:' || today END
  FROM people p CROSS JOIN tot t JOIN due_v d ON d.id = t.one AND d.kind = t.kind
  WHERE NOT EXISTS (SELECT 1 FROM notifications x WHERE x.user_id = p.user_id AND x.type LIKE 'vehicles\_expiry\_' || t.kind || ':%'
                    AND x.created_at >= today::timestamp AT TIME ZONE 'Asia/Kolkata')
  RETURNING 1)
 SELECT count(*) INTO n FROM ins_n;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.send_vehicle_expiry_alerts() FROM PUBLIC, anon, authenticated;

-- Stock: the same low-stock / cap notice came every morning. Now: when it gets worse, else once a week.
-- All places over their cap go in one notice per person.
CREATE OR REPLACE FUNCTION public.inv_send_stock_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today text := to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD'); n int := 0; low int; names text; staff uuid[]; last_low int;
BEGIN
  IF coalesce((SELECT (s.value->>'enabled')::boolean FROM public.inv_settings s WHERE s.key = 'low_stock_alert'), true) IS NOT TRUE THEN RETURN 0; END IF;
  staff := ARRAY(SELECT public.inv_staff_user_ids('stock_report'));
  SELECT count(*) INTO low FROM public.inv_low_stock_rows();
  SELECT max(substring(title FROM '(\d+) size')::int) INTO last_low FROM public.notifications
   WHERE user_id = ANY (staff) AND entity_type = 'inventory_low_stock' AND created_at > now() - interval '6 days 12 hours';
  IF low > coalesce(last_low, 0) THEN
    SELECT string_agg(x.item_name || CASE WHEN x.size_value <> '' THEN ' ' || x.size_value ELSE '' END || ' (' || x.qty || ')', ', ')
      INTO names FROM (SELECT * FROM public.inv_low_stock_rows() ORDER BY qty LIMIT 8) x;
    INSERT INTO public.notifications(user_id, type, title, message, link, entity_type, entity_id)
    SELECT DISTINCT u, 'inventory_stock', 'Low stock at HQ · ' || low || CASE WHEN low = 1 THEN ' size' ELSE ' sizes' END, names,
           '/admin/inventory/stock?low=1', 'inventory_low_stock', 'low:' || today
      FROM unnest(staff) u WHERE u IS NOT NULL;
    n := n + 1;
  END IF;

  WITH vals AS (
    SELECT b.location_type AS kind, b.location_id AS id, sum(b.qty * coalesce(i.standard_issue_price, 0)) AS val
      FROM public.inv_stock_balances b JOIN public.inv_items i ON i.id = b.item_id
     WHERE b.location_type IN ('branch','field_officer') AND b.qty > 0 GROUP BY 1, 2
  ), st AS (
    SELECT v.kind, v.id, v.val, coalesce(own.max_value, def.max_value, 0) AS mx,
           CASE WHEN coalesce(own.max_value, def.max_value, 0) > 0 AND v.val >= coalesce(own.max_value, def.max_value) THEN 'red'
                WHEN coalesce(own.min_value, def.min_value, 0) > 0 AND v.val >= coalesce(own.min_value, def.min_value) THEN 'amber' END AS s
      FROM vals v LEFT JOIN public.inv_caps own ON own.scope_type = v.kind AND own.scope_id = v.id
      LEFT JOIN public.inv_caps def ON def.scope_type = v.kind AND def.scope_id IS NULL
  ), who AS (
    SELECT DISTINCT u, st.*, 'cap:' || st.kind || ':' || st.id || ':' || st.s AS k
      FROM st, unnest(staff || ARRAY(SELECT public.inv_location_user_ids(st.kind, st.id))) u WHERE st.s IS NOT NULL AND u IS NOT NULL
  ), fresh AS (
    SELECT w.* FROM who w WHERE NOT EXISTS (
      SELECT 1 FROM public.notifications x WHERE x.user_id = w.u AND x.entity_type = 'inventory_cap'
         AND x.created_at > now() - interval '6 days 12 hours' AND position(w.k IN x.entity_id) > 0)
  ), ins AS (
    INSERT INTO public.notifications(user_id, type, title, message, link, entity_type, entity_id)
    SELECT u, 'inventory_cap',
      CASE WHEN count(*) > 1 THEN count(*) || ' places at or near their stock cap'
           WHEN min(s) = 'red' THEN 'Stock cap exceeded: ' || coalesce(min(public.inv_location_label(kind, id)), '')
           ELSE 'Stock cap nearing: ' || coalesce(min(public.inv_location_label(kind, id)), '') END,
      CASE WHEN count(*) > 1 THEN left(string_agg(coalesce(public.inv_location_label(kind, id), 'Place') || CASE WHEN s = 'red' THEN ' (over)' ELSE ' (near)' END, ', ' ORDER BY s DESC, val DESC), 400)
           ELSE format('Holding ₹%s of stock (cap ₹%s).', round(min(val)), round(min(mx))) END,
      '/admin/inventory/caps', 'inventory_cap', string_agg(k, ',') || ',' || today
      FROM fresh GROUP BY u
    RETURNING 1)
  SELECT n + count(*) INTO n FROM ins;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.inv_send_stock_alerts() FROM PUBLIC, anon, authenticated;
