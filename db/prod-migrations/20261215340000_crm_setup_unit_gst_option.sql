-- The client form needs to know whether the deal's contract charges GST (then GSTIN is required).
CREATE OR REPLACE FUNCTION public.crm_setup_unit(_unit uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.crm_setup_unit_allowed(_unit) IS NULL THEN RAISE EXCEPTION 'This client is not open for setup' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT to_jsonb(u) || jsonb_build_object('_gst_option',
            (SELECT cc.gst_option FROM public.client_contracts cc WHERE cc.unit_id = u.id AND cc.approval_status = 'pending' ORDER BY cc.created_at DESC LIMIT 1))
          FROM public.units u WHERE u.id = _unit);
END $$;
