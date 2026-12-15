-- Preview of the codes a deal will create (owner 15-Dec: step-by-step new organisation → new client from a prospect).
-- Read-only: the real codes are still taken inside crm_build_contract_draft under its lock.
CREATE OR REPLACE FUNCTION public.crm_next_codes() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o bigint; u bigint;
BEGIN
  IF NOT public.current_user_can_crm() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(max((substring(code FROM '^ORG([0-9]+)$'))::bigint), 0) INTO o FROM public.customers WHERE code ~* '^ORG[0-9]+$';
  SELECT coalesce(max((substring(code FROM '^CLI([0-9]+)$'))::bigint), 0) INTO u FROM public.units WHERE code ~* '^CLI[0-9]+$';
  RETURN jsonb_build_object('org_next', o + 1, 'client_next', u + 1);
END $$;
REVOKE ALL ON FUNCTION public.crm_next_codes() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.crm_next_codes() TO authenticated;
