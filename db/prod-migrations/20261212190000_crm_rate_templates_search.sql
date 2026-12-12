-- Sales proposal "Use the rate card of an existing contract": search all live contracts on the
-- server (client name, site code, contract code) instead of filtering only the 40 newest rows in
-- the browser, which made older contracts (e.g. CLI4198) impossible to find.
DROP FUNCTION IF EXISTS public.crm_rate_templates(uuid);
CREATE OR REPLACE FUNCTION public.crm_rate_templates(_designation uuid, _search text DEFAULT '')
 RETURNS TABLE(resource_id uuid, contract_code text, unit_code text, unit_name text, shift_hours integer, components jsonb, benefits jsonb, employer_contributions jsonb, round_off_final boolean, round_off_totals jsonb, payroll_day_base text, billing_day_base text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cr.id, cc.contract_code, un.code, un.name, cr.shift_hours, cr.components, cr.benefits, cr.employer_contributions,
         cr.round_off_final, cr.round_off_totals, pdb.name, bdb.name
  FROM public.contract_resources cr
  JOIN public.client_contracts cc ON cc.id = cr.contract_id
  JOIN public.units un ON un.id = cc.unit_id
  LEFT JOIN public.payroll_day_bases pdb ON pdb.id = cr.payroll_day_base_id
  LEFT JOIN public.billing_day_bases bdb ON bdb.id = cr.billing_day_base_id
  WHERE public.current_user_can_crm()
    AND (public.is_admin_user() OR public.current_user_action_allowed('sales_marketing', 'quotes', 'edit') IS NOT FALSE)
    AND cr.designation_id = _designation AND cc.record_type = 'client' AND cc.status = 'active'
    AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) > 0
    AND (coalesce(trim(_search), '') = ''
         OR NOT EXISTS (
           SELECT 1 FROM regexp_split_to_table(lower(trim(_search)), '\s+') w
           WHERE position(w IN lower(coalesce(un.name,'') || ' ' || coalesce(un.code,'') || ' ' || coalesce(cc.contract_code,''))) = 0))
  ORDER BY cc.start_date DESC NULLS LAST, cr.updated_at DESC
  LIMIT 40;
$function$;
REVOKE ALL ON FUNCTION public.crm_rate_templates(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_rate_templates(uuid, text) TO authenticated;
