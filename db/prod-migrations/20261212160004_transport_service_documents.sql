-- Vehicle papers (RC / insurance policy / PUC certificate) as private files,
-- a permanent service history with odometer photo proof, when a vehicle was
-- taken out of use, and one overview read with the latest REAL odometer.
ALTER TABLE public.vehicles
 ADD COLUMN IF NOT EXISTS rc_file_path text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE public.vehicle_insurances ADD COLUMN IF NOT EXISTS policy_file_path text NOT NULL DEFAULT '';
ALTER TABLE public.vehicle_pucs ADD COLUMN IF NOT EXISTS certificate_file_path text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.vehicles_track_disabled()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.enabled IS FALSE AND (TG_OP='INSERT' OR OLD.enabled IS DISTINCT FROM false) THEN NEW.disabled_at := now();
 ELSIF NEW.enabled IS NOT FALSE THEN NEW.disabled_at := NULL;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_vehicles_track_disabled ON public.vehicles;
CREATE TRIGGER a_vehicles_track_disabled BEFORE INSERT OR UPDATE OF enabled ON public.vehicles
 FOR EACH ROW EXECUTE FUNCTION public.vehicles_track_disabled();

-- Service history is proof: rows are never deleted and the proof columns never change.
CREATE TABLE IF NOT EXISTS public.vehicle_services (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
 service_date date NOT NULL,
 odometer_km integer NOT NULL CHECK (odometer_km > 0),
 odometer_photo_path text NOT NULL CHECK (odometer_photo_path <> ''),
 workshop text NOT NULL DEFAULT '',
 cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
 invoice_photo_path text NOT NULL DEFAULT '',
 work_done text NOT NULL DEFAULT '',
 notes text NOT NULL DEFAULT '',
 next_due_km integer,
 next_due_date date,
 created_by uuid DEFAULT auth.uid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vehicle_services_vehicle_idx ON public.vehicle_services (vehicle_id, service_date DESC);
GRANT SELECT, INSERT, UPDATE ON public.vehicle_services TO authenticated;
GRANT ALL ON public.vehicle_services TO service_role;
ALTER TABLE public.vehicle_services ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vehicle_services_read ON public.vehicle_services;
CREATE POLICY vehicle_services_read ON public.vehicle_services FOR SELECT TO authenticated USING (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','service_manager','view')));
DROP POLICY IF EXISTS vehicle_services_insert ON public.vehicle_services;
CREATE POLICY vehicle_services_insert ON public.vehicle_services FOR INSERT TO authenticated WITH CHECK (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','service_manager','edit')));
DROP POLICY IF EXISTS vehicle_services_update ON public.vehicle_services;
CREATE POLICY vehicle_services_update ON public.vehicle_services FOR UPDATE TO authenticated USING (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','service_manager','edit')))
 WITH CHECK ((select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','service_manager','edit')));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.vehicle_services;
CREATE POLICY guard_absence_access_gate ON public.vehicle_services AS RESTRICTIVE TO authenticated
 USING ((select public.guard_absence_access_allowed())) WITH CHECK ((select public.guard_absence_access_allowed()));

CREATE OR REPLACE FUNCTION public.vehicle_services_keep_proof()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Service records are kept as proof and cannot be deleted'; END IF;
 IF NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id OR NEW.service_date IS DISTINCT FROM OLD.service_date
  OR NEW.odometer_km IS DISTINCT FROM OLD.odometer_km OR NEW.odometer_photo_path IS DISTINCT FROM OLD.odometer_photo_path
  OR NEW.cost IS DISTINCT FROM OLD.cost OR (OLD.invoice_photo_path <> '' AND NEW.invoice_photo_path IS DISTINCT FROM OLD.invoice_photo_path)
  OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
  RAISE EXCEPTION 'Saved service proof (date, km, photos, cost) cannot be changed — add a note instead';
 END IF;
 NEW.updated_at := now();
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_vehicle_services_keep_proof ON public.vehicle_services;
CREATE TRIGGER a_vehicle_services_keep_proof BEFORE UPDATE OR DELETE ON public.vehicle_services
 FOR EACH ROW EXECUTE FUNCTION public.vehicle_services_keep_proof();
DROP TRIGGER IF EXISTS rbac_guard ON public.vehicle_services;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vehicle_services
 FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','service_manager');
DROP TRIGGER IF EXISTS zz_audit ON public.vehicle_services;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_services
 FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Service History');

-- Latest real odometer reading per vehicle (service records, fuel entries that
-- were not rejected, trip start/end km), last service and what is due next,
-- current insurance / PUC end and FASTag balance. Transport viewers only.
CREATE OR REPLACE FUNCTION public.transport_vehicle_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH ok AS (SELECT 1 WHERE auth.uid() IS NOT NULL AND public.current_user_module_access('vehicles','view')),
 readings AS (
  SELECT vehicle_id, odometer_km km, service_date::timestamptz at, 'service' src FROM vehicle_services
  UNION ALL SELECT vehicle_id, odometer_km, (entry_date + coalesce(entry_time,'00:00'::time))::timestamp AT TIME ZONE 'Asia/Kolkata', 'fuel'
   FROM vehicle_fuel_entries WHERE coalesce(odometer_km,0) > 0 AND status <> 'rejected'
  UNION ALL SELECT vehicle_id, end_km, completed_at, 'trip' FROM driver_trips WHERE vehicle_id IS NOT NULL AND end_km > 0 AND completed_at IS NOT NULL
  UNION ALL SELECT vehicle_id, start_km, started_at, 'trip' FROM driver_trips WHERE vehicle_id IS NOT NULL AND start_km > 0 AND started_at IS NOT NULL
 ),
 latest AS (SELECT DISTINCT ON (vehicle_id) vehicle_id, km, at, src FROM readings ORDER BY vehicle_id, at DESC, km DESC),
 svc AS (SELECT DISTINCT ON (vehicle_id) vehicle_id, service_date, odometer_km, next_due_km, next_due_date FROM vehicle_services ORDER BY vehicle_id, service_date DESC, created_at DESC),
 ins AS (SELECT vehicle_id, max(end_date) end_date FROM vehicle_insurances WHERE enabled IS NOT FALSE GROUP BY vehicle_id),
 puc AS (SELECT vehicle_id, max(expiry_date) expiry_date FROM vehicle_pucs WHERE enabled IS NOT FALSE GROUP BY vehicle_id),
 tag AS (SELECT DISTINCT ON (vehicle_id) vehicle_id, balance FROM vehicle_fastags WHERE enabled IS NOT FALSE ORDER BY vehicle_id, updated_at DESC)
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id', v.id, 'latest_km', l.km, 'latest_km_at', l.at, 'latest_km_source', l.src,
  'last_service_on', s.service_date, 'last_service_km', s.odometer_km,
  'next_due_km', coalesce(s.next_due_km, CASE WHEN s.odometer_km IS NOT NULL AND v.service_interval_km > 0 THEN s.odometer_km + v.service_interval_km END),
  'next_due_date', s.next_due_date, 'service_interval_km', v.service_interval_km,
  'insurance_end', i.end_date, 'puc_expiry', p.expiry_date, 'fastag_balance', t.balance
 )), '[]'::jsonb)
 FROM vehicles v LEFT JOIN latest l ON l.vehicle_id=v.id LEFT JOIN svc s ON s.vehicle_id=v.id
 LEFT JOIN ins i ON i.vehicle_id=v.id LEFT JOIN puc p ON p.vehicle_id=v.id LEFT JOIN tag t ON t.vehicle_id=v.id
 WHERE EXISTS (SELECT 1 FROM ok);
$$;
REVOKE ALL ON FUNCTION public.transport_vehicle_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_vehicle_overview() TO authenticated;

NOTIFY pgrst, 'reload schema';
