-- One date pair (owner 20-Dec): a contract has only a start and an end.
-- The hidden copies can never differ again:
--   client_contracts.expiry_date  = the contract's own end_date (always, set by the database)
--   units.contract_start_date / contract_end_date = the site's current contract start / end
-- Readers that still use the hidden copies therefore always see the contract's dates.

CREATE OR REPLACE FUNCTION public.contract_expiry_is_end()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.expiry_date := NEW.end_date;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS a00_contract_expiry_is_end ON public.client_contracts;
CREATE TRIGGER a00_contract_expiry_is_end BEFORE INSERT OR UPDATE ON public.client_contracts
  FOR EACH ROW EXECUTE FUNCTION public.contract_expiry_is_end();

CREATE OR REPLACE FUNCTION public.sync_unit_dates_from_contract(_unit uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.units u SET contract_start_date = c.start_date, contract_end_date = c.end_date
    FROM public.client_contracts c
   WHERE u.id = _unit AND c.id = public.current_contract_of_unit(_unit)
     AND (u.contract_start_date IS DISTINCT FROM c.start_date OR u.contract_end_date IS DISTINCT FROM c.end_date);
$function$;
REVOKE ALL ON FUNCTION public.sync_unit_dates_from_contract(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_unit_dates_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.unit_id IS DISTINCT FROM NEW.unit_id) THEN
    IF OLD.unit_id IS NOT NULL THEN PERFORM public.sync_unit_dates_from_contract(OLD.unit_id); END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.unit_id IS NOT NULL THEN PERFORM public.sync_unit_dates_from_contract(NEW.unit_id); END IF;
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS zz_sync_unit_dates ON public.client_contracts;
CREATE TRIGGER zz_sync_unit_dates AFTER INSERT OR DELETE OR UPDATE OF start_date, end_date, status, unit_id, record_type
  ON public.client_contracts FOR EACH ROW EXECUTE FUNCTION public.sync_unit_dates_trigger();

-- The site's copy is not edited on its own: a direct write to units is put back to the contract's dates.
CREATE OR REPLACE FUNCTION public.unit_dates_follow_contract()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record;
BEGIN
  SELECT start_date, end_date INTO c FROM public.client_contracts WHERE id = public.current_contract_of_unit(NEW.id);
  IF FOUND THEN NEW.contract_start_date := c.start_date; NEW.contract_end_date := c.end_date; END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS a00_unit_dates_follow_contract ON public.units;
CREATE TRIGGER a00_unit_dates_follow_contract BEFORE INSERT OR UPDATE OF contract_start_date, contract_end_date ON public.units
  FOR EACH ROW EXECUTE FUNCTION public.unit_dates_follow_contract();
