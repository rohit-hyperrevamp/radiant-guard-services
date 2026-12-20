-- Payroll days / Billing days saved on a contract role reach the rate in force (owner 20-Dec).
--
-- Root cause: payroll, invoices and the contract view take payroll_day_base_id /
-- billing_day_base_id from the approved rate revision in force (rate-revisions RATE_FIELDS,
-- ClientView REV_FIELDS), but the role editor saves them on contract_resources only. A role
-- with a revision therefore kept showing (and paying) the old days after every save
-- (CLI3387: Fixed 26 saved five times, view and payroll stayed on Fixed 30).
--
-- Rule: when a role's payroll or billing days change, the revision in force today gets the
-- same value. If that revision already covers a closed month (final invoice or processed
-- payroll), the save is refused with the reason — closed months never change; a dated rate
-- revision from the first open day is the way to change days from then on.
-- Future-dated (scheduled) revisions and drafts keep their own days. A promotion of a
-- revision onto the role (promote_due_contract_rates) copies the in-force values, so it is a no-op here.

CREATE OR REPLACE FUNCTION public.contract_role_day_bases_follow_rate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v record;
  closed jsonb;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NEW.payroll_day_base_id IS NOT DISTINCT FROM OLD.payroll_day_base_id
     AND NEW.billing_day_base_id IS NOT DISTINCT FROM OLD.billing_day_base_id THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v
    FROM contract_rate_revisions r
   WHERE r.resource_id = NEW.id
     AND r.status IN ('approved', 'expired')
     AND r.effective_from <= today
     AND (r.effective_to IS NULL OR r.effective_to >= today)
   ORDER BY r.effective_from DESC
   LIMIT 1;

  IF v.id IS NULL THEN
    RETURN NEW; -- no dated rate: the role's own days are what payroll and invoices use
  END IF;

  IF v.payroll_day_base_id IS NOT DISTINCT FROM NEW.payroll_day_base_id
     AND v.billing_day_base_id IS NOT DISTINCT FROM NEW.billing_day_base_id THEN
    RETURN NEW;
  END IF;

  closed := public.rate_change_closed_info(NEW.id, v.effective_from, NULL);
  IF coalesce((closed->>'closed')::boolean, false) THEN
    RAISE EXCEPTION 'Payroll / billing days cannot change for the rate from % - % . Add a rate revision from % to change the days from then on.',
      to_char(v.effective_from, 'DD Mon YYYY'), closed->>'reason', to_char((closed->>'first_open')::date, 'DD Mon YYYY')
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE contract_rate_revisions
     SET payroll_day_base_id = NEW.payroll_day_base_id,
         billing_day_base_id = NEW.billing_day_base_id
   WHERE id = v.id;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.contract_role_day_bases_follow_rate() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zy_role_day_bases_follow_rate ON public.contract_resources;
CREATE TRIGGER zy_role_day_bases_follow_rate
  AFTER UPDATE OF payroll_day_base_id, billing_day_base_id ON public.contract_resources
  FOR EACH ROW EXECUTE FUNCTION public.contract_role_day_bases_follow_rate();
