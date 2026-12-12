-- "My pending" on every dashboard: one list of everything that waits on the signed-in person.
--
-- my_pending_items() unions, for the caller only:
--   approval         approvals / rehires where the caller is the current step's approver
--                    (pending_overview() rows with mine_to_act — workflow_step_matches decides)
--   interview        interviews the caller must confirm or give feedback on (same source)
--   document_review  documents/details to verify (pending_overview → document_review_items(),
--                    gated by current_user_can_review_documents = employees::document_review)
--   document         the caller's own documents/details still to send, and ones HR rejected
--                    (my_document_followup() + latest receipt/detail state)
--   task             tasks not yet acknowledged, overdue, due in 24 h; finished tasks the caller must review
--   sales            CRM alerts sent to the caller not acknowledged; own follow-ups due today
--                    (current_user_can_crm(), owner_id = caller — same rule as MySalesCard)
--   transport        vehicle claims to review / pay back (same gate as transport_review_expenses:
--                    admin or vehicles::expense_manager edit; never the caller's own claim)
--   handover         uniform hand-overs waiting for the caller's code (same rows as inv_my_uniform)
--   notification     unread notifications of the last 14 days, one row per type; `ref` carries the
--                    type so the page filters them by module access exactly like NotificationBell
--   presence/travel  optional extensions: my_open_presence_checks() and my_travel_claims_to_review()
--                    are counted only when they exist (to_regprocedure), so this migration does not
--                    depend on them. Either may return SETOF anything, a jsonb array or an integer.
--
-- Read-only: nothing here writes, notifies or changes access. Severity: high = overdue / rejected /
-- not answered / waiting over 3 days, normal = to do, low = informational.
BEGIN;

CREATE OR REPLACE FUNCTION public.my_pending_optional_count(_fn text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE p regprocedure := to_regprocedure('public.' || _fn || '()'); rt text; rs boolean; n integer := 0;
BEGIN
  IF p IS NULL THEN RETURN 0; END IF;
  SELECT format_type(prorettype, NULL), proretset INTO rt, rs FROM pg_proc WHERE oid = p;
  BEGIN
    IF rs THEN
      EXECUTE format('SELECT count(*)::int FROM %s', p::text) INTO n;
    ELSIF rt = 'jsonb' THEN
      EXECUTE format('SELECT CASE jsonb_typeof(x) WHEN ''array'' THEN jsonb_array_length(x) ELSE 0 END FROM %s x', p::text) INTO n;
    ELSIF rt IN ('integer', 'bigint', 'smallint', 'numeric') THEN
      EXECUTE format('SELECT coalesce(%s::int, 0)', p::text) INTO n;
    END IF;
  EXCEPTION WHEN others THEN n := 0;  -- an extension must never break the dashboard
  END;
  RETURN coalesce(n, 0);
END $$;
REVOKE ALL ON FUNCTION public.my_pending_optional_count(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_pending_items()
RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamptz,
              since timestamptz, link text, severity text, ref text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  me uuid := public.current_user_candidate_id();
  uid uuid := auth.uid();
  day_end timestamptz := ((now() AT TIME ZONE 'Asia/Kolkata')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  admin_ boolean := public.is_admin_user();
  n integer; fn text; docs jsonb; missing_keys text[]; rejected_keys text[]; doc_due date;
BEGIN
  IF uid IS NULL OR NOT (public.is_current_employee_active() OR admin_) THEN RETURN; END IF;

  -- 1 ── approvals / rehires / interviews / document reviews that wait on me (Workflow Manager decides)
  RETURN QUERY
  SELECT CASE p.kind WHEN 'documents' THEN 'document_review' WHEN 'rehire' THEN 'approval' ELSE p.kind END,
    p.kind || ':' || p.id::text,
    p.title,
    concat_ws(' · ', p.workflow, p.step),
    CASE WHEN p.kind = 'documents' THEN greatest(1, coalesce(nullif(regexp_replace(p.title, '\D.*$', ''), '')::int, 1)) ELSE 1 END,
    NULL::timestamptz,
    p.since,
    p.link,
    CASE WHEN p.since < now() - interval '3 days' OR (p.kind = 'interview' AND p.step IN ('Feedback due', 'Declined — reassign'))
         THEN 'high' ELSE 'normal' END,
    NULL::text
  FROM public.pending_overview() p
  WHERE p.mine_to_act;

  -- 2 ── my own documents: still to send, and the ones HR sent back
  IF me IS NOT NULL AND to_regprocedure('public.my_document_followup()') IS NOT NULL THEN
    BEGIN
      docs := public.my_document_followup();
    EXCEPTION WHEN others THEN docs := '[]'::jsonb;
    END;
    SELECT coalesce(array_agg(DISTINCT k), '{}') INTO missing_keys FROM (
      SELECT jsonb_array_elements_text(coalesce(e->'missing', '[]'::jsonb)) k FROM jsonb_array_elements(coalesce(docs, '[]'::jsonb)) e
      UNION ALL
      SELECT jsonb_array_elements_text(coalesce(e->'missing_details', '[]'::jsonb)) FROM jsonb_array_elements(coalesce(docs, '[]'::jsonb)) e) x;
    SELECT min(nullif(e->>'due', '')::date) INTO doc_due FROM jsonb_array_elements(coalesce(docs, '[]'::jsonb)) e
     WHERE jsonb_array_length(coalesce(e->'missing', '[]'::jsonb)) + jsonb_array_length(coalesce(e->'missing_details', '[]'::jsonb)) > 0;
    SELECT coalesce(array_agg(key), '{}') INTO rejected_keys FROM (
      SELECT DISTINCT ON (r.document_key) r.document_key key, r.review_status st
        FROM public.employee_document_receipts r WHERE r.candidate_id = me ORDER BY r.document_key, r.created_at DESC) f
     WHERE f.st = 'rejected';
    SELECT rejected_keys || coalesce(array_agg(key), '{}') INTO rejected_keys FROM (
      SELECT DISTINCT ON (s.field_key) s.field_key key, s.status st
        FROM public.employee_detail_submissions s WHERE s.candidate_id = me AND s.status <> 'replaced'
       ORDER BY s.field_key, s.created_at DESC) d
     WHERE d.st = 'rejected';
    IF cardinality(rejected_keys) > 0 THEN
      RETURN QUERY SELECT 'document'::text, 'document:rejected',
        CASE WHEN cardinality(rejected_keys) = 1 THEN '1 document to send again' ELSE cardinality(rejected_keys) || ' documents to send again' END,
        'HR could not accept: ' || array_to_string(ARRAY(SELECT initcap(replace(k, '_', ' ')) FROM unnest(rejected_keys) k LIMIT 4), ', '),
        cardinality(rejected_keys), NULL::timestamptz, NULL::timestamptz, '/admin/profile'::text, 'high'::text, NULL::text;
    END IF;
    missing_keys := ARRAY(SELECT k FROM unnest(missing_keys) k WHERE NOT k = ANY (rejected_keys));
    IF cardinality(missing_keys) > 0 THEN
      RETURN QUERY SELECT 'document'::text, 'document:missing',
        CASE WHEN cardinality(missing_keys) = 1 THEN '1 document or detail to send' ELSE cardinality(missing_keys) || ' documents or details to send' END,
        array_to_string(ARRAY(SELECT initcap(replace(k, '_', ' ')) FROM unnest(missing_keys) k LIMIT 4), ', ')
          || CASE WHEN cardinality(missing_keys) > 4 THEN ' +' || (cardinality(missing_keys) - 4) ELSE '' END,
        cardinality(missing_keys), doc_due::timestamptz, NULL::timestamptz, '/admin/profile'::text,
        CASE WHEN doc_due IS NOT NULL AND doc_due < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'high' ELSE 'normal' END, NULL::text;
    END IF;
  END IF;

  -- 3 ── tasks (assigned to me / created by me and finished, waiting for my review)
  IF me IS NOT NULL THEN
    RETURN QUERY
    SELECT 'task'::text, 'task:' || g.k, g.t, g.d, g.n, g.due, g.since, '/admin/tasks'::text, g.sev, NULL::text
    FROM (
      SELECT 'no_reply' k, count(*)::int n,
        CASE WHEN count(*) = 1 THEN '1 task not answered' ELSE count(*) || ' tasks not answered' END t,
        'Acknowledge or start: ' || string_agg(x.title, ', ' ORDER BY x.created_at) FILTER (WHERE x.rn <= 3) d,
        min(x.due_at) due, min(x.created_at) since, 'high' sev
      FROM (SELECT t.*, row_number() OVER (ORDER BY t.created_at) rn FROM public.tasks t
             WHERE t.assignee_id = me AND t.status = 'open' AND t.acknowledged_at IS NULL
               AND (t.due_at IS NULL OR t.due_at >= now())) x  -- overdue ones are listed as overdue
      UNION ALL
      SELECT 'overdue', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 task overdue' ELSE count(*) || ' tasks overdue' END,
        string_agg(x.title, ', ' ORDER BY x.due_at) FILTER (WHERE x.rn <= 3), min(x.due_at), min(x.due_at), 'high'
      FROM (SELECT t.*, row_number() OVER (ORDER BY t.due_at) rn FROM public.tasks t
             WHERE t.assignee_id = me AND t.status NOT IN ('completed', 'cancelled') AND t.due_at < now()) x
      UNION ALL
      SELECT 'due_soon', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 task due within a day' ELSE count(*) || ' tasks due within a day' END,
        string_agg(x.title, ', ' ORDER BY x.due_at) FILTER (WHERE x.rn <= 3), min(x.due_at), NULL::timestamptz, 'normal'
      FROM (SELECT t.*, row_number() OVER (ORDER BY t.due_at) rn FROM public.tasks t
             WHERE t.assignee_id = me AND t.status NOT IN ('completed', 'cancelled')
               AND t.due_at >= now() AND t.due_at < now() + interval '24 hours') x
      UNION ALL
      SELECT 'review', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 finished task to review' ELSE count(*) || ' finished tasks to review' END,
        string_agg(x.title, ', ' ORDER BY x.updated_at) FILTER (WHERE x.rn <= 3), NULL::timestamptz, min(x.updated_at), 'normal'
      FROM (SELECT t.id, t.title, coalesce(t.completed_at, t.created_at) updated_at,
                   row_number() OVER (ORDER BY coalesce(t.completed_at, t.created_at)) rn
              FROM public.tasks t
             WHERE t.created_by = me AND t.assignee_id <> me AND t.status = 'completed' AND t.review_status = 'pending') x
    ) g WHERE g.n > 0;
  END IF;

  -- 4 ── sales: leadership alerts not acknowledged, own follow-ups due today or late
  IF me IS NOT NULL AND public.current_user_can_crm() THEN
    RETURN QUERY
    SELECT 'sales'::text, 'sales:alerts',
      CASE WHEN count(*) = 1 THEN '1 sales alert to acknowledge' ELSE count(*) || ' sales alerts to acknowledge' END,
      string_agg(coalesce(l.company_name, 'Lead') || ' — ' || a.message, '; ' ORDER BY a.created_at) FILTER (WHERE a.rn <= 2),
      count(*)::int, NULL::timestamptz, min(a.created_at), '/admin/sales/dashboard'::text, 'high'::text, NULL::text
    FROM (SELECT x.*, row_number() OVER (ORDER BY x.created_at) rn FROM public.crm_alerts x
           WHERE x.sent_to = me AND x.acknowledged_at IS NULL) a
    LEFT JOIN public.crm_leads l ON l.id = a.lead_id
    HAVING count(*) > 0;
    RETURN QUERY
    SELECT 'sales'::text, 'sales:follow_ups',
      CASE WHEN count(*) = 1 THEN '1 follow-up due' ELSE count(*) || ' follow-ups due' END,
      string_agg(f.company_name, ', ' ORDER BY f.next_follow_up_at) FILTER (WHERE f.rn <= 3),
      count(*)::int, min(f.next_follow_up_at), NULL::timestamptz, '/admin/sales/dashboard'::text,
      CASE WHEN min(f.next_follow_up_at) < ((now() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
           THEN 'high' ELSE 'normal' END, NULL::text
    FROM (SELECT l.company_name, l.next_follow_up_at, row_number() OVER (ORDER BY l.next_follow_up_at) rn
            FROM public.crm_leads l JOIN public.crm_stages s ON s.key = l.stage_key
           WHERE l.owner_id = me AND NOT s.is_won AND NOT s.is_lost
             AND l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at < day_end) f
    HAVING count(*) > 0;
  END IF;

  -- 5 ── transport claims (same gate as transport_review_expenses; never my own claim)
  IF admin_ OR coalesce(public.current_user_has_permission('vehicles', 'expense_manager', 'edit'), false) THEN
    RETURN QUERY
    SELECT 'transport'::text, 'transport:' || g.k, g.t, g.d, g.n, NULL::timestamptz, g.since, g.link, g.sev, NULL::text
    FROM (
      SELECT 'review' k, count(*)::int n,
        CASE WHEN count(*) = 1 THEN '1 vehicle claim to review' ELSE count(*) || ' vehicle claims to review' END t,
        '₹' || to_char(sum(e.amount), 'FM99,99,99,990') || ' submitted by drivers' d, min(e.created_at) since,
        '/admin/vehicles/expense-manager?status=submitted' link,
        CASE WHEN min(e.created_at) < now() - interval '3 days' THEN 'high' ELSE 'normal' END sev
      FROM public.vehicle_fuel_entries e
      WHERE e.status = 'submitted' AND (e.submitted_by IS DISTINCT FROM me OR admin_)
      UNION ALL
      SELECT 'pay_back', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 approved claim to pay back' ELSE count(*) || ' approved claims to pay back' END,
        '₹' || to_char(sum(e.amount), 'FM99,99,99,990') || ' owed to drivers', min(coalesce(e.reviewed_at, e.created_at)),
        '/admin/vehicles/expense-manager?status=approved', 'normal'
      FROM public.vehicle_fuel_entries e
      WHERE e.status = 'approved' AND e.submitted_by IS NOT NULL AND public.vehicle_expense_reimbursable(e.payment_mode)
        AND (e.submitted_by IS DISTINCT FROM me OR admin_)
    ) g WHERE g.n > 0;
  END IF;

  -- 6 ── uniform hand-overs waiting for my code (same rows as inv_my_uniform 'pending')
  IF me IS NOT NULL THEN
    RETURN QUERY
    SELECT 'handover'::text, 'handover:code',
      CASE WHEN count(DISTINCT i.batch_id) = 1 THEN 'Uniform hand-over waiting for your code'
           ELSE count(DISTINCT i.batch_id) || ' uniform hand-overs waiting for your code' END,
      'Open My uniform and tap "Show my code" for the person handing it over'::text,
      count(DISTINCT i.batch_id)::int, NULL::timestamptz, min(i.created_at), '/admin/my-inventory'::text, 'high'::text, NULL::text
    FROM public.inv_issuances i
    WHERE i.status = 'issued' AND i.batch_id IS NOT NULL
      AND ((i.kind = 'issue' AND i.destination_id = me) OR (i.kind = 'return' AND i.source_id = me))
    HAVING count(*) > 0;
  END IF;

  -- 7 ── optional extensions (present only once their own migrations are applied)
  FOREACH fn IN ARRAY ARRAY['my_open_presence_checks', 'my_travel_claims_to_review'] LOOP
    n := public.my_pending_optional_count(fn);
    IF n > 0 THEN
      RETURN QUERY SELECT
        CASE fn WHEN 'my_open_presence_checks' THEN 'presence' ELSE 'travel' END,
        fn,
        CASE fn WHEN 'my_open_presence_checks'
          THEN CASE WHEN n = 1 THEN '1 presence check to answer' ELSE n || ' presence checks to answer' END
          ELSE CASE WHEN n = 1 THEN '1 travel claim to review' ELSE n || ' travel claims to review' END END,
        NULL::text, n, NULL::timestamptz, NULL::timestamptz,
        CASE fn WHEN 'my_open_presence_checks' THEN '/admin/dashboard' ELSE '/admin/field-sense/expenses' END,
        CASE fn WHEN 'my_open_presence_checks' THEN 'high' ELSE 'normal' END, NULL::text;
    END IF;
  END LOOP;

  -- 8 ── unread notifications (last 14 days), one row per type; the page drops types the
  --      person's Access Control hides, exactly like the bell (notification-access.ts).
  RETURN QUERY
  SELECT 'notification'::text, 'notification:' || g.type, g.title, g.message, g.n, NULL::timestamptz, g.since,
    '/admin/notifications'::text, 'low'::text, g.type
  FROM (
    SELECT nt.type, count(*)::int n, min(nt.created_at) since,
      (array_agg(nt.title ORDER BY nt.created_at DESC))[1] title,
      left((array_agg(nt.message ORDER BY nt.created_at DESC))[1], 160) message
    FROM public.notifications nt
    WHERE nt.user_id = uid AND nt.read_at IS NULL AND nt.created_at > now() - interval '14 days'
    GROUP BY nt.type
  ) g;
END $$;
REVOKE ALL ON FUNCTION public.my_pending_items() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_pending_items() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
