-- 22 branches have no staff posted: their stock and request notices reached nobody. They now go to HQ store staff,
-- who may already act for any branch.
CREATE OR REPLACE FUNCTION public.inv_location_user_ids(_type text, _id uuid)
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH branch_staff AS (
    SELECT DISTINCT u.id
      FROM public.employee_scope_assignments esa
      JOIN public.candidates c ON c.id = esa.candidate_id
      JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE _type = 'branch' AND esa.scope_type = 'branch' AND esa.scope_id = _id::text
       AND c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
       AND c.role_key NOT IN ('guard','security_guard')
  )
  SELECT public.get_user_id_by_candidate_id(_id) WHERE _type IN ('field_officer','guard')
  UNION
  SELECT id FROM branch_staff
  UNION
  SELECT public.get_user_id_by_candidate_id(w.in_charge_candidate_id)
    FROM public.inv_warehouses w WHERE _type = 'warehouse' AND w.id = _id AND w.in_charge_candidate_id IS NOT NULL
  UNION
  SELECT x FROM public.inv_staff_user_ids('transfers') x
   WHERE _type = 'warehouse' OR (_type = 'branch' AND NOT EXISTS (SELECT 1 FROM branch_staff));
$function$;

-- One bill photo = one expense: a repeated "Submit" can no longer be paid twice.
CREATE OR REPLACE FUNCTION public.vehicle_expense_receipt_once()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF coalesce(NEW.receipt_photo_url, '') <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.receipt_photo_url, 0));
    IF EXISTS (SELECT 1 FROM public.vehicle_fuel_entries e WHERE e.receipt_photo_url = NEW.receipt_photo_url AND lower(e.status) <> 'rejected') THEN
      RAISE EXCEPTION 'This bill is already submitted. Add a new photo for a new expense.' USING ERRCODE = 'unique_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a2_vehicle_expense_receipt_once BEFORE INSERT ON public.vehicle_fuel_entries
FOR EACH ROW EXECUTE FUNCTION public.vehicle_expense_receipt_once();
CREATE INDEX IF NOT EXISTS vehicle_fuel_entries_receipt_idx ON public.vehicle_fuel_entries (receipt_photo_url) WHERE receipt_photo_url <> '';
REVOKE ALL ON FUNCTION public.vehicle_expense_receipt_once() FROM PUBLIC, anon, authenticated;
