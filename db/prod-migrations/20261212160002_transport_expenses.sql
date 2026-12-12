-- Fuel & Expenses: every expense knows who submitted it and moves
-- Submitted -> Approved / Rejected (reason) -> Reimbursed (date, mode).
-- Drivers submit through transport_submit_expense and read only their own rows;
-- the Transport Manager (vehicles::expense_manager) reviews and reimburses.
ALTER TABLE public.vehicle_fuel_entries
 ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
 ADD COLUMN IF NOT EXISTS reviewed_by uuid,
 ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
 ADD COLUMN IF NOT EXISTS reject_reason text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS reimbursed_on date,
 ADD COLUMN IF NOT EXISTS reimbursed_mode text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS reimbursed_ref text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS reimbursed_by uuid,
 ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'office',
 ADD COLUMN IF NOT EXISTS trip_id uuid REFERENCES public.driver_trips(id) ON DELETE SET NULL;

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='vehicle_fuel_entries_status_check') THEN
  ALTER TABLE public.vehicle_fuel_entries ADD CONSTRAINT vehicle_fuel_entries_status_check
   CHECK (status IN ('submitted','approved','rejected','reimbursed'));
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS vehicle_fuel_entries_submitter_idx ON public.vehicle_fuel_entries (submitted_by, entry_date DESC);
CREATE INDEX IF NOT EXISTS vehicle_fuel_entries_status_idx ON public.vehicle_fuel_entries (status, entry_date DESC);

-- One spelling for fuel type / payment mode / expense type, whoever writes
-- (the old driver form saved "diesel"/"cash", which the dashboard sums missed).
CREATE OR REPLACE FUNCTION public.vehicle_expense_normalize()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE f text := lower(trim(coalesce(NEW.fuel_type,'')));
        p text := lower(regexp_replace(coalesce(NEW.payment_mode,''),'[^A-Za-z]','','g'));
BEGIN
 NEW.fuel_type := CASE f WHEN 'diesel' THEN 'Diesel' WHEN 'petrol' THEN 'Petrol' WHEN 'cng' THEN 'CNG'
   WHEN 'electric' THEN 'Electric' WHEN 'ev' THEN 'Electric' ELSE coalesce(NEW.fuel_type,'') END;
 NEW.payment_mode := CASE p WHEN 'cash' THEN 'Cash' WHEN 'upi' THEN 'UPI' WHEN 'petrocard' THEN 'PetroCard'
   WHEN 'fuelcard' THEN 'PetroCard' WHEN 'fastag' THEN 'FASTag' WHEN 'company' THEN 'Company' WHEN 'other' THEN 'Other'
   ELSE coalesce(NEW.payment_mode,'') END;
 NEW.expense_type := lower(trim(coalesce(nullif(NEW.expense_type,''),'fuel')));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_vehicle_expense_normalize ON public.vehicle_fuel_entries;
CREATE TRIGGER a_vehicle_expense_normalize BEFORE INSERT OR UPDATE OF fuel_type, payment_mode, expense_type
 ON public.vehicle_fuel_entries FOR EACH ROW EXECUTE FUNCTION public.vehicle_expense_normalize();
UPDATE public.vehicle_fuel_entries SET fuel_type=fuel_type
 WHERE fuel_type IS DISTINCT FROM initcap(fuel_type) OR payment_mode IN ('cash','upi','petrocard') OR expense_type <> lower(expense_type);

-- Money is owed to the person only when he paid himself (cash / UPI).
CREATE OR REPLACE FUNCTION public.vehicle_expense_reimbursable(_mode text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT lower(coalesce(_mode,'')) IN ('cash','upi'); $$;

-- Read: Transport expense viewers see all, everyone else only what he submitted.
DROP POLICY IF EXISTS "Permitted users read vehicle_fuel_entries" ON public.vehicle_fuel_entries;
CREATE POLICY "Permitted users read vehicle_fuel_entries" ON public.vehicle_fuel_entries FOR SELECT TO authenticated USING (
 (select public.is_admin_user())
 OR (select public.current_user_has_permission('vehicles','service_manager','view'))
 OR (select public.current_user_has_permission('vehicles','expense_manager','view'))
 OR submitted_by = (select public.current_user_candidate_id()));
DROP POLICY IF EXISTS rbac_view_guard ON public.vehicle_fuel_entries;
CREATE POLICY rbac_view_guard ON public.vehicle_fuel_entries AS RESTRICTIVE FOR SELECT TO authenticated USING (
 (select public.current_user_view_allowed('vehicles','expense_manager'))
 OR submitted_by = (select public.current_user_candidate_id()));

-- Driver submission (photos required; files must be his own uploads).
CREATE OR REPLACE FUNCTION public.transport_submit_expense(_e jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id();
 own text := 'people/' || coalesce(auth.uid()::text,'-') || '/';
 kind text := lower(trim(coalesce(_e->>'expense_type','')));
 amt numeric := nullif(_e->>'amount','')::numeric;
 litres numeric := nullif(_e->>'quantity','')::numeric;
 km integer := nullif(_e->>'odometer_km','')::numeric::integer;
 mode text := coalesce(_e->>'payment_mode','');
 odo text := coalesce(_e->>'odometer_photo',''); rcpt text := coalesce(_e->>'receipt_photo','');
 veh uuid := nullif(_e->>'vehicle_id','')::uuid; trip uuid := nullif(_e->>'trip_id','')::uuid;
 vnum text; who text; new_id uuid; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; u uuid;
BEGIN
 IF auth.uid() IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Sign in again to submit' USING ERRCODE='42501'; END IF;
 IF NOT (public.transport_is_driver(me) OR public.current_user_module_access('vehicles','view')) THEN
  RAISE EXCEPTION 'Only drivers and the transport team can submit vehicle expenses' USING ERRCODE='42501';
 END IF;
 SELECT vehicle_number INTO vnum FROM vehicles WHERE id=veh AND enabled IS NOT FALSE;
 IF vnum IS NULL THEN RAISE EXCEPTION 'Choose the vehicle'; END IF;
 IF kind NOT IN ('fuel','parking','washing','repair','service','toll','challan','other') THEN RAISE EXCEPTION 'Choose what the expense is for'; END IF;
 IF amt IS NULL OR amt <= 0 OR amt > 200000 THEN RAISE EXCEPTION 'Enter the amount paid'; END IF;
 IF lower(regexp_replace(mode,'[^A-Za-z]','','g')) NOT IN ('cash','upi','petrocard','fuelcard') THEN RAISE EXCEPTION 'Choose how it was paid'; END IF;
 IF rcpt = '' OR left(rcpt, length(own)) <> own THEN RAISE EXCEPTION 'Add a photo of the bill / receipt'; END IF;
 IF kind='fuel' THEN
  IF litres IS NULL OR litres <= 0 THEN RAISE EXCEPTION 'Enter the litres filled'; END IF;
  IF km IS NULL OR km <= 0 THEN RAISE EXCEPTION 'Enter the odometer km'; END IF;
  IF odo = '' OR left(odo, length(own)) <> own THEN RAISE EXCEPTION 'Add a photo of the odometer'; END IF;
 ELSIF odo <> '' AND left(odo, length(own)) <> own THEN odo := '';
 END IF;
 IF trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM driver_trips WHERE id=trip AND driver_id=me) THEN trip := NULL; END IF;
 PERFORM set_config('app.transport_self_service','on',true);
 INSERT INTO vehicle_fuel_entries (vehicle_id, entry_date, entry_time, expense_type, fuel_type, odometer_km, quantity, rate, amount,
   payment_mode, location_text, geo_lat, geo_lng, odometer_photo_url, receipt_photo_url, pump_photo_url, filling_photo_url,
   description, notes, tags, submitted_by, status, source, trip_id)
 VALUES (veh, today, (now() AT TIME ZONE 'Asia/Kolkata')::time, kind,
   CASE WHEN kind='fuel' THEN coalesce(nullif(_e->>'fuel_type',''), (SELECT fuel_type FROM vehicles WHERE id=veh), '') ELSE '' END,
   coalesce(km,0), coalesce(litres,0), CASE WHEN litres > 0 THEN round(amt/litres,2) ELSE 0 END, amt,
   mode, coalesce(_e->>'place',''), nullif(_e->>'lat','')::numeric, nullif(_e->>'lng','')::numeric, odo, rcpt, '', '',
   left(coalesce(_e->>'description',''),300), left(coalesce(_e->>'notes',''),500), '{}', me, 'submitted', 'driver_app', trip)
 RETURNING id INTO new_id;
 PERFORM set_config('app.transport_self_service','off',true);
 SELECT full_name INTO who FROM candidates WHERE id=me;
 FOR u IN SELECT public.transport_manager_user_ids(me) LOOP
  PERFORM public.transport_notify(u, 'vehicles_expense_submitted', 'Expense to review',
   coalesce(who,'Driver') || ' · ' || initcap(kind) || ' ₹' || to_char(amt,'FM99,99,99,990.00') || ' · ' || vnum,
   '/admin/vehicles/expense-manager?status=submitted&id=' || new_id, 'vehicle_expense', new_id::text);
 END LOOP;
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.transport_submit_expense(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_submit_expense(jsonb) TO authenticated;

-- Review in bulk: approve / reject (reason) / reimburse (date + mode). Never
-- your own submission. The driver is told about each decision.
CREATE OR REPLACE FUNCTION public.transport_review_expenses(_ids uuid[], _action text, _reason text DEFAULT '',
  _paid_on date DEFAULT NULL, _mode text DEFAULT '', _ref text DEFAULT '')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := public.current_user_candidate_id(); r record; n integer := 0; u uuid; label text;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_admin_user() OR public.current_user_has_permission('vehicles','expense_manager','edit')) THEN
  RAISE EXCEPTION 'You cannot review vehicle expenses' USING ERRCODE='42501';
 END IF;
 IF _action NOT IN ('approve','reject','reimburse') THEN RAISE EXCEPTION 'Unknown action'; END IF;
 IF _action='reject' AND length(trim(coalesce(_reason,''))) < 3 THEN RAISE EXCEPTION 'Write why it is rejected — the driver will see it'; END IF;
 IF _action='reimburse' AND trim(coalesce(_mode,''))='' THEN RAISE EXCEPTION 'Choose how the money was paid back'; END IF;
 FOR r IN SELECT e.*, v.vehicle_number FROM vehicle_fuel_entries e LEFT JOIN vehicles v ON v.id=e.vehicle_id
          WHERE e.id = ANY(_ids) FOR UPDATE OF e LOOP
  CONTINUE WHEN r.submitted_by IS NOT NULL AND r.submitted_by = me AND NOT public.is_admin_user();
  IF _action='approve' AND r.status IN ('submitted','rejected') THEN
   UPDATE vehicle_fuel_entries SET status='approved', reviewed_by=auth.uid(), reviewed_at=now(), reject_reason='' WHERE id=r.id;
  ELSIF _action='reject' AND r.status IN ('submitted','approved') THEN
   UPDATE vehicle_fuel_entries SET status='rejected', reviewed_by=auth.uid(), reviewed_at=now(), reject_reason=left(trim(_reason),300) WHERE id=r.id;
  ELSIF _action='reimburse' AND r.status='approved' AND public.vehicle_expense_reimbursable(r.payment_mode) THEN
   UPDATE vehicle_fuel_entries SET status='reimbursed', reimbursed_on=coalesce(_paid_on,(now() AT TIME ZONE 'Asia/Kolkata')::date),
     reimbursed_mode=trim(_mode), reimbursed_ref=left(trim(coalesce(_ref,'')),120), reimbursed_by=auth.uid() WHERE id=r.id;
  ELSE CONTINUE;
  END IF;
  n := n + 1;
  IF r.submitted_by IS NOT NULL THEN
   label := initcap(r.expense_type) || ' ₹' || to_char(r.amount,'FM99,99,99,990.00') || ' · ' || coalesce(r.vehicle_number,'') || ' · ' || to_char(r.entry_date,'DD Mon');
   u := public.get_user_id_by_candidate(r.submitted_by);
   PERFORM public.transport_notify(u, 'driver_expense_' || _action,
     CASE _action WHEN 'approve' THEN 'Expense approved' WHEN 'reject' THEN 'Expense rejected' ELSE 'Money paid back' END,
     label || CASE _action WHEN 'reject' THEN ' — ' || trim(_reason) WHEN 'reimburse' THEN ' — paid by ' || trim(_mode) ELSE '' END,
     '/admin/dashboard?driver=expenses&id=' || r.id, 'vehicle_expense', r.id::text);
  END IF;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.transport_review_expenses(uuid[],text,text,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transport_review_expenses(uuid[],text,text,date,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
