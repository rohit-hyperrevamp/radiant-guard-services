-- "Rate card needed" on a deal: one button asks the contracts team through a normal task (create_task_group) with the
-- draft's link. While that task is open the same deal cannot be asked again.
CREATE OR REPLACE FUNCTION public._rate_card_task_mark(_lead uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$ SELECT 'Deal reference: ' || lead_code || '.' FROM public.crm_leads WHERE id = _lead $$;

CREATE OR REPLACE FUNCTION public.crm_rate_card_ask_state(_lead uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT coalesce(public.crm_lead_visible(_lead), false) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object('asked_at', min(t.created_at), 'people', to_jsonb(array_agg(DISTINCT c.full_name)))
            FROM public.tasks t JOIN public.candidates c ON c.id = t.assignee_id
           WHERE position(public._rate_card_task_mark(_lead) IN t.description) > 0 AND t.status NOT IN ('completed', 'cancelled')
          HAVING count(*) > 0);
END $$;

CREATE OR REPLACE FUNCTION public.crm_ask_rate_card(_lead uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.crm_leads; _missing text; _team uuid[]; _me uuid := public.current_user_candidate_id(); _state jsonb;
BEGIN
  IF NOT coalesce(public.crm_lead_visible(_lead), false) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id = _lead FOR UPDATE; -- two clicks at once make one task
  _state := public.crm_rate_card_ask_state(_lead);
  IF _state IS NOT NULL THEN RETURN _state || jsonb_build_object('already', true); END IF;
  SELECT string_agg(x.line, E'\n') INTO _missing FROM (
    SELECT concat_ws(' ', un.code, un.name) || ' — ' || string_agg(coalesce(d.name, 'Role') || ' × ' || cr.quantity, ', ' ORDER BY cr.sort_order)
           || E'\nDraft: /admin/contracts/client-contracts?tab=prospect&unit=' || un.id AS line
      FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id AND cc.approval_status = 'pending'
      JOIN public.units un ON un.id = cc.unit_id JOIN public.contract_resources cr ON cr.contract_id = cc.id
      LEFT JOIN public.designations d ON d.id = cr.designation_id
     WHERE lc.lead_id = _lead AND jsonb_array_length(coalesce(cr.components, '[]'::jsonb)) = 0
     GROUP BY un.id, un.code, un.name) x;
  IF _missing IS NULL THEN RAISE EXCEPTION 'Every role on this deal already has its rate card.'; END IF;
  -- Contracts team = people who may edit contracts; admins and leadership only when nobody else can. At most five.
  WITH p AS (
    SELECT DISTINCT ON (c.id) c.id, c.full_name, coalesce(c.role_key, '') IN ('super_admin', 'admin', 'leadership') AS boss
      FROM public.user_ids_with_module_access('contracts', 'edit') u(user_id)
      JOIN auth.users au ON au.id = u.user_id
      JOIN public.candidates c ON c.mobile = substring(au.email FROM 'phone-(\d+)@radiantguard\.local')
     WHERE c.status IN ('active', 'approved') AND c.is_enabled AND c.id IS DISTINCT FROM _me)
  SELECT array_agg(y.id) INTO _team FROM (
    SELECT p.id FROM p WHERE NOT p.boss OR NOT EXISTS (SELECT 1 FROM p q WHERE NOT q.boss) ORDER BY p.full_name LIMIT 5) y;
  IF _team IS NULL THEN RAISE EXCEPTION 'Nobody can edit contracts yet. Ask your admin to choose the contracts team in Access Control.'; END IF;
  PERFORM public.create_task_group('Fill the rate card · ' || l.company_name,
    'The client accepted. These roles have no rate card yet:' || E'\n' || _missing || E'\n\n' || public._rate_card_task_mark(_lead),
    '{}'::uuid[], _team, now() + interval '1 day', 'high', '{}'::uuid[], '{}'::uuid[]);
  RETURN public.crm_rate_card_ask_state(_lead);
END $$;
REVOKE ALL ON FUNCTION public._rate_card_task_mark(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_rate_card_ask_state(uuid), public.crm_ask_rate_card(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_rate_card_ask_state(uuid), public.crm_ask_rate_card(uuid) TO authenticated;
