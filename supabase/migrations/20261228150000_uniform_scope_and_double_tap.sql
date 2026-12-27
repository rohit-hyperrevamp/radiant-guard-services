-- Uniform Manager, 28-Dec-2026 end-to-end test. Safe to run twice.

-- 1. Whose stock may I use? "HQ-wide" means Edit on the job AND the right to see all stock (Stock view), the same
--    rule the dashboard card uses. Before, everyone without a branch scope counted as HQ-wide, so a field officer
--    (Edit on Give to guard / Requests / Collections for his own stock) could hand out the HQ store's or any
--    branch's pieces and answer requests waiting with HQ or a branch.
CREATE OR REPLACE FUNCTION public.inv_can_act_for(_type text, _id uuid, _sub text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE scoped boolean := public.current_user_has_branch_scope(); wide boolean;
BEGIN
  IF _type = 'defective' THEN
    RETURN public.inv_can_act_for(coalesce(public.inv_holder_type(_id), 'warehouse'), _id, _sub);
  END IF;
  IF public.is_admin_user() THEN RETURN true; END IF;
  wide := NOT scoped AND public.inv_can(_sub, 'edit') AND public.inv_can('stock_report', 'view');
  RETURN CASE _type
    WHEN 'warehouse' THEN wide
    WHEN 'branch' THEN _id IN (SELECT public.inv_my_branch_ids()) OR wide
    WHEN 'field_officer' THEN _id = public.current_user_candidate_id() OR wide
      OR (scoped AND public.inv_can(_sub, 'edit') AND public.is_candidate_in_current_user_branch(_id))
    ELSE false END;
END $function$;

DO $do$
DECLARE d text := pg_get_functiondef('public.inv_places_i_can_act_for(text)'::regprocedure);
        o text := $q$(public.inv_can(_sub, 'edit') AND NOT public.current_user_has_branch_scope())$q$;
BEGIN
  IF position('stock_report' IN d) > 0 THEN RETURN; END IF;
  IF position(o IN d) = 0 THEN RAISE EXCEPTION 'inv_places_i_can_act_for has changed; check it by hand'; END IF;
  EXECUTE replace(d, o, $q$(public.inv_can(_sub, 'edit') AND public.inv_can('stock_report', 'view') AND NOT public.current_user_has_branch_scope())$q$);
END $do$;

-- 2. Two identical requests at the same moment (double tap, retry on a weak network): the second waits for the first
--    and gets its result, instead of "duplicate key value violates unique constraint".
DO $do$
DECLARE f text; d text; v text; o text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inv_transfer_send(jsonb)','inv_po_receive(uuid,jsonb)','inv_guard_handover_start(jsonb)',
                           'inv_request_create(jsonb)','inv_collect_from_person(jsonb)','inv_return_to_vendor(jsonb)',
                           'asset_issue(uuid,uuid,text,text,date,date,text)'] LOOP
    d := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('pg_advisory_xact_lock' IN d) > 0 THEN CONTINUE; END IF;
    v := CASE WHEN f LIKE 'asset%' THEN '_key' ELSE 'key' END;
    o := 'IF ' || v || ' IS NOT NULL THEN';
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '% has changed; check it by hand', f; END IF;
    -- only the first one: the key check at the top
    EXECUTE overlay(d placing o || ' PERFORM pg_advisory_xact_lock(hashtextextended(' || v || ', 0));' from position(o IN d) for length(o));
  END LOOP;
END $do$;

-- 3. Guards and offboarded people read only their own transfers and hand-overs (the other stock tables already had this gate).
DROP POLICY IF EXISTS staff_data_gate ON public.inv_transfers;
CREATE POLICY staff_data_gate ON public.inv_transfers AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (SELECT public.current_user_is_backoffice()) OR source_id = (SELECT public.current_user_candidate_id())
  OR destination_id = (SELECT public.current_user_candidate_id()));
DROP POLICY IF EXISTS staff_data_gate ON public.inv_issuances;
CREATE POLICY staff_data_gate ON public.inv_issuances AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (SELECT public.current_user_is_backoffice()) OR source_id = (SELECT public.current_user_candidate_id())
  OR destination_id = (SELECT public.current_user_candidate_id()));
DROP POLICY IF EXISTS staff_data_gate ON public.inv_transfer_lines;
CREATE POLICY staff_data_gate ON public.inv_transfer_lines AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (SELECT public.current_user_is_backoffice()) OR EXISTS (SELECT 1 FROM public.inv_transfers t WHERE t.id = transfer_id));
DROP POLICY IF EXISTS staff_data_gate ON public.inv_issuance_lines;
CREATE POLICY staff_data_gate ON public.inv_issuance_lines AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (SELECT public.current_user_is_backoffice()) OR EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.id = issuance_id));

-- 4. State-wise distribution: a field officer has no home site, so stock sent to him from HQ had no branch and was
--    missing from the page. His branch is his home site's, else the branch most of his sites belong to.
--    Only warehouse shipments count as "sent to branch" (a return from an officer is not a shipment).
CREATE OR REPLACE FUNCTION public.inv_officer_branch(_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(
    (SELECT u.branch_id FROM public.candidates p JOIN public.units u ON u.id = p.unit_id WHERE p.id = _id),
    (SELECT s.branch_id FROM public.field_officer_scope s WHERE s.candidate_id = _id AND s.branch_id IS NOT NULL
      GROUP BY s.branch_id ORDER BY bool_or(s.is_primary) DESC NULLS LAST, count(*) DESC, s.branch_id LIMIT 1),
    (SELECT b FROM public.candidate_branch_ids(_id) b ORDER BY b LIMIT 1));
$function$;
REVOKE ALL ON FUNCTION public.inv_officer_branch(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.inv_distribution(_p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET client_min_messages TO 'warning'
AS $function$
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
   WHERE x.source_type = 'warehouse' AND x.destination_type = 'branch' AND x.status <> 'cancelled'
     AND (f IS NULL OR x.transfer_date >= f) AND (t IS NULL OR x.transfer_date <= t);

  -- 2. Branch/warehouse → field officer (transfers or hand-overs)
  INSERT INTO _d_mv
  SELECT 'fo', x.transfer_number, x.transfer_date, x.status,
         CASE WHEN x.source_type = 'branch' THEN x.source_id ELSE public.inv_officer_branch(x.destination_id) END,
         x.destination_id, NULL, trim(it.name || ' ' || coalesce(nullif(l.size_value, ''), '')), l.dispatched_qty, coalesce(l.received_qty, 0),
         l.dispatched_qty * coalesce(it.standard_issue_price, 0), l.dispatched_qty * coalesce(c.standard_cost, 0)
    FROM public.inv_transfers x JOIN public.inv_transfer_lines l ON l.transfer_id = x.id
    JOIN public.inv_items it ON it.id = l.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = l.item_id
   WHERE x.source_type IN ('warehouse', 'branch') AND x.destination_type = 'field_officer' AND x.status <> 'cancelled'
     AND (f IS NULL OR x.transfer_date >= f) AND (t IS NULL OR x.transfer_date <= t);
  INSERT INTO _d_mv
  SELECT 'fo', i.issuance_number, coalesce(i.issuance_date, i.created_at::date), i.status,
         CASE WHEN i.source_type = 'branch' THEN i.source_id ELSE public.inv_officer_branch(i.destination_id) END,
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
                  CASE WHEN i.source_type = 'field_officer' THEN public.inv_officer_branch(i.source_id) END,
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
END $function$;
