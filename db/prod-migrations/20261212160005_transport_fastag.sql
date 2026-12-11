-- FASTag: a log of tolls (from the driver's toll-message screenshot) and
-- recharges, a running balance, and recharge requests:
-- driver asks -> Transport Manager acknowledges -> marks Recharged (amount,
-- reference) -> driver told; the recharge is saved as a FASTag expense.
CREATE TABLE IF NOT EXISTS public.fastag_transactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
 fastag_id uuid REFERENCES public.vehicle_fastags(id) ON DELETE SET NULL,
 kind text NOT NULL CHECK (kind IN ('toll','recharge')),
 amount numeric(12,2) NOT NULL CHECK (amount > 0),
 happened_at timestamptz NOT NULL,
 toll_plaza text NOT NULL DEFAULT '',
 balance_after numeric(12,2),
 screenshot_path text NOT NULL DEFAULT '',
 reference text NOT NULL DEFAULT '',
 submitted_by uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
 recharge_request_id uuid,
 trip_id uuid REFERENCES public.driver_trips(id) ON DELETE SET NULL,
 created_by uuid DEFAULT auth.uid(),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fastag_transactions_vehicle_idx ON public.fastag_transactions (vehicle_id, happened_at DESC);
CREATE INDEX IF NOT EXISTS fastag_transactions_submitter_idx ON public.fastag_transactions (submitted_by, happened_at DESC);

CREATE TABLE IF NOT EXISTS public.fastag_recharge_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
 fastag_id uuid REFERENCES public.vehicle_fastags(id) ON DELETE SET NULL,
 requested_by uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
 balance_seen numeric(12,2),
 note text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','acknowledged','recharged','cancelled')),
 acknowledged_by uuid, acknowledged_at timestamptz,
 recharged_amount numeric(12,2), recharged_reference text NOT NULL DEFAULT '', recharged_at timestamptz, recharged_by uuid,
 expense_id uuid REFERENCES public.vehicle_fuel_entries(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fastag_recharge_requests_open_idx ON public.fastag_recharge_requests (status, created_at DESC);

GRANT SELECT ON public.fastag_transactions, public.fastag_recharge_requests TO authenticated;
GRANT ALL ON public.fastag_transactions, public.fastag_recharge_requests TO service_role;
ALTER TABLE public.fastag_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fastag_recharge_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fastag_transactions_read ON public.fastag_transactions;
CREATE POLICY fastag_transactions_read ON public.fastag_transactions FOR SELECT TO authenticated USING (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','fastag_manager','view'))
 OR submitted_by = (select public.current_user_candidate_id()));
DROP POLICY IF EXISTS fastag_recharge_requests_read ON public.fastag_recharge_requests;
CREATE POLICY fastag_recharge_requests_read ON public.fastag_recharge_requests FOR SELECT TO authenticated USING (
 (select public.is_admin_user()) OR (select public.current_user_has_permission('vehicles','fastag_manager','view'))
 OR requested_by = (select public.current_user_candidate_id()));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.fastag_transactions;
CREATE POLICY guard_absence_access_gate ON public.fastag_transactions AS RESTRICTIVE TO authenticated
 USING ((select public.guard_absence_access_allowed())) WITH CHECK ((select public.guard_absence_access_allowed()));
DROP POLICY IF EXISTS guard_absence_access_gate ON public.fastag_recharge_requests;
CREATE POLICY guard_absence_access_gate ON public.fastag_recharge_requests AS RESTRICTIVE TO authenticated
 USING ((select public.guard_absence_access_allowed())) WITH CHECK ((select public.guard_absence_access_allowed()));

DROP TRIGGER IF EXISTS rbac_guard ON public.fastag_transactions;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fastag_transactions FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','fastag_manager');
DROP TRIGGER IF EXISTS rbac_guard ON public.fastag_recharge_requests;
CREATE TRIGGER rbac_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fastag_recharge_requests FOR EACH ROW EXECUTE FUNCTION public.transport_rbac_guard('vehicles','fastag_manager');
DROP TRIGGER IF EXISTS zz_audit ON public.fastag_transactions;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.fastag_transactions FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('FASTag');
DROP TRIGGER IF EXISTS zz_audit ON public.fastag_recharge_requests;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.fastag_recharge_requests FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('FASTag');
DROP TRIGGER IF EXISTS fastag_recharge_requests_updated_at ON public.fastag_recharge_requests;
CREATE TRIGGER fastag_recharge_requests_updated_at BEFORE UPDATE ON public.fastag_recharge_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.transport_current_fastag(_vehicle uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT id FROM vehicle_fastags WHERE vehicle_id=_vehicle AND enabled IS NOT FALSE ORDER BY updated_at DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.transport_current_fastag(uuid) FROM PUBLIC, anon, authenticated;

-- A toll from the driver's screenshot (or typed by the manager). Balance: the
-- balance shown in the message wins, else the toll is taken off.
CREATE OR REPLACE FUNCTION public.transport_log_fastag_toll(_t jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id(); own text := 'people/' || coalesce(auth.uid()::text,'-') || '/';
 veh uuid := nullif(_t->>'vehicle_id','')::uuid; amt numeric := nullif(_t->>'amount','')::numeric;
 bal numeric := nullif(_t->>'balance_after','')::numeric; shot text := coalesce(_t->>'screenshot_path','');
 at timestamptz := coalesce(nullif(_t->>'happened_at','')::timestamptz, now());
 manager boolean := public.is_admin_user() OR public.current_user_has_permission('vehicles','fastag_manager','edit');
 tag uuid; new_id uuid; trip uuid := nullif(_t->>'trip_id','')::uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 IF NOT (manager OR public.transport_is_driver(me)) THEN RAISE EXCEPTION 'Only drivers and the transport team can add tolls' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM vehicles WHERE id=veh AND enabled IS NOT FALSE) THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 IF amt IS NULL OR amt <= 0 OR amt > 50000 THEN RAISE EXCEPTION 'Enter the toll amount'; END IF;
 IF at > now() + interval '10 minutes' THEN RAISE EXCEPTION 'The toll time cannot be in the future'; END IF;
 IF NOT manager AND (shot='' OR left(shot,length(own)) <> own) THEN RAISE EXCEPTION 'Add the toll message screenshot'; END IF;
 IF trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM driver_trips WHERE id=trip AND (driver_id=me OR manager)) THEN trip := NULL; END IF;
 tag := public.transport_current_fastag(veh);
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO fastag_transactions (vehicle_id, fastag_id, kind, amount, happened_at, toll_plaza, balance_after, screenshot_path, submitted_by, trip_id)
 VALUES (veh, tag, 'toll', amt, at, left(coalesce(_t->>'toll_plaza',''),120), bal, shot, me, trip) RETURNING id INTO new_id;
 IF tag IS NOT NULL THEN
  UPDATE vehicle_fastags SET balance = coalesce(bal, greatest(coalesce(balance,0) - amt, 0)) WHERE id=tag;
 END IF;
 PERFORM set_config('app.transport_self_service','off',true);
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.transport_log_fastag_toll(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_log_fastag_toll(jsonb) TO authenticated;

-- Driver asks for a recharge (one open request per vehicle).
CREATE OR REPLACE FUNCTION public.transport_request_fastag_recharge(_vehicle uuid, _balance numeric DEFAULT NULL, _note text DEFAULT '')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id(); new_id uuid; vnum text; who text; u uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again' USING ERRCODE='42501'; END IF;
 IF NOT (public.transport_is_driver(me) OR public.current_user_module_access('vehicles','view')) THEN RAISE EXCEPTION 'Only drivers can ask for a recharge' USING ERRCODE='42501'; END IF;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=_vehicle AND enabled IS NOT FALSE;
 IF vnum IS NULL THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 SELECT id INTO new_id FROM fastag_recharge_requests WHERE vehicle_id=_vehicle AND status IN ('requested','acknowledged') LIMIT 1;
 IF new_id IS NOT NULL THEN RETURN new_id; END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO fastag_recharge_requests (vehicle_id, fastag_id, requested_by, balance_seen, note)
 VALUES (_vehicle, public.transport_current_fastag(_vehicle), me, _balance, left(coalesce(_note,''),300)) RETURNING id INTO new_id;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 FOR u IN SELECT public.transport_manager_user_ids(me) LOOP
  PERFORM public.transport_notify(u, 'vehicles_fastag_recharge', 'FASTag recharge needed',
   vnum || ' · asked by ' || coalesce(who,'driver') || coalesce(' · balance ₹' || to_char(_balance,'FM99,99,990'),''),
   '/admin/vehicles/fastags?tab=requests&id=' || new_id, 'fastag_recharge', new_id::text);
 END LOOP;
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.transport_request_fastag_recharge(uuid,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_request_fastag_recharge(uuid,numeric,text) TO authenticated;

-- Transport Manager: acknowledge / recharged (amount + reference) / cancel.
CREATE OR REPLACE FUNCTION public.transport_fastag_recharge_action(_id uuid, _action text, _amount numeric DEFAULT NULL, _reference text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r record; vnum text; tag uuid; exp uuid; u uuid; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','fastag_manager','edit')) THEN
  RAISE EXCEPTION 'You cannot handle FASTag recharges' USING ERRCODE='42501';
 END IF;
 SELECT * INTO r FROM fastag_recharge_requests WHERE id=_id FOR UPDATE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Request not found'; END IF;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=r.vehicle_id;
 u := public.get_user_id_by_candidate(r.requested_by);
 IF _action='acknowledge' AND r.status='requested' THEN
  UPDATE fastag_recharge_requests SET status='acknowledged', acknowledged_by=auth.uid(), acknowledged_at=now() WHERE id=_id;
  PERFORM public.transport_notify(u,'driver_fastag_acknowledged','FASTag recharge — seen', vnum || ': your manager will recharge it soon.','/admin/dashboard?driver=fastag','fastag_recharge',_id::text);
  RETURN 'acknowledged';
 ELSIF _action='cancel' AND r.status IN ('requested','acknowledged') THEN
  UPDATE fastag_recharge_requests SET status='cancelled' WHERE id=_id;
  PERFORM public.transport_notify(u,'driver_fastag_cancelled','FASTag recharge not needed', coalesce(vnum,'') || coalesce(': ' || nullif(trim(_reference),''),''),'/admin/dashboard?driver=fastag','fastag_recharge',_id::text);
  RETURN 'cancelled';
 ELSIF _action='recharged' AND r.status IN ('requested','acknowledged') THEN
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Enter the recharge amount'; END IF;
  IF trim(coalesce(_reference,''))='' THEN RAISE EXCEPTION 'Enter the payment / transaction reference'; END IF;
  tag := coalesce(r.fastag_id, public.transport_current_fastag(r.vehicle_id));
  PERFORM set_config('app.transport_self_service','on',true);
  INSERT INTO vehicle_fuel_entries (vehicle_id, entry_date, entry_time, expense_type, amount, payment_mode, description, notes, status, source, reviewed_by, reviewed_at, tags, fuel_type)
  VALUES (r.vehicle_id, today, (now() AT TIME ZONE 'Asia/Kolkata')::time, 'fastag', _amount, 'Company', 'FASTag recharge · ' || trim(_reference),
   'Recharge request ' || _id, 'approved', 'fastag_recharge', auth.uid(), now(), '{}', '') RETURNING id INTO exp;
  INSERT INTO fastag_transactions (vehicle_id, fastag_id, kind, amount, happened_at, reference, recharge_request_id, balance_after)
  VALUES (r.vehicle_id, tag, 'recharge', _amount, now(), left(trim(_reference),120), _id,
   (SELECT coalesce(balance,0) + _amount FROM vehicle_fastags WHERE id=tag));
  IF tag IS NOT NULL THEN UPDATE vehicle_fastags SET balance = coalesce(balance,0) + _amount WHERE id=tag; END IF;
  UPDATE fastag_recharge_requests SET status='recharged', recharged_amount=_amount, recharged_reference=left(trim(_reference),120),
    recharged_at=now(), recharged_by=auth.uid(), expense_id=exp, acknowledged_at=coalesce(acknowledged_at,now()), acknowledged_by=coalesce(acknowledged_by,auth.uid()) WHERE id=_id;
  PERFORM set_config('app.transport_self_service','off',true);
  PERFORM public.transport_notify(u,'driver_fastag_recharged','FASTag recharged',
   vnum || ' · ₹' || to_char(_amount,'FM99,99,990') || ' added · ref ' || trim(_reference),'/admin/dashboard?driver=fastag','fastag_recharge',_id::text);
  RETURN 'recharged';
 END IF;
 RAISE EXCEPTION 'This request is already %', r.status;
END $$;
REVOKE ALL ON FUNCTION public.transport_fastag_recharge_action(uuid,text,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_fastag_recharge_action(uuid,text,numeric,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
