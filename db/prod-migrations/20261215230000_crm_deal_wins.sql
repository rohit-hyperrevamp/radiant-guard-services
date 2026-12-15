-- Closed deals register (owner 15-Dec): every won deal keeps who closed it (the lead's owner = the sales person),
-- the client, the agreed monthly value, the month, the contracts and who approved — visible to leadership
-- (sales_marketing::view_all) and to the closer; written only by crm_apply_deal on leadership approval.
CREATE TABLE IF NOT EXISTS public.crm_deal_wins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL UNIQUE REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  lead_code text, company_name text NOT NULL,
  closed_by uuid REFERENCES public.candidates(id), closed_by_name text NOT NULL DEFAULT '',
  closed_month date NOT NULL, won_at timestamptz NOT NULL DEFAULT now(),
  monthly_value numeric NOT NULL DEFAULT 0, quote_id uuid, contract_ids uuid[] NOT NULL DEFAULT '{}',
  sites int NOT NULL DEFAULT 0, people int NOT NULL DEFAULT 0,
  approved_by uuid REFERENCES public.candidates(id), approved_by_name text NOT NULL DEFAULT '',
  approval_request_id uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_deal_wins_month ON public.crm_deal_wins(closed_month, closed_by);
ALTER TABLE public.crm_deal_wins ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.crm_deal_wins FROM anon, authenticated;
GRANT SELECT ON public.crm_deal_wins TO authenticated;
DROP POLICY IF EXISTS crm_deal_wins_read ON public.crm_deal_wins;
CREATE POLICY crm_deal_wins_read ON public.crm_deal_wins FOR SELECT TO authenticated
  USING (public.current_user_can_crm() AND (public.crm_view_all() OR closed_by = public.current_user_candidate_id()));
DROP TRIGGER IF EXISTS zz_audit ON public.crm_deal_wins;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.crm_deal_wins FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('sales_marketing');

-- Deals already won before this register existed.
INSERT INTO public.crm_deal_wins(lead_id, lead_code, company_name, closed_by, closed_by_name, closed_month, won_at, monthly_value, contract_ids, sites)
SELECT l.id, l.lead_code, l.company_name, l.owner_id, coalesce(c.full_name, l.owner_name, ''),
       date_trunc('month', (l.won_at AT TIME ZONE 'Asia/Kolkata'))::date, l.won_at, coalesce(l.estimated_monthly_value, 0),
       CASE WHEN l.converted_contract_id IS NULL THEN '{}' ELSE ARRAY[l.converted_contract_id] END,
       CASE WHEN l.converted_contract_id IS NULL THEN 0 ELSE 1 END
FROM public.crm_leads l LEFT JOIN public.candidates c ON c.id = l.owner_id
WHERE l.stage_key = 'won' AND l.won_at IS NOT NULL
ON CONFLICT (lead_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.crm_apply_deal(_req approval_requests)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l public.crm_leads; c record; code text; first_c uuid; first_u uuid; cust uuid; opened int := 0; total_pos int := 0;
        r record; u uuid; approver text; owner_user uuid; requester_user uuid; total numeric;
BEGIN
  SELECT * INTO l FROM public.crm_leads WHERE id = _req.entity_id FOR UPDATE;
  IF l.id IS NULL THEN RAISE EXCEPTION 'The deal no longer exists'; END IF;
  PERFORM set_config('app.crm_deal', 'on', true);
  FOR c IN SELECT cc.*, un.customer_id AS cust_id, un.branch_id AS unit_branch, un.name AS unit_name, un.code AS unit_code, lc.site_name
           FROM public.crm_lead_contracts lc JOIN public.client_contracts cc ON cc.id = lc.contract_id
           JOIN public.units un ON un.id = cc.unit_id
           WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid
             AND cc.approval_status = 'pending' AND cc.record_type = 'prospect'
           ORDER BY lc.created_at LOOP
    IF EXISTS (SELECT 1 FROM public.client_contracts x WHERE x.unit_id = c.unit_id AND x.record_type = 'client' AND x.status = 'active' AND x.id <> c.id) THEN
      RAISE EXCEPTION 'Site % already has a live contract. End it before approving this deal.', c.unit_code;
    END IF;
    UPDATE public.customers SET status = 'active' WHERE id = c.cust_id AND status = 'inactive';
    UPDATE public.units SET status = 'active', contract_start_date = coalesce(contract_start_date, c.start_date),
      contract_end_date = coalesce(contract_end_date, c.end_date), onboarding_date = coalesce(onboarding_date, c.start_date)
    WHERE id = c.unit_id;
    code := public.crm_next_code('contract', 'CON');
    UPDATE public.client_contracts SET approval_status = 'approved', approved_by = auth.uid(), approved_at = now(),
      status = 'active', rejection_reason = '', rejected_by = NULL, rejected_at = NULL, record_type = 'client',
      promoted_at = coalesce(promoted_at, now()), contract_code = coalesce(nullif(contract_code, ''), code), prospect_stage = 'closed'
    WHERE id = c.id;
    first_c := coalesce(first_c, c.id); first_u := coalesce(first_u, c.unit_id); cust := coalesce(cust, c.cust_id);
    FOR r IN SELECT cr.designation_id, cr.quantity, cr.shift_hours, d.name dname, coalesce(d.billable, false) billable,
               -- Monthly gross wage of the role (pay lines + benefits, never reliever / fee) = the opening's salary.
               round((SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.components, '[]'::jsonb)) x)
                 + (SELECT coalesce(sum(coalesce(nullif(x->>'amount', '')::numeric, 0)), 0) FROM jsonb_array_elements(coalesce(cr.benefits, '[]'::jsonb)) x
                     WHERE coalesce(x->>'name', '') !~* 'reliev|management|mgmt|service\s*(fee|charge)|agency')) gross_wage
             FROM public.contract_resources cr LEFT JOIN public.designations d ON d.id = cr.designation_id
             WHERE cr.contract_id = c.id AND cr.quantity > 0 ORDER BY cr.sort_order LOOP
      INSERT INTO public.rec_openings(title, designation_id, branch_id, positions, description, status, workforce_class, billing_class,
        unit_id, crm_lead_id, created_by, salary_min, salary_max)
      VALUES (coalesce(r.dname, 'Staff') || ' — ' || c.unit_name || ' (' || c.unit_code || ')', r.designation_id, c.unit_branch, r.quantity,
        'New client ' || l.company_name || ', site ' || c.unit_name || ' (' || c.unit_code || '). ' || r.quantity || ' × ' || coalesce(r.dname, 'staff')
          || ', ' || r.shift_hours || '-hour shift. Contract starts ' || coalesce(to_char(c.start_date, 'DD Mon YYYY'), 'soon') || '. From sales deal ' || l.lead_code || '.',
        'open', CASE WHEN r.billable THEN 'blue_collar' ELSE 'white_collar' END, CASE WHEN r.billable THEN 'billable' ELSE 'non_billable' END,
        c.unit_id, l.id, auth.uid(), nullif(r.gross_wage, 0), nullif(r.gross_wage, 0));
      opened := opened + 1; total_pos := total_pos + r.quantity;
    END LOOP;
  END LOOP;
  IF first_c IS NULL THEN RAISE EXCEPTION 'No contract draft is waiting for this deal — ask the rep to build it again'; END IF;
  SELECT total_monthly INTO total FROM public.crm_quotes WHERE id = (_req.payload->>'quote_id')::uuid;
  UPDATE public.crm_leads SET stage_key = 'won', won_at = now(), converted_at = now(), converted_contract_id = first_c,
    customer_id = cust, unit_id = first_u, estimated_monthly_value = coalesce(total, estimated_monthly_value),
    next_follow_up_at = NULL, last_activity_at = now(), lost_reason = ''
  WHERE id = l.id;
  SELECT full_name INTO approver FROM public.candidates WHERE id = public.current_user_candidate_id();
  INSERT INTO public.crm_activities(lead_id, activity_type, subject, details, created_by, actor_id, created_by_name)
  VALUES (l.id, 'approval', 'Approved by ' || coalesce(approver, 'leadership') || ' — deal won',
    'Contract live. ' || opened || ' job opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ' (' || total_pos || ' people) sent to recruitment.',
    auth.uid(), public.current_user_candidate_id(), coalesce(approver, ''));
  owner_user := public.get_user_id_by_candidate(l.owner_id);
  requester_user := public.get_user_id_by_candidate(_req.requested_by);
  IF owner_user IS DISTINCT FROM requester_user THEN
    PERFORM public.crm_notify_user(owner_user, 'crm_lead', 'Deal won · ' || l.company_name,
      'Leadership approved the deal. The contract is live and recruitment has the openings.', '/admin/sales/prospects/' || l.id, l.id);
  END IF;
  FOR u IN SELECT user_id FROM public.user_ids_with_module_access('recruitment', 'edit') LOOP
    INSERT INTO public.notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT u, auth.uid(), 'recruitment', 'New openings · ' || l.company_name,
      total_pos || ' people needed (' || opened || ' opening' || CASE WHEN opened = 1 THEN '' ELSE 's' END || ') for the new client ' || l.company_name || '. Assign staff from Recruitment → Openings.',
      '/admin/hr/recruitment/openings', 'rec_opening', l.id::text
    WHERE u IS DISTINCT FROM auth.uid();
  END LOOP;
  -- Who closed it (owner 15-Dec): a permanent record per won deal — the lead's owner (the sales person), the
  -- client, monthly value, month, contracts and the approver — so leadership can see who closed what, when.
  INSERT INTO public.crm_deal_wins(lead_id, lead_code, company_name, closed_by, closed_by_name, closed_month, won_at,
    monthly_value, quote_id, contract_ids, sites, people, approved_by, approved_by_name, approval_request_id)
  SELECT l.id, l.lead_code, l.company_name, l.owner_id,
         coalesce((SELECT full_name FROM public.candidates WHERE id = l.owner_id), l.owner_name, ''),
         date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date, now(), coalesce(total, l.estimated_monthly_value, 0),
         (_req.payload->>'quote_id')::uuid,
         (SELECT coalesce(array_agg(lc.contract_id), '{}') FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         (SELECT count(*) FROM public.crm_lead_contracts lc WHERE lc.lead_id = l.id AND lc.quote_id = (_req.payload->>'quote_id')::uuid),
         total_pos, public.current_user_candidate_id(), coalesce(approver, ''), _req.id
  ON CONFLICT (lead_id) DO UPDATE SET closed_by = EXCLUDED.closed_by, closed_by_name = EXCLUDED.closed_by_name,
    closed_month = EXCLUDED.closed_month, won_at = EXCLUDED.won_at, monthly_value = EXCLUDED.monthly_value, quote_id = EXCLUDED.quote_id,
    contract_ids = EXCLUDED.contract_ids, sites = EXCLUDED.sites, people = EXCLUDED.people, approved_by = EXCLUDED.approved_by,
    approved_by_name = EXCLUDED.approved_by_name, approval_request_id = EXCLUDED.approval_request_id;
  PERFORM set_config('app.crm_deal', 'off', true);
END $function$

;
