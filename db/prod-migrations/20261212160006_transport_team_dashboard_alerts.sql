-- Drivers register (team mapping in the UI), the small leadership card on the
-- main dashboard, and daily insurance / PUC expiry alerts (30 / 15 / 7 days).

-- Team mapping: Drivers editors add / remove drivers in a manager's team.
GRANT INSERT, DELETE ON public.transport_team_members TO authenticated;
DROP POLICY IF EXISTS transport_team_read ON public.transport_team_members;
CREATE POLICY transport_team_read ON public.transport_team_members FOR SELECT TO authenticated USING (
 (select public.guard_absence_access_allowed()) AND (
  manager_id = (select public.current_user_candidate_id()) OR driver_id = (select public.current_user_candidate_id())
  OR (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','drivers','view'))));
DROP POLICY IF EXISTS transport_team_insert ON public.transport_team_members;
CREATE POLICY transport_team_insert ON public.transport_team_members FOR INSERT TO authenticated WITH CHECK (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','drivers','edit')));
DROP POLICY IF EXISTS transport_team_delete ON public.transport_team_members;
CREATE POLICY transport_team_delete ON public.transport_team_members FOR DELETE TO authenticated USING (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','drivers','edit')));
DROP TRIGGER IF EXISTS rbac_guard ON public.transport_team_members;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.transport_team_members
 FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','drivers','edit_only');
CREATE OR REPLACE FUNCTION public.transport_team_member_check()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.manager_id = NEW.driver_id THEN RAISE EXCEPTION 'A manager cannot be in his own driver team'; END IF;
 IF NOT EXISTS (SELECT 1 FROM candidates WHERE id=NEW.manager_id AND is_enabled AND status IN ('active','approved')) THEN
  RAISE EXCEPTION 'Choose an active employee as Transport Manager';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_transport_team_member_check ON public.transport_team_members;
CREATE TRIGGER a_transport_team_member_check BEFORE INSERT ON public.transport_team_members
 FOR EACH ROW EXECUTE FUNCTION public.transport_team_member_check();

-- The driver's own Transport Manager(s), name and phone, for his phone home.
CREATE OR REPLACE FUNCTION public.transport_my_managers()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.full_name,'mobile',m.mobile) ORDER BY m.full_name),'[]'::jsonb)
 FROM transport_team_members t JOIN candidates m ON m.id=t.manager_id AND m.is_enabled AND m.status IN ('active','approved')
 WHERE auth.uid() IS NOT NULL AND t.driver_id = public.current_user_candidate_id();
$$;
REVOKE ALL ON FUNCTION public.transport_my_managers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_my_managers() TO authenticated;

-- Drivers register: details, manager, today's attendance, today's trip and
-- money still owed. Drivers / Trips viewers only.
CREATE OR REPLACE FUNCTION public.transport_drivers_register()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','drivers','view')
   OR public.current_user_has_permission('vehicles','trips','view')) THEN
  RAISE EXCEPTION 'You cannot see the drivers register' USING ERRCODE='42501';
 END IF;
 WITH ids AS (SELECT public.transport_driver_ids() id),
 rows AS (
  SELECT c.id, c.full_name, c.employee_code, c.mobile, c.photo_thumb_url, coalesce(d.name,'') designation, coalesce(u.name,'') unit_name,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.full_name,'mobile',m.mobile) ORDER BY m.full_name),'[]'::jsonb)
     FROM transport_team_members t JOIN candidates m ON m.id=t.manager_id WHERE t.driver_id=c.id) managers,
   p.check_in_at, p.check_out_at,
   (p.check_in_at IS NOT NULL OR EXISTS (SELECT 1 FROM attendance_entries e LEFT JOIN attendance_codes a ON a.code=e.code
      WHERE e.candidate_id=c.id AND e.entry_date=today AND coalesce(a.counts_as_present,false))) present,
   (SELECT jsonb_build_object('id',t.id,'status',t.status,'to_location',t.to_location,'purpose_kind',t.purpose_kind,'start_time',t.start_time,'vehicle_number',v.vehicle_number)
     FROM driver_trips t LEFT JOIN vehicles v ON v.id=t.vehicle_id
     WHERE t.driver_id=c.id AND t.trip_date=today AND t.status IN ('pending','accepted','started')
     ORDER BY CASE t.status WHEN 'started' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, t.start_time NULLS LAST LIMIT 1) trip,
   (SELECT count(*) FROM driver_trips t WHERE t.driver_id=c.id AND t.status='completed' AND t.trip_date >= today - 30) trips_30d,
   (SELECT coalesce(sum(e.amount),0) FROM vehicle_fuel_entries e WHERE e.submitted_by=c.id AND e.status='submitted') to_review,
   (SELECT coalesce(sum(e.amount),0) FROM vehicle_fuel_entries e WHERE e.submitted_by=c.id AND e.status='approved' AND public.vehicle_expense_reimbursable(e.payment_mode)) owed
  FROM candidates c JOIN ids ON ids.id=c.id
  LEFT JOIN designations d ON d.id=c.designation_id LEFT JOIN units u ON u.id=c.unit_id
  LEFT JOIN self_attendance_punches p ON p.candidate_id=c.id AND p.punch_date=today
 ),
 mgrs AS (
  SELECT m.id, m.full_name, m.mobile, m.employee_code, coalesce(d.name,'') designation, count(t.driver_id) drivers
  FROM transport_team_members t JOIN candidates m ON m.id=t.manager_id LEFT JOIN designations d ON d.id=m.designation_id
  GROUP BY m.id, m.full_name, m.mobile, m.employee_code, d.name
 )
 SELECT jsonb_build_object(
  'drivers', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.full_name, r.id) FROM rows r),'[]'::jsonb),
  'managers', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.full_name) FROM mgrs m),'[]'::jsonb)) INTO out;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.transport_drivers_register() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_drivers_register() TO authenticated;

-- Small leadership card: vehicles added / taken out of use recently,
-- insurance / PUC ending in 30 days (or already ended), money waiting.
CREATE OR REPLACE FUNCTION public.transport_dashboard_summary(_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH ok AS (SELECT 1 WHERE auth.uid() IS NOT NULL AND public.current_user_module_access('vehicles','view')),
 today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date d),
 ins AS (SELECT DISTINCT ON (i.vehicle_id) i.vehicle_id, i.end_date FROM vehicle_insurances i JOIN vehicles v ON v.id=i.vehicle_id AND v.enabled IS NOT FALSE
         WHERE i.enabled IS NOT FALSE AND i.end_date IS NOT NULL ORDER BY i.vehicle_id, i.end_date DESC),
 puc AS (SELECT DISTINCT ON (p.vehicle_id) p.vehicle_id, p.expiry_date end_date FROM vehicle_pucs p JOIN vehicles v ON v.id=p.vehicle_id AND v.enabled IS NOT FALSE
         WHERE p.enabled IS NOT FALSE AND p.expiry_date IS NOT NULL ORDER BY p.vehicle_id, p.expiry_date DESC),
 due AS (
  SELECT 'insurance' kind, x.vehicle_id, x.end_date FROM ins x, today WHERE x.end_date <= today.d + 30
  UNION ALL SELECT 'puc', x.vehicle_id, x.end_date FROM puc x, today WHERE x.end_date <= today.d + 30
 )
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM ok) THEN NULL ELSE jsonb_build_object(
  'active', (SELECT count(*) FROM vehicles WHERE enabled IS NOT FALSE),
  'added', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'vehicle_number',vehicle_number,'name',name,'at',created_at) ORDER BY created_at DESC),'[]'::jsonb)
            FROM vehicles WHERE created_at >= now() - make_interval(days => _days)),
  'removed', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'vehicle_number',vehicle_number,'name',name,'at',disabled_at) ORDER BY disabled_at DESC),'[]'::jsonb)
            FROM vehicles WHERE enabled IS FALSE AND disabled_at >= now() - make_interval(days => _days)),
  'expiring', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind',d.kind,'vehicle_id',d.vehicle_id,'vehicle_number',v.vehicle_number,'end_date',d.end_date) ORDER BY d.end_date),'[]'::jsonb)
            FROM due d JOIN vehicles v ON v.id=d.vehicle_id),
  'to_review', (SELECT jsonb_build_object('count',count(*),'amount',coalesce(sum(amount),0)) FROM vehicle_fuel_entries WHERE status='submitted'),
  'owed', (SELECT jsonb_build_object('count',count(*),'amount',coalesce(sum(amount),0)) FROM vehicle_fuel_entries
            WHERE status='approved' AND public.vehicle_expense_reimbursable(payment_mode)),
  'recharges_open', (SELECT count(*) FROM fastag_recharge_requests WHERE status IN ('requested','acknowledged'))
 ) END;
$$;
REVOKE ALL ON FUNCTION public.transport_dashboard_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_dashboard_summary(integer) TO authenticated;

-- Who gets vehicle expiry alerts: an explicit vehicles::expiry_alerts row
-- decides; without one, anyone who can view Transport.
CREATE OR REPLACE FUNCTION public.candidate_gets_vehicle_expiry_alerts(_candidate_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE
  WHEN (SELECT role_key FROM candidates WHERE id=_candidate_id) IN ('admin','super_admin') THEN
   coalesce((SELECT p.can_view FROM public.effective_permissions_for(_candidate_id) p WHERE p.module_key='vehicles' AND p.sub_module_key='expiry_alerts' LIMIT 1), true)
  ELSE coalesce(
   (SELECT p.can_view FROM public.effective_permissions_for(_candidate_id) p WHERE p.module_key='vehicles' AND p.sub_module_key='expiry_alerts' LIMIT 1),
   EXISTS (SELECT 1 FROM public.effective_permissions_for(_candidate_id) p WHERE p.module_key='vehicles' AND p.can_view))
 END;
$$;
REVOKE ALL ON FUNCTION public.candidate_gets_vehicle_expiry_alerts(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.send_vehicle_expiry_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 WITH ins AS (SELECT DISTINCT ON (i.vehicle_id) i.vehicle_id, i.id, i.end_date FROM vehicle_insurances i
              WHERE i.enabled IS NOT FALSE AND i.end_date IS NOT NULL ORDER BY i.vehicle_id, i.end_date DESC),
 puc AS (SELECT DISTINCT ON (p.vehicle_id) p.vehicle_id, p.id, p.expiry_date end_date FROM vehicle_pucs p
         WHERE p.enabled IS NOT FALSE AND p.expiry_date IS NOT NULL ORDER BY p.vehicle_id, p.expiry_date DESC),
 due AS (
  SELECT 'insurance' kind, x.id, x.vehicle_id, x.end_date, x.end_date - today days_left FROM ins x WHERE x.end_date - today IN (30,15,7)
  UNION ALL SELECT 'puc', x.id, x.vehicle_id, x.end_date, x.end_date - today FROM puc x WHERE x.end_date - today IN (30,15,7)
 ),
 due_v AS (SELECT d.*, v.vehicle_number, coalesce(v.name,'') vname FROM due d JOIN vehicles v ON v.id=d.vehicle_id AND v.enabled IS NOT FALSE),
 logins AS MATERIALIZED (
  SELECT c.id cid, au.id user_id FROM candidates c JOIN auth.users au ON au.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE EXISTS (SELECT 1 FROM due_v) AND c.is_enabled AND coalesce(c.status,'') IN ('active','approved')
 ),
 people AS MATERIALIZED (SELECT user_id FROM logins WHERE public.candidate_gets_vehicle_expiry_alerts(cid)),
 ins_n AS (
  INSERT INTO notifications (user_id, type, title, message, link, entity_type, entity_id)
  SELECT p.user_id, 'vehicles_expiry_' || d.kind || ':' || d.days_left,
   CASE d.kind WHEN 'insurance' THEN 'Insurance' ELSE 'PUC' END || ' ends in ' || d.days_left || ' days',
   d.vehicle_number || CASE WHEN d.vname <> '' THEN ' (' || d.vname || ')' ELSE '' END || ': '
     || CASE d.kind WHEN 'insurance' THEN 'insurance' ELSE 'PUC' END || ' ends on ' || to_char(d.end_date,'DD Mon YYYY') || '. Renew it before then.',
   CASE d.kind WHEN 'insurance' THEN '/admin/vehicles/insurances?status=due' ELSE '/admin/vehicles/pucs?status=due' END,
   'vehicle_' || d.kind, d.id::text
  FROM people p CROSS JOIN due_v d
  WHERE NOT EXISTS (SELECT 1 FROM notifications x WHERE x.user_id=p.user_id AND x.entity_id=d.id::text
                    AND x.type='vehicles_expiry_' || d.kind || ':' || d.days_left AND x.created_at > now() - interval '20 hours')
  RETURNING 1)
 SELECT count(*) INTO n FROM ins_n;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.send_vehicle_expiry_alerts() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
 PERFORM cron.unschedule('vehicle-expiry-alerts') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname='vehicle-expiry-alerts');
 PERFORM cron.schedule('vehicle-expiry-alerts', '45 3 * * *', 'SELECT public.send_vehicle_expiry_alerts();');
END $$;

NOTIFY pgrst, 'reload schema';
