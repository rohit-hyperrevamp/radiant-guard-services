-- An offer approved after the candidate was closed (rejected / withdrawn) must not create an employee.
-- Only the one check is added; the rest of the function stays as it is. Safe to run twice.
DO $do$
DECLARE d text := pg_get_functiondef('public.rec_onboard_do(uuid)'::regprocedure); a text := 'where id = r.candidate_id for update;';
BEGIN
  IF position('no longer waiting to join' in d) > 0 THEN RETURN; END IF;
  IF (length(d) - length(replace(d, a, ''))) <> length(a) THEN RAISE EXCEPTION 'rec_onboard_do has changed: add the stage check by hand'; END IF;
  EXECUTE replace(d, a, a || E'\n  if c.stage is distinct from ''pending_onboarding'' then raise exception ''% is no longer waiting to join. Open the candidate to see what happened.'', c.full_name; end if;');
END $do$;
