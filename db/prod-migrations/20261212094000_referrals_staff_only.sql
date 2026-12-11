-- Referrals to open positions come from staff (back office, field officers, heads, leadership) — not guards.
DO $$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef('public.rec_refer_candidate(uuid,text,text,text)'::regprocedure) INTO src;
  IF position('current_user_is_backoffice' in src) = 0 THEN
    src := replace(src, 'IF NOT public.is_current_employee_active() THEN RAISE EXCEPTION ''Not allowed''; END IF;',
      'IF NOT public.is_current_employee_active() OR NOT (public.is_admin_user() OR public.current_user_is_backoffice()) THEN RAISE EXCEPTION ''Referrals are made by staff — ask your field officer or HR''; END IF;');
    IF position('current_user_is_backoffice' in src) = 0 THEN RAISE EXCEPTION 'guard not replaced'; END IF;
    EXECUTE src;
  END IF;
END $$;
