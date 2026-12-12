-- Transport core: who is a driver / a transport manager, one private bucket for
-- every transport file (signed links only), a guard that lets the driver
-- self-service RPCs write while every other write still follows Access Control,
-- and the new "Drivers" sub-module (copied from Trips so nobody loses access).

-- A driver is an active, enabled employee with the Driver designation or one
-- mapped as a driver in a transport team (data, not a role check).
CREATE OR REPLACE FUNCTION public.transport_is_driver(_cid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT _cid IS NOT NULL AND EXISTS (
  SELECT 1 FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id
  WHERE c.id=_cid AND c.is_enabled AND c.status IN ('active','approved')
    AND (lower(trim(coalesce(d.name,'')))='driver' OR EXISTS (SELECT 1 FROM transport_team_members t WHERE t.driver_id=c.id)));
$$;

CREATE OR REPLACE FUNCTION public.transport_driver_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT c.id FROM candidates c LEFT JOIN designations d ON d.id=c.designation_id
 WHERE c.is_enabled AND c.status IN ('active','approved')
   AND (lower(trim(coalesce(d.name,'')))='driver' OR EXISTS (SELECT 1 FROM transport_team_members t WHERE t.driver_id=c.id));
$$;

-- Login user ids of the transport managers for a driver: his team managers, or
-- every mapped transport manager when he is not in a team yet.
CREATE OR REPLACE FUNCTION public.transport_manager_user_ids(_driver uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH mine AS (SELECT DISTINCT manager_id FROM transport_team_members WHERE driver_id=_driver),
 pick AS (
  SELECT manager_id FROM mine
  UNION
  SELECT DISTINCT t.manager_id FROM transport_team_members t WHERE NOT EXISTS (SELECT 1 FROM mine)
 )
 SELECT DISTINCT u FROM (SELECT public.get_user_id_by_candidate(p.manager_id) u FROM pick p
   JOIN candidates m ON m.id=p.manager_id AND m.is_enabled AND m.status IN ('active','approved')) x
 WHERE u IS NOT NULL;
$$;

-- Notify helper used by every transport event (never fails the caller's write).
CREATE OR REPLACE FUNCTION public.transport_notify(_user uuid, _type text, _title text, _message text, _link text, _entity_type text, _entity_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _user IS NULL THEN RETURN; END IF;
 INSERT INTO notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
 VALUES (_user, CASE WHEN auth.uid() IS DISTINCT FROM _user THEN auth.uid() END, _type, _title, coalesce(_message,''), coalesce(_link,''), coalesce(_entity_type,''), coalesce(_entity_id,''));
EXCEPTION WHEN others THEN NULL;
END $$;
REVOKE ALL ON FUNCTION public.transport_notify(uuid,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;

-- Same rule as enforce_rbac_table_permission (Access Control decides; refuse only
-- when it withholds), except writes made inside the transport self-service RPCs,
-- which check the driver themselves and set app.transport_self_service.
-- Third argument 'edit_only': removing a row needs Edit (team mapping).
CREATE OR REPLACE FUNCTION public.transport_rbac_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _act text := CASE WHEN TG_OP='DELETE' AND coalesce(TG_ARGV[2],'')<>'edit_only' THEN 'delete' ELSE 'edit' END;
BEGIN
 IF coalesce(current_setting('app.transport_self_service', true),'')='on' THEN RETURN COALESCE(NEW,OLD); END IF;
 IF auth.uid() IS NULL OR public.is_admin_user() THEN RETURN COALESCE(NEW,OLD); END IF;
 IF public.current_user_action_allowed(TG_ARGV[0], TG_ARGV[1], _act) IS FALSE THEN
  RAISE EXCEPTION 'You do not have % access here', _act USING ERRCODE='42501';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;

DROP TRIGGER IF EXISTS rbac_guard ON public.vehicles;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','vehicle_inventory');
DROP TRIGGER IF EXISTS rbac_guard ON public.vehicle_fastags;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_fastags FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','fastag_manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.vehicle_insurances;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_insurances FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','insurance_manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.vehicle_pucs;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_pucs FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','puc_manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.vehicle_fuel_entries;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_fuel_entries FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','expense_manager');

-- Audit the transport master tables that were missing it.
DROP TRIGGER IF EXISTS zz_audit ON public.vehicle_insurances;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_insurances FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Insurance');
DROP TRIGGER IF EXISTS zz_audit ON public.vehicle_pucs;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_pucs FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('PUC');
DROP TRIGGER IF EXISTS zz_audit ON public.vehicle_fastags;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_fastags FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('FASTag');
DROP TRIGGER IF EXISTS zz_audit ON public.vehicle_fuel_entries;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_fuel_entries FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Fuel & Expenses');

-- One private bucket for transport files. Paths:
--   people/<auth uid>/...   uploads by the person (driver photos, toll screenshots)
--   vehicles/<vehicle id>/... vehicle papers and service proofs (Transport editors)
INSERT INTO storage.buckets (id, name, public) VALUES ('transport-files','transport-files', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "transport files read" ON storage.objects;
CREATE POLICY "transport files read" ON storage.objects FOR SELECT TO authenticated USING (
 bucket_id='transport-files' AND (
  ((storage.foldername(name))[1]='people' AND (storage.foldername(name))[2]=(select auth.uid())::text)
  OR (select public.current_user_module_access('vehicles','view'))));
DROP POLICY IF EXISTS "transport files upload" ON storage.objects;
CREATE POLICY "transport files upload" ON storage.objects FOR INSERT TO authenticated WITH CHECK (
 bucket_id='transport-files' AND (
  ((storage.foldername(name))[1]='people' AND (storage.foldername(name))[2]=(select auth.uid())::text)
  OR ((storage.foldername(name))[1]='vehicles' AND (select public.current_user_module_access('vehicles','edit')))));
-- Proofs are kept: no update; delete only by admins.
DROP POLICY IF EXISTS "transport files delete" ON storage.objects;
CREATE POLICY "transport files delete" ON storage.objects FOR DELETE TO authenticated USING (
 bucket_id='transport-files' AND (select public.is_admin_user()));

-- The old fuel-proof bucket was readable by every signed-in user. Existing
-- saved links are signed tokens and keep working; listing/new signing now needs
-- Transport access.
DROP POLICY IF EXISTS "Authenticated read vehicle-fuel-proofs" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated upload vehicle-fuel-proofs" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated update vehicle-fuel-proofs" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated delete vehicle-fuel-proofs" ON storage.objects;
CREATE POLICY "Transport read vehicle-fuel-proofs" ON storage.objects FOR SELECT TO authenticated USING (
 bucket_id='vehicle-fuel-proofs' AND (select public.current_user_module_access('vehicles','view')));
CREATE POLICY "Transport upload vehicle-fuel-proofs" ON storage.objects FOR INSERT TO authenticated WITH CHECK (
 bucket_id='vehicle-fuel-proofs' AND (select public.current_user_module_access('vehicles','edit')));
CREATE POLICY "Admin delete vehicle-fuel-proofs" ON storage.objects FOR DELETE TO authenticated USING (
 bucket_id='vehicle-fuel-proofs' AND (select public.is_admin_user()));

-- New sub-module vehicles::drivers (Drivers register + team mapping): start
-- with exactly the access each role/override already has on Trips.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT role_key, 'vehicles', 'drivers', can_view, can_edit, false, false
FROM public.role_permissions WHERE module_key='vehicles' AND sub_module_key='trips'
ON CONFLICT (role_key, module_key, sub_module_key) DO NOTHING;
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT scope_type, scope_id, department_id, 'vehicles', 'drivers', can_view, can_edit, false, false
FROM public.access_overrides WHERE module_key='vehicles' AND sub_module_key='trips'
ON CONFLICT DO NOTHING;

-- Vehicles a driver may pick (number + name only, never fleet papers): every
-- enabled vehicle, the ones on his own open trips first, with the FASTag balance.
CREATE OR REPLACE FUNCTION public.transport_my_vehicles()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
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
   'fastag_balance', (SELECT f.balance FROM vehicle_fastags f WHERE f.vehicle_id=v.id AND f.enabled IS NOT FALSE ORDER BY f.updated_at DESC LIMIT 1)
  ) ORDER BY (m.vehicle_id IS NULL), m.d, v.vehicle_number), '[]'::jsonb)
 FROM vehicles v LEFT JOIN mine m ON m.vehicle_id=v.id
 WHERE v.enabled IS NOT FALSE AND EXISTS (SELECT 1 FROM ok);
$$;
GRANT EXECUTE ON FUNCTION public.transport_my_vehicles() TO authenticated;
GRANT EXECUTE ON FUNCTION public.transport_is_driver(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
REVOKE ALL ON FUNCTION public.transport_manager_user_ids(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transport_driver_ids() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transport_my_vehicles() FROM anon;
