-- Contract Edit must change the rate that is actually in force.
-- Root cause (16-Dec, CLI4884): the contract editor saves contract_resources, but the view,
-- payroll and invoices use the latest approved rate revision covering the day. A role whose
-- in-force revision is an exact copy of the role (e.g. BFL: approved from 21-Nov-2026, open
-- ended) therefore ignored every edit. When a role is edited and its open-ended approved
-- revision in force mirrored the role before the edit, the same change is written to that
-- revision — unless its months are already paid/invoiced (closed months never change; the
-- editor gets a clear message to use Rate revision instead). Revisions that differ from the
-- role (a deliberate dated rate) are left alone, as before.

CREATE OR REPLACE FUNCTION public.contract_resource_sync_rate_in_force()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  rev record;
  closed jsonb;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NEW.components IS NOT DISTINCT FROM OLD.components
     AND NEW.benefits IS NOT DISTINCT FROM OLD.benefits
     AND NEW.deductions IS NOT DISTINCT FROM OLD.deductions
     AND NEW.employer_contributions IS NOT DISTINCT FROM OLD.employer_contributions
     AND NEW.salary_structure IS NOT DISTINCT FROM OLD.salary_structure
     AND NEW.gross IS NOT DISTINCT FROM OLD.gross THEN
    RETURN NEW;
  END IF;

  SELECT v.* INTO rev
    FROM contract_rate_revisions v
   WHERE v.resource_id = NEW.id
     AND v.status = 'approved'
     AND v.effective_to IS NULL
     AND v.effective_from IS NOT NULL
     AND v.effective_from <= today
   ORDER BY v.effective_from DESC
   LIMIT 1;
  IF rev.id IS NULL THEN RETURN NEW; END IF;

  -- Only a revision that was a copy of the role before this edit is "the role's current rate".
  IF rev.components IS DISTINCT FROM OLD.components
     OR coalesce(rev.benefits, '[]'::jsonb) IS DISTINCT FROM coalesce(OLD.benefits, '[]'::jsonb)
     OR coalesce(rev.deductions, '[]'::jsonb) IS DISTINCT FROM coalesce(OLD.deductions, '[]'::jsonb)
     OR coalesce(rev.employer_contributions, '[]'::jsonb) IS DISTINCT FROM coalesce(OLD.employer_contributions, '[]'::jsonb)
     OR coalesce(rev.salary_structure, '{}'::jsonb) IS DISTINCT FROM coalesce(OLD.salary_structure, '{}'::jsonb) THEN
    RETURN NEW;
  END IF;

  closed := rate_change_closed_info(NEW.id, rev.effective_from);
  IF coalesce((closed->>'closed')::boolean, false) THEN
    RAISE EXCEPTION 'This rate (from %) is already used in processed payroll or a final invoice — % . Use Rate revision to change it from % onwards.',
      to_char(rev.effective_from, 'DD Mon YYYY'), coalesce(closed->>'reason', 'closed month'), to_char((closed->>'first_open')::date, 'DD Mon YYYY')
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE contract_rate_revisions
     SET components = NEW.components,
         benefits = NEW.benefits,
         deductions = NEW.deductions,
         employer_contributions = NEW.employer_contributions,
         salary_structure = NEW.salary_structure,
         gross = NEW.gross,
         updated_at = now()
   WHERE id = rev.id;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.contract_resource_sync_rate_in_force() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_contract_resource_sync_rate_in_force ON public.contract_resources;
CREATE TRIGGER zz_contract_resource_sync_rate_in_force
  AFTER UPDATE OF components, benefits, deductions, employer_contributions, salary_structure, gross
  ON public.contract_resources
  FOR EACH ROW EXECUTE FUNCTION public.contract_resource_sync_rate_in_force();
