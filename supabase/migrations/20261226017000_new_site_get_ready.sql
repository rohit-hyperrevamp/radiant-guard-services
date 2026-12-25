-- A won deal: the site's named HR executive and payroll manager hear about it, and a "Get the site ready" checklist
-- (field officer, guards posted against the contract, payroll window) is read from data that already exists.
CREATE OR REPLACE FUNCTION public.site_readiness(_lead uuid DEFAULT NULL, _unit uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH won AS (
    SELECT DISTINCT cc.id AS contract_id, u.id AS unit_id, u.code, u.name, cc.start_date, cc.payroll_window_id, u.hr_executive_id, u.payroll_manager_id
      FROM public.crm_deal_wins w JOIN public.client_contracts cc ON cc.id = ANY (w.contract_ids) AND cc.status = 'active'
      JOIN public.units u ON u.id = cc.unit_id
     WHERE (_lead IS NOT NULL OR _unit IS NOT NULL) AND (_lead IS NULL OR w.lead_id = _lead) AND (_unit IS NULL OR u.id = _unit)
       AND (_lead IS NOT NULL OR w.won_at > now() - interval '120 days')
       AND (coalesce(public.crm_lead_visible(w.lead_id), false)
            OR coalesce(public.current_user_module_access('contracts', 'view'), false)
            OR public.current_user_candidate_id() IN (u.hr_executive_id, u.payroll_manager_id)))
  SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', w.unit_id, 'code', w.code, 'name', w.name, 'start_date', w.start_date,
      'field_officers', ARRAY(SELECT c.full_name FROM public.field_officer_scope f JOIN public.candidates c ON c.id = f.candidate_id
                               AND c.role_key = 'field_officer' AND c.status = 'active' AND coalesce(c.is_enabled, true)
                             WHERE f.unit_id = w.unit_id GROUP BY c.id, c.full_name ORDER BY bool_or(coalesce(f.is_primary, false)) DESC, c.full_name),
      'headcount', (SELECT coalesce(sum(r.quantity), 0) FROM public.contract_resources r WHERE r.contract_id = w.contract_id),
      'posted', (SELECT count(DISTINCT cu.candidate_id) FROM public.candidate_units cu
                   JOIN public.candidates c ON c.id = cu.candidate_id AND c.status = 'active' AND coalesce(c.is_enabled, true)
                  WHERE cu.unit_id = w.unit_id AND NOT coalesce(cu.is_reliever, false)
                    AND coalesce(cu.designation_id, c.designation_id) IN (SELECT r.designation_id FROM public.contract_resources r WHERE r.contract_id = w.contract_id)),
      'payroll_window', (SELECT coalesce(nullif(p.label, ''), p.window_start_day || ' to ' || p.window_end_day) FROM public.payroll_windows p WHERE p.id = w.payroll_window_id),
      'hr_executive', (SELECT full_name FROM public.candidates WHERE id = w.hr_executive_id),
      'payroll_manager', (SELECT full_name FROM public.candidates WHERE id = w.payroll_manager_id)) ORDER BY w.code), '[]'::jsonb)
    FROM won w;
$$;
REVOKE ALL ON FUNCTION public.site_readiness(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_readiness(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.new_site_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT p.id AS person, u.id AS unit_id, u.code, u.name, cc.start_date
      FROM public.client_contracts cc JOIN public.units u ON u.id = cc.unit_id
      CROSS JOIN LATERAL unnest(ARRAY[u.hr_executive_id, u.payroll_manager_id]) x(id)
      JOIN public.candidates p ON p.id = x.id AND p.status = 'active' AND coalesce(p.is_enabled, true)
     WHERE cc.id = ANY (NEW.contract_ids) AND cc.status = 'active'
  LOOP
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(r.person), 'new_site', 'New site · ' || concat_ws(' ', r.code, r.name),
      'The contract is live' || coalesce(' from ' || to_char(r.start_date, 'DD Mon YYYY'), '') || '. Open it to see what is still needed before the first duty.',
      '/admin/sales/clients/' || r.unit_id, 'unit', r.unit_id::text);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL; -- never stop the approval
END $$;
REVOKE ALL ON FUNCTION public.new_site_notify() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_new_site_notify ON public.crm_deal_wins;
CREATE TRIGGER zz_new_site_notify AFTER INSERT ON public.crm_deal_wins FOR EACH ROW EXECUTE FUNCTION public.new_site_notify();
