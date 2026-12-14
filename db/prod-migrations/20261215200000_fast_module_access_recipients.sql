-- user_ids_with_module_access evaluated Access Control once per signed-in person (~30 ms × 210 people ≈ 7 s), so a
-- sales deal approval (crm_apply_deal → recruiters to notify) hit the 8 s API statement timeout (TEST QA run, 15-Dec).
-- Same answer, evaluated once per access profile: people whose result can only differ by role / department /
-- designation share one evaluation; anyone with an employee-level override, a secondary billable posting or a phone
-- shared by several records is still evaluated individually through the real resolver.
CREATE OR REPLACE FUNCTION public.user_ids_with_module_access(_module text, _action text DEFAULT 'view'::text)
 RETURNS TABLE(user_id uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE saved text := current_setting('request.jwt.claims', true); r record; ok boolean; out uuid[] := '{}';
        cache jsonb := '{}'::jsonb; k text;
BEGIN
  FOR r IN
    WITH cands AS (
      SELECT DISTINCT ON (u.id) u.id, u.email, c.id AS cid, c.mobile, c.role_key, c.department_id, c.designation_id
      FROM auth.users u
      JOIN public.candidates c ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
      WHERE c.status IN ('active','approved') AND coalesce(c.is_enabled, true)
    )
    SELECT x.*,
      (SELECT count(*) FROM public.candidates c2 WHERE c2.mobile = x.mobile) AS records,
      EXISTS (SELECT 1 FROM public.access_overrides o WHERE o.scope_type = 'employee' AND o.scope_id = x.cid) AS own_rule,
      EXISTS (SELECT 1 FROM public.candidate_units cu JOIN public.designations d ON d.id = cu.designation_id AND d.billable
              WHERE cu.candidate_id = x.cid AND NOT cu.is_reliever AND cu.designation_id IS DISTINCT FROM x.designation_id) AS second_post
    FROM cands x
  LOOP
    k := CASE WHEN r.records > 1 OR r.own_rule OR r.second_post THEN 'u:' || r.id
              ELSE 'p:' || coalesce(r.role_key, '') || '|' || coalesce(r.department_id::text, '') || '|' || coalesce(r.designation_id::text, '') END;
    IF cache ? k THEN
      ok := (cache ->> k)::boolean;
    ELSE
      PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated', 'email', r.email)::text, true);
      BEGIN ok := public.current_user_module_access(_module, _action); EXCEPTION WHEN others THEN ok := false; END;
      cache := cache || jsonb_build_object(k, ok);
    END IF;
    IF ok THEN out := out || r.id; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(saved, ''), true);
  RETURN QUERY SELECT unnest(out);
END $function$;
