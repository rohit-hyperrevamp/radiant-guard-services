-- Agreement expiry alerts: ONE notice per person per day instead of one per site (20-Dec: 25,308 notices for 57 people).
-- Same people (candidate_gets_contract_expiry_alerts), same days setting, HR executives only their own sites.
-- One agreement keeps the old wording and link; several are summed up and open the renewals list.
CREATE OR REPLACE FUNCTION public.send_contract_expiry_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; _days integer[]; _on boolean; _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT days_before, enabled INTO _days, _on FROM public.contract_expiry_alert_settings LIMIT 1;
  IF _days IS NULL THEN _days := '{90,60,45,30,15,10,5,3,2,1}'; END IF;
  IF _on IS FALSE THEN RETURN 0; END IF;
  WITH base AS (
    SELECT cc.id, cc.contract_code, cc.unit_id, public.contract_due_date(cc.unit_id, COALESCE(cc.end_date, cc.expiry_date)) AS ends
      FROM public.client_contracts cc WHERE cc.record_type = 'client' AND cc.status = 'active'
  ), due AS (
    SELECT b.*, b.ends - _today AS days_left, u.name AS unit_name, u.code AS unit_code, cu.name AS org_name
      FROM base b JOIN public.units u ON u.id = b.unit_id LEFT JOIN public.customers cu ON cu.id = u.customer_id
     WHERE b.ends IS NOT NULL AND b.ends - _today = ANY(_days)
  ), logins AS MATERIALIZED (
    SELECT c.id AS cid, au.id AS user_id, c.role_key, c.unit_id FROM public.candidates c
      JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE c.status = 'active' AND EXISTS (SELECT 1 FROM due)
  ), people AS MATERIALIZED (
    SELECT * FROM logins l WHERE public.candidate_gets_contract_expiry_alerts(l.cid)
       -- once a day per person, however often this runs
       AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = l.user_id AND x.type LIKE 'contract\_expiry:%'
                        AND x.created_at >= _today::timestamp AT TIME ZONE 'Asia/Kolkata')
  ), pairs AS (
    SELECT DISTINCT p.user_id, d.* FROM people p JOIN due d ON p.role_key IS DISTINCT FROM 'hr_executive'
        OR d.unit_id = p.unit_id
        OR d.unit_id IN (SELECT cu2.unit_id FROM public.candidate_units cu2 WHERE cu2.candidate_id = p.cid)
  ), by_day AS (
    SELECT user_id, days_left, count(*) AS c FROM pairs GROUP BY 1, 2
  ), parts AS (
    SELECT user_id, string_agg(c || ' in ' || days_left || CASE WHEN days_left = 1 THEN ' day' ELSE ' days' END, ', ' ORDER BY days_left) AS txt
      FROM by_day GROUP BY 1
  ), tot AS (
    SELECT user_id, count(*) AS c, min(days_left) AS soonest, max(days_left) AS latest,
           (array_agg(unit_code || ' – ' || unit_name ORDER BY days_left, unit_code))[1:3] AS first3,
           (array_agg(id ORDER BY days_left, unit_code))[1] AS one
      FROM pairs GROUP BY 1
  ), ins AS (
    INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
    SELECT t.user_id, 'contract_expiry:' || t.soonest,
      CASE WHEN t.c = 1 THEN 'Agreement expiring in ' || t.soonest || CASE WHEN t.soonest = 1 THEN ' day' ELSE ' days' END
           ELSE t.c || ' agreements end soon' END,
      CASE WHEN t.c = 1 THEN d.unit_code || ' – ' || d.unit_name || COALESCE(' (' || d.org_name || ')', '')
             || ': the client agreement (contract ' || COALESCE(d.contract_code, '') || ') expires on '
             || to_char(d.ends, 'DD Mon YYYY') || '. Renew or extend it before then.'
           ELSE p.txt || '. First: ' || array_to_string(t.first3, ', ')
             || CASE WHEN t.c > 3 THEN ' and ' || (t.c - 3) || ' more' ELSE '' END
             || '. Open the list of agreements ending within ' || t.latest || CASE WHEN t.latest = 1 THEN ' day.' ELSE ' days.' END END,
      CASE WHEN t.c = 1 THEN '/admin/contracts/client-contracts?unit=' || d.unit_id ELSE '/admin/contracts/client-contracts?renewals=' || t.latest END,
      'client_contract', CASE WHEN t.c = 1 THEN d.id::text ELSE 'digest:' || _today END
      FROM tot t JOIN parts p USING (user_id) JOIN due d ON d.id = t.one
    RETURNING 1)
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.send_contract_expiry_alerts() FROM PUBLIC, anon, authenticated;
