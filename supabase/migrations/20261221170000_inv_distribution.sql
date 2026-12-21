-- State-wise uniform distribution (owner 21-Dec): state → branch → field officer → guard, with pieces and money
-- at every step and the guards who have NOT received a uniform yet. Read-only; one SECURITY DEFINER feed.
-- A branch's state comes from its client sites (most common client/billing state), else its GST state, else
-- the branch "state" setting (which holds branch names like PUNE) — so city branches roll up to Maharashtra.
-- Access: Uniform Manager "State-wise distribution" view, or "Who got what" view; branch-scoped people see
-- only their branches. Money = pieces × issue price (charged to staff); cost only with "See costs".
create or replace function public.inv_distribution(_p jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public' set client_min_messages to 'warning' as $$
DECLARE
  f date := nullif(_p->>'from', '')::date;
  t date := nullif(_p->>'to', '')::date;
  st text := nullif(_p->>'state', '');
  costs boolean := public.inv_can_view_costs();
  scoped boolean := public.current_user_has_branch_scope() AND NOT public.is_admin_user();
  out jsonb;
BEGIN
  IF NOT (public.inv_can('distribution', 'view') OR public.inv_can('stock_ledger', 'view')) THEN
    RAISE EXCEPTION 'You need Uniform Manager "State-wise distribution" view in Access Control';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _d_br (id uuid, name text, state text) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _d_mv (step text, ref_no text, at date, status text, branch_id uuid, fo_id uuid, guard_id uuid,
    item text, qty numeric, received numeric, value numeric, cost numeric) ON COMMIT DROP;
  TRUNCATE _d_br; TRUNCATE _d_mv;

  INSERT INTO _d_br
  SELECT b.id, b.name, coalesce(
      (SELECT initcap(trim(coalesce(nullif(u.client_state, ''), nullif(u.billing_state, ''))))
         FROM public.units u WHERE u.branch_id = b.id AND coalesce(nullif(u.client_state, ''), nullif(u.billing_state, '')) IS NOT NULL
        GROUP BY 1 ORDER BY count(*) DESC LIMIT 1),
      nullif(initcap(trim(b.gst_state_name)), ''), initcap(s.name), 'Unknown')
    FROM public.branches b LEFT JOIN public.states s ON s.id = b.state_id
   WHERE NOT scoped OR b.id::text IN (SELECT public.current_user_branch_scope_ids());

  -- 1. Warehouse → branch (transfers)
  INSERT INTO _d_mv
  SELECT 'branch', x.transfer_number, x.transfer_date, x.status, x.destination_id, NULL, NULL,
         trim(it.name || ' ' || coalesce(nullif(l.size_value, ''), '')), l.dispatched_qty, coalesce(l.received_qty, 0),
         l.dispatched_qty * coalesce(it.standard_issue_price, 0), l.dispatched_qty * coalesce(c.standard_cost, 0)
    FROM public.inv_transfers x JOIN public.inv_transfer_lines l ON l.transfer_id = x.id
    JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = l.item_id
   WHERE x.destination_type = 'branch' AND x.status <> 'cancelled'
     AND (f IS NULL OR x.transfer_date >= f) AND (t IS NULL OR x.transfer_date <= t);

  -- 2. Branch/warehouse → field officer (transfers or hand-overs)
  INSERT INTO _d_mv
  SELECT 'fo', x.transfer_number, x.transfer_date, x.status,
         CASE WHEN x.source_type = 'branch' THEN x.source_id ELSE (SELECT u.branch_id FROM public.candidates p JOIN public.units u ON u.id = p.unit_id WHERE p.id = x.destination_id) END,
         x.destination_id, NULL, trim(it.name || ' ' || coalesce(nullif(l.size_value, ''), '')), l.dispatched_qty, coalesce(l.received_qty, 0),
         l.dispatched_qty * coalesce(it.standard_issue_price, 0), l.dispatched_qty * coalesce(c.standard_cost, 0)
    FROM public.inv_transfers x JOIN public.inv_transfer_lines l ON l.transfer_id = x.id
    JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = l.item_id
   WHERE x.destination_type = 'field_officer' AND x.status <> 'cancelled'
     AND (f IS NULL OR x.transfer_date >= f) AND (t IS NULL OR x.transfer_date <= t);
  INSERT INTO _d_mv
  SELECT 'fo', i.issuance_number, coalesce(i.issuance_date, i.created_at::date), i.status,
         CASE WHEN i.source_type = 'branch' THEN i.source_id ELSE (SELECT u.branch_id FROM public.candidates p JOIN public.units u ON u.id = p.unit_id WHERE p.id = i.destination_id) END,
         i.destination_id, NULL, trim(it.name || ' ' || coalesce(nullif(l.size_value, ''), '')), l.qty,
         CASE WHEN i.status = 'completed' THEN l.qty ELSE 0 END,
         l.qty * coalesce(nullif(l.issue_price, 0), it.standard_issue_price, 0), l.qty * coalesce(c.standard_cost, 0)
    FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id
    JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = l.item_id
   WHERE i.kind = 'issue' AND i.destination_type = 'field_officer' AND i.status IN ('issued', 'completed')
     AND (f IS NULL OR coalesce(i.issuance_date, i.created_at::date) >= f) AND (t IS NULL OR coalesce(i.issuance_date, i.created_at::date) <= t);

  -- 3. → guard (hand-overs; completed = guard confirmed with their code)
  INSERT INTO _d_mv
  SELECT 'guard', i.issuance_number, coalesce(i.issuance_date, i.created_at::date), i.status,
         -- Follow the chain: the giver's branch (branch itself, or the field officer's branch), else the guard's own site branch.
         coalesce(CASE WHEN i.source_type = 'branch' THEN i.source_id END,
                  CASE WHEN i.source_type = 'field_officer' THEN (SELECT u.branch_id FROM public.candidates p JOIN public.units u ON u.id = p.unit_id WHERE p.id = i.source_id) END,
                  (SELECT u.branch_id FROM public.candidates p JOIN public.units u ON u.id = p.unit_id WHERE p.id = i.destination_id)),
         CASE WHEN i.source_type = 'field_officer' THEN i.source_id END, i.destination_id,
         trim(it.name || ' ' || coalesce(nullif(l.size_value, ''), '')), l.qty, CASE WHEN i.status = 'completed' THEN l.qty ELSE 0 END,
         l.qty * coalesce(nullif(l.issue_price, 0), it.standard_issue_price, 0), l.qty * coalesce(c.standard_cost, 0)
    FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id
    JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = l.item_id
   WHERE i.kind = 'issue' AND i.destination_type IN ('guard', 'security_guard') AND i.status IN ('issued', 'completed')
     AND (f IS NULL OR coalesce(i.issuance_date, i.created_at::date) >= f) AND (t IS NULL OR coalesce(i.issuance_date, i.created_at::date) <= t);

  DELETE FROM _d_mv m WHERE m.branch_id IS NOT NULL AND m.branch_id NOT IN (SELECT id FROM _d_br);
  IF scoped THEN DELETE FROM _d_mv WHERE branch_id IS NULL; END IF;

  IF st IS NULL THEN
    WITH g AS (  -- active guards and whether they ever confirmed a uniform
      SELECT c.id, b.state, EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.kind = 'issue' AND i.status = 'completed'
               AND i.destination_type IN ('guard','security_guard') AND i.destination_id = c.id) got
        FROM public.candidates c JOIN public.units u ON u.id = c.unit_id JOIN _d_br b ON b.id = u.branch_id
       WHERE c.role_key IN ('guard','security_guard') AND c.status = 'active' AND c.is_enabled
    ), s AS (SELECT DISTINCT state FROM _d_br)
    SELECT jsonb_build_object('can_costs', costs, 'states', coalesce(jsonb_agg(jsonb_build_object(
        'state', s.state,
        'branches', (SELECT count(*) FROM _d_br b WHERE b.state = s.state),
        'branches_sent', (SELECT count(DISTINCT m.branch_id) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'branch'),
        'sent_qty', (SELECT coalesce(sum(m.qty), 0) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'branch'),
        'received_qty', (SELECT coalesce(sum(m.received), 0) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'branch'),
        'value', (SELECT round(coalesce(sum(m.value), 0), 2) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'branch'),
        'cost', CASE WHEN costs THEN (SELECT round(coalesce(sum(m.cost), 0), 2) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'branch') END,
        'fo_count', (SELECT count(DISTINCT m.fo_id) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'fo'),
        'fo_qty', (SELECT coalesce(sum(m.qty), 0) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'fo'),
        'guard_qty', (SELECT coalesce(sum(m.qty), 0) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'guard'),
        'guard_value', (SELECT round(coalesce(sum(m.value), 0), 2) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'guard'),
        'guards_received', (SELECT count(DISTINCT m.guard_id) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'guard' AND m.status = 'completed'),
        'guards_waiting', (SELECT count(DISTINCT m.guard_id) FROM _d_mv m JOIN _d_br b ON b.id = m.branch_id WHERE b.state = s.state AND m.step = 'guard' AND m.status = 'issued'),
        'guards_total', (SELECT count(*) FROM g WHERE g.state = s.state),
        'guards_without', (SELECT count(*) FROM g WHERE g.state = s.state AND NOT g.got)
      ) ORDER BY s.state), '[]'::jsonb))
      INTO out FROM s;
    RETURN out;
  END IF;

  -- One state: every branch with its shipments, field officers, guards and the guards still without a uniform.
  WITH b AS (SELECT * FROM _d_br WHERE state = st),
  lines AS (  -- one row per document per person, items listed
    SELECT m.step, m.branch_id, m.fo_id, m.guard_id, m.ref_no, m.at, m.status,
           sum(m.qty) qty, sum(m.received) received, round(sum(m.value), 2) value, round(sum(m.cost), 2) cost,
           string_agg(m.item || ' × ' || trim(to_char(m.qty, 'FM999990.##')), ', ' ORDER BY m.item) items
      FROM _d_mv m WHERE m.branch_id IN (SELECT id FROM b)
     GROUP BY 1,2,3,4,5,6,7
  ),
  person AS (SELECT p.id, p.full_name, coalesce(p.employee_code, p.candidate_code) code, u.name unit_name
               FROM public.candidates p LEFT JOIN public.units u ON u.id = p.unit_id),
  docs AS (
    SELECT l.*, jsonb_build_object('no', l.ref_no, 'date', l.at, 'status', l.status, 'qty', l.qty, 'received', l.received,
             'value', l.value, 'cost', CASE WHEN costs THEN l.cost END, 'items', l.items) doc FROM lines l
  ),
  guards AS (
    SELECT d.branch_id, d.fo_id, d.guard_id, jsonb_build_object('id', d.guard_id, 'name', p.full_name, 'code', p.code, 'unit', p.unit_name,
             'qty', sum(d.qty), 'value', round(sum(d.value), 2),
             'status', CASE WHEN bool_or(d.status = 'completed') THEN 'received' ELSE 'waiting' END,
             'last', max(d.at), 'docs', jsonb_agg(d.doc ORDER BY d.at DESC)) j
      FROM docs d LEFT JOIN person p ON p.id = d.guard_id WHERE d.step = 'guard'
     GROUP BY d.branch_id, d.fo_id, d.guard_id, p.full_name, p.code, p.unit_name
  ),
  fos AS (
    SELECT x.branch_id, x.fo_id, jsonb_build_object('id', x.fo_id, 'name', p.full_name, 'code', p.code,
             'qty', coalesce((SELECT sum(d.qty) FROM docs d WHERE d.step = 'fo' AND d.fo_id = x.fo_id AND d.branch_id = x.branch_id), 0),
             'value', coalesce((SELECT round(sum(d.value), 2) FROM docs d WHERE d.step = 'fo' AND d.fo_id = x.fo_id AND d.branch_id = x.branch_id), 0),
             'given_qty', coalesce((SELECT sum((g.j->>'qty')::numeric) FROM guards g WHERE g.fo_id = x.fo_id AND g.branch_id = x.branch_id), 0),
             'docs', coalesce((SELECT jsonb_agg(d.doc ORDER BY d.at DESC) FROM docs d WHERE d.step = 'fo' AND d.fo_id = x.fo_id AND d.branch_id = x.branch_id), '[]'::jsonb),
             'guards', coalesce((SELECT jsonb_agg(g.j ORDER BY g.j->>'name') FROM guards g WHERE g.fo_id = x.fo_id AND g.branch_id = x.branch_id), '[]'::jsonb)) j
      FROM (SELECT DISTINCT branch_id, fo_id FROM docs WHERE fo_id IS NOT NULL) x LEFT JOIN person p ON p.id = x.fo_id
  ),
  without AS (
    SELECT u.branch_id, jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name, 'code', coalesce(c.employee_code, c.candidate_code),
             'unit', u.name, 'waiting', EXISTS (SELECT 1 FROM _d_mv m WHERE m.step = 'guard' AND m.guard_id = c.id AND m.status = 'issued'))
             ORDER BY u.name, c.full_name) j, count(*) n
      FROM public.candidates c JOIN public.units u ON u.id = c.unit_id
     WHERE u.branch_id IN (SELECT id FROM b) AND c.role_key IN ('guard','security_guard') AND c.status = 'active' AND c.is_enabled
       AND NOT EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.kind = 'issue' AND i.status = 'completed'
                        AND i.destination_type IN ('guard','security_guard') AND i.destination_id = c.id)
     GROUP BY u.branch_id
  )
  SELECT jsonb_build_object('state', st, 'can_costs', costs, 'branches', coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'name', b.name,
      'sent_qty', coalesce((SELECT sum(d.qty) FROM docs d WHERE d.step = 'branch' AND d.branch_id = b.id), 0),
      'received_qty', coalesce((SELECT sum(d.received) FROM docs d WHERE d.step = 'branch' AND d.branch_id = b.id), 0),
      'value', coalesce((SELECT round(sum(d.value), 2) FROM docs d WHERE d.step = 'branch' AND d.branch_id = b.id), 0),
      'cost', CASE WHEN costs THEN coalesce((SELECT round(sum(d.cost), 2) FROM docs d WHERE d.step = 'branch' AND d.branch_id = b.id), 0) END,
      'shipments', coalesce((SELECT jsonb_agg(d.doc ORDER BY d.at DESC) FROM docs d WHERE d.step = 'branch' AND d.branch_id = b.id), '[]'::jsonb),
      'field_officers', coalesce((SELECT jsonb_agg(f.j ORDER BY f.j->>'name') FROM fos f WHERE f.branch_id = b.id), '[]'::jsonb),
      'direct_guards', coalesce((SELECT jsonb_agg(g.j ORDER BY g.j->>'name') FROM guards g WHERE g.branch_id = b.id AND g.fo_id IS NULL), '[]'::jsonb),
      'guards_total', (SELECT count(*) FROM public.candidates c JOIN public.units u ON u.id = c.unit_id
                        WHERE u.branch_id = b.id AND c.role_key IN ('guard','security_guard') AND c.status = 'active' AND c.is_enabled),
      'without_count', coalesce((SELECT w.n FROM without w WHERE w.branch_id = b.id), 0),
      'without', coalesce((SELECT w.j FROM without w WHERE w.branch_id = b.id), '[]'::jsonb)
    ) ORDER BY b.name), '[]'::jsonb))
    INTO out FROM b;
  RETURN out;
END $$;
revoke all on function public.inv_distribution(jsonb) from public, anon;
grant execute on function public.inv_distribution(jsonb) to authenticated;

-- Who sees "Who got what" also sees the new page (separate switch from here on).
insert into public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select r.role_key, r.module_key, 'distribution', r.can_view, false, false, false from public.role_permissions r
 where r.module_key = 'inventory' and r.sub_module_key = 'stock_ledger'
   and not exists (select 1 from public.role_permissions x where x.role_key = r.role_key and x.module_key = 'inventory' and x.sub_module_key = 'distribution');
insert into public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select a.scope_type, a.scope_id, a.department_id, a.module_key, 'distribution', a.can_view, false, false, false from public.access_overrides a
 where a.module_key = 'inventory' and a.sub_module_key = 'stock_ledger'
   and not exists (select 1 from public.access_overrides x where x.scope_type = a.scope_type and x.scope_id is not distinct from a.scope_id
                     and x.department_id is not distinct from a.department_id and x.module_key = 'inventory' and x.sub_module_key = 'distribution');
