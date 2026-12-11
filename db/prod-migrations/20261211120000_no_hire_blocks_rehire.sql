-- Blacklist (candidates.no_hire) is enforced in the database, not only in buttons.
--  * rehire_block_reason(candidate) tells the rehire dialog why a person cannot come back
--    (same access as the Aadhaar lookup, so field officers can see it).
--  * A rehire request for a no-hire person is refused.
--  * A no-hire person cannot be re-enabled / reactivated while the flag is still set;
--    clearing the flag is a separate, deliberate edit (Employees edit).
BEGIN;

CREATE OR REPLACE FUNCTION public.rehire_block_reason(_candidate_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE WHEN c.no_hire THEN
      'Blacklisted — marked "Do not rehire"'
      || COALESCE(' (' || NULLIF(r.name, '') || ')', '')
      || '. This person cannot be rehired.'
    END
  FROM public.candidates c
  LEFT JOIN public.offboarding_reasons r ON r.id = c.offboarding_reason_id
  WHERE c.id = _candidate_id
    AND (public.is_admin_user()
         OR public.current_user_module_access('employees', 'edit')
         OR public.current_user_can_submit_onboarding()
         OR public.current_user_can_approve_onboarding()
         OR public.current_user_can_recruit());
$$;
REVOKE ALL ON FUNCTION public.rehire_block_reason(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rehire_block_reason(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_no_hire_rehire_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.previous_candidate_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.candidates WHERE id = NEW.previous_candidate_id AND no_hire) THEN
    RAISE EXCEPTION 'This person is blacklisted (Do not rehire) and cannot be rehired.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_rehire_requests_no_hire ON public.rehire_requests;
CREATE TRIGGER a0_rehire_requests_no_hire
  BEFORE INSERT ON public.rehire_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_no_hire_rehire_request();

CREATE OR REPLACE FUNCTION public.enforce_no_hire_reactivation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.no_hire AND NEW.no_hire
     AND (OLD.status = 'inactive' OR NOT OLD.is_enabled)
     AND NEW.status IN ('active', 'approved') AND NEW.is_enabled THEN
    RAISE EXCEPTION 'This person is blacklisted (Do not rehire). Remove the blacklist first if this is intended.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_candidates_no_hire_reactivation ON public.candidates;
CREATE TRIGGER a0_candidates_no_hire_reactivation
  BEFORE UPDATE OF status, is_enabled ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_no_hire_reactivation();

COMMIT;
