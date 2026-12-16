
-- Duty assignments (owner 16-Dec): a field officer sends an employee to a client site for one duty
-- (date, shift, start time, duty hours from the site's contract). The employee accepts or declines
-- (reason); a decline goes back to the officer, who can call and reassign. Accepting posts the person
-- on that site (reliever, non-primary — same as the attendance auto-posting) so they can log in there.
CREATE TABLE IF NOT EXISTS public.duty_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  duty_date date NOT NULL,
  shift text NOT NULL CHECK (shift IN ('morning','general','evening','night')),
  start_time time NOT NULL,
  duty_hours integer NOT NULL CHECK (duty_hours BETWEEN 1 AND 24),
  designation_id uuid REFERENCES public.designations(id),
  note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
  decline_reason text,
  decline_note text,
  assigned_by uuid REFERENCES public.candidates(id),
  replaces_id uuid REFERENCES public.duty_assignments(id),
  responded_at timestamptz,
  followed_up_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS duty_assignments_cand_idx ON public.duty_assignments (candidate_id, status, duty_date);
CREATE INDEX IF NOT EXISTS duty_assignments_by_idx ON public.duty_assignments (assigned_by, status, created_at DESC);
ALTER TABLE public.duty_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.duty_assignments FROM anon, authenticated;
GRANT SELECT ON public.duty_assignments TO authenticated;
DROP POLICY IF EXISTS duty_assignments_read ON public.duty_assignments;
CREATE POLICY duty_assignments_read ON public.duty_assignments FOR SELECT TO authenticated
  USING (candidate_id = public.current_user_candidate_id() OR assigned_by = public.current_user_candidate_id() OR public.is_admin_user());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'audit_row_change') THEN
    DROP TRIGGER IF EXISTS zz_audit ON public.duty_assignments;
    CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.duty_assignments
      FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('attendance');
  END IF;
END $$;

-- Who may send duties to a site: admins and people with attendance::all_units anywhere; everyone else
-- (field officers) only to the sites they cover.
CREATE OR REPLACE FUNCTION public.duty_can_assign_unit(_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.current_user_is_backoffice() AND (
    public.is_admin_user()
    OR coalesce(public.current_user_explicit_permission('attendance','all_units','view'), false)
    OR _unit = ANY (coalesce(public.current_user_unit_ids(), '{}'::uuid[])));
$$;

CREATE OR REPLACE FUNCTION public.duty_assign_sites(_q text DEFAULT '')
RETURNS TABLE(unit_id uuid, code text, name text, org text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT u.id, u.code, u.name, cu.name
    FROM public.units u LEFT JOIN public.customers cu ON cu.id = u.customer_id
   WHERE public.current_user_is_backoffice() AND coalesce(u.is_billable, true) AND coalesce(u.status, 'active') = 'active'
     AND (public.is_admin_user() OR coalesce(public.current_user_explicit_permission('attendance','all_units','view'), false)
          OR u.id = ANY (coalesce(public.current_user_unit_ids(), '{}'::uuid[])))
     AND (coalesce(_q,'') = '' OR (u.code || ' ' || u.name || ' ' || coalesce(cu.name,'')) ILIKE ALL (
            SELECT '%' || w || '%' FROM regexp_split_to_table(trim(_q), '\s+') w))
   ORDER BY u.name
   LIMIT 30;
$$;

-- Roles the site's current contract prices, with their duty length (hours) — no money.
CREATE OR REPLACE FUNCTION public.duty_assign_site_roles(_unit uuid)
RETURNS TABLE(designation_id uuid, designation text, shift_hours integer, people integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH c AS (
    SELECT cc.id FROM public.client_contracts cc
     WHERE cc.unit_id = _unit AND coalesce(cc.record_type,'client') = 'client'
       AND cc.status = 'active'
       AND (cc.start_date IS NULL OR cc.start_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date + 60)
     ORDER BY cc.start_date DESC NULLS LAST LIMIT 1)
  SELECT r.designation_id, d.name, coalesce(r.shift_hours, 8), coalesce(r.quantity, 0)
    FROM c JOIN public.contract_resources r ON r.contract_id = c.id
    LEFT JOIN public.designations d ON d.id = r.designation_id
   WHERE public.duty_can_assign_unit(_unit)
   ORDER BY r.sort_order NULLS LAST, d.name;
$$;

CREATE OR REPLACE FUNCTION public.duty_assign_people(_q text)
RETURNS TABLE(candidate_id uuid, code text, name text, designation text, home text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.id, c.employee_code, c.full_name, d.name, u.name
    FROM public.candidates c
    LEFT JOIN public.designations d ON d.id = c.designation_id
    LEFT JOIN public.units u ON u.id = c.unit_id
   WHERE public.current_user_is_backoffice() AND length(trim(coalesce(_q,''))) >= 2
     AND c.status = 'active' AND coalesce(c.is_enabled, true)
     AND (c.employee_code ILIKE trim(_q) || '%' OR c.full_name ILIKE ALL (
            SELECT '%' || w || '%' FROM regexp_split_to_table(trim(_q), '\s+') w)
          OR (length(regexp_replace(_q,'\D','','g')) >= 6 AND c.mobile LIKE '%' || regexp_replace(_q,'\D','','g') || '%'))
   ORDER BY (c.employee_code = trim(_q)) DESC, c.full_name
   LIMIT 20;
$$;

CREATE OR REPLACE FUNCTION public._duty_text(d public.duty_assignments) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT concat_ws(' · ',
    to_char(d.duty_date, 'Dy DD Mon'),
    initcap(d.shift) || ' shift from ' || to_char(d.start_time, 'HH12:MI AM'),
    d.duty_hours || '-hour duty',
    (SELECT u.code || ' ' || u.name FROM public.units u WHERE u.id = d.unit_id));
$$;

CREATE OR REPLACE FUNCTION public.duty_assign(
  _candidate uuid, _unit uuid, _date date, _shift text, _start time, _designation uuid,
  _note text DEFAULT NULL, _replaces uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); _hours int; _id uuid; _row public.duty_assignments; _by text;
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RAISE EXCEPTION 'You can send duties only to your own sites'; END IF;
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Pick today or a later date'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.status = 'active' AND coalesce(c.is_enabled, true)) THEN
    RAISE EXCEPTION 'This employee is not active';
  END IF;
  SELECT r.shift_hours INTO _hours FROM public.duty_assign_site_roles(_unit) r
   WHERE r.designation_id IS NOT DISTINCT FROM _designation LIMIT 1;
  IF _hours IS NULL THEN RAISE EXCEPTION 'This role is not on the site''s contract'; END IF;
  IF EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = _candidate AND d.duty_date = _date
              AND d.status IN ('pending','accepted') AND d.id IS DISTINCT FROM _replaces) THEN
    RAISE EXCEPTION 'This employee already has a duty on that date';
  END IF;
  IF _replaces IS NOT NULL THEN
    UPDATE public.duty_assignments SET followed_up_at = now(),
      status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
     WHERE id = _replaces AND (assigned_by = me OR public.is_admin_user());
  END IF;
  INSERT INTO public.duty_assignments (candidate_id, unit_id, duty_date, shift, start_time, duty_hours, designation_id, note, assigned_by, replaces_id)
  VALUES (_candidate, _unit, _date, _shift, _start, _hours, _designation, nullif(trim(_note),''), me, _replaces)
  RETURNING * INTO _row;
  SELECT full_name INTO _by FROM public.candidates WHERE id = me;
  PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_candidate), 'duty_assigned',
    'New duty from ' || coalesce(_by, 'your field officer'), public._duty_text(_row),
    '/admin/dashboard', 'duty_assignment', _row.id::text);
  RETURN _row.id;
END $$;

CREATE OR REPLACE FUNCTION public.duty_assignment_respond(_id uuid, _accept boolean, _reason text DEFAULT NULL, _note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); _row public.duty_assignments; _name text;
BEGIN
  SELECT * INTO _row FROM public.duty_assignments WHERE id = _id FOR UPDATE;
  IF _row.id IS NULL OR _row.candidate_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'This duty is not yours'; END IF;
  IF _row.status <> 'pending' THEN RAISE EXCEPTION 'This duty was already answered or cancelled'; END IF;
  IF NOT _accept AND coalesce(trim(_reason),'') = '' THEN RAISE EXCEPTION 'Pick a reason'; END IF;
  UPDATE public.duty_assignments SET status = CASE WHEN _accept THEN 'accepted' ELSE 'declined' END,
    decline_reason = CASE WHEN _accept THEN NULL ELSE trim(_reason) END,
    decline_note = CASE WHEN _accept THEN NULL ELSE nullif(trim(_note),'') END,
    responded_at = now()
   WHERE id = _id RETURNING * INTO _row;
  IF _accept AND NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = me AND c.unit_id = _row.unit_id)
     AND NOT EXISTS (SELECT 1 FROM public.candidate_units cu WHERE cu.candidate_id = me AND cu.unit_id = _row.unit_id) THEN
    INSERT INTO public.candidate_units (candidate_id, unit_id, designation_id, is_reliever, is_primary)
    VALUES (me, _row.unit_id, coalesce(_row.designation_id, (SELECT designation_id FROM public.candidates WHERE id = me)), true, false)
    ON CONFLICT ON CONSTRAINT candidate_units_line_key DO NOTHING;
  END IF;
  SELECT full_name INTO _name FROM public.candidates WHERE id = me;
  PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_row.assigned_by),
    CASE WHEN _accept THEN 'duty_accepted' ELSE 'duty_declined' END,
    coalesce(_name,'Employee') || CASE WHEN _accept THEN ' accepted the duty' ELSE ' declined the duty — ' || _row.decline_reason END,
    public._duty_text(_row) || coalesce(' · "' || _row.decline_note || '"', ''),
    '/admin/dashboard?duties=1', 'duty_assignment', _row.id::text);
END $$;

CREATE OR REPLACE FUNCTION public.duty_assignment_cancel(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); _row public.duty_assignments;
BEGIN
  UPDATE public.duty_assignments SET status = CASE WHEN status IN ('pending','accepted') THEN 'cancelled' ELSE status END,
         followed_up_at = coalesce(followed_up_at, now())
   WHERE id = _id AND (assigned_by = me OR public.is_admin_user()) RETURNING * INTO _row;
  IF _row.id IS NULL THEN RAISE EXCEPTION 'Not your duty'; END IF;
  IF _row.status = 'cancelled' THEN
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_row.candidate_id), 'duty_cancelled',
      'Duty cancelled', public._duty_text(_row), '/admin/dashboard', 'duty_assignment', _row.id::text);
  END IF;
END $$;

-- My duties (employee) and the duties I sent (officer), with names — reads only own rows.
CREATE OR REPLACE FUNCTION public.duty_assignments_list(_mode text)
RETURNS TABLE(id uuid, status text, duty_date date, shift text, start_time time, duty_hours int, role text,
  unit_code text, unit_name text, address text, person text, person_code text, assigned_by_name text,
  decline_reason text, decline_note text, created_at timestamptz, responded_at timestamptz, followed_up boolean,
  candidate_id uuid, unit_id uuid, designation_id uuid, note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT d.id, d.status, d.duty_date, d.shift, d.start_time, d.duty_hours, g.name,
         u.code, u.name, concat_ws(', ', nullif(u.client_address,''), nullif(u.client_city,'')),
         p.full_name, p.employee_code, b.full_name, d.decline_reason, d.decline_note, d.created_at, d.responded_at,
         d.followed_up_at IS NOT NULL, d.candidate_id, d.unit_id, d.designation_id, d.note
    FROM public.duty_assignments d
    JOIN public.units u ON u.id = d.unit_id
    JOIN public.candidates p ON p.id = d.candidate_id
    LEFT JOIN public.candidates b ON b.id = d.assigned_by
    LEFT JOIN public.designations g ON g.id = d.designation_id
   WHERE CASE WHEN _mode = 'sent' THEN d.assigned_by = public.current_user_candidate_id() AND d.created_at > now() - interval '45 days'
              ELSE d.candidate_id = public.current_user_candidate_id()
                   AND d.duty_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 AND d.status IN ('pending','accepted') END
   ORDER BY CASE WHEN _mode = 'sent' THEN (d.status = 'declined' AND d.followed_up_at IS NULL)::int ELSE (d.status = 'pending')::int END DESC,
            CASE WHEN _mode = 'sent' THEN d.created_at END DESC, d.duty_date, d.start_time
   LIMIT 100;
$$;

CREATE OR REPLACE FUNCTION public.duty_assignment_mark_followed(_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.duty_assignments SET followed_up_at = now()
   WHERE id = _id AND assigned_by = public.current_user_candidate_id() AND followed_up_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.duty_can_assign_unit(uuid), public._duty_text(public.duty_assignments) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.duty_assign_sites(text), public.duty_assign_site_roles(uuid), public.duty_assign_people(text),
  public.duty_assign(uuid,uuid,date,text,time,uuid,text,uuid), public.duty_assignment_respond(uuid,boolean,text,text),
  public.duty_assignment_cancel(uuid), public.duty_assignments_list(text), public.duty_assignment_mark_followed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duty_assign_sites(text), public.duty_assign_site_roles(uuid), public.duty_assign_people(text),
  public.duty_assign(uuid,uuid,date,text,time,uuid,text,uuid), public.duty_assignment_respond(uuid,boolean,text,text),
  public.duty_assignment_cancel(uuid), public.duty_assignments_list(text), public.duty_assignment_mark_followed(uuid) TO authenticated;

-- My pending: new duties to answer / declined duties to follow up
CREATE OR REPLACE FUNCTION public.my_pending_items()
 RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamp with time zone, since timestamp with time zone, link text, severity text, ref text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      UNION ALL
      SELECT 'time_request', count(*)::int,
        CASE WHEN count(*) = 1 THEN '1 request for more time' ELSE count(*) || ' requests for more time' END,
        string_agg(x.title, ', ' ORDER BY x.updated_at) FILTER (WHERE x.rn <= 3), min(x.extension_until), min(x.updated_at), 'high'
      FROM (SELECT t.id, t.title, t.extension_until, t.updated_at, row_number() OVER (ORDER BY t.updated_at) rn
              FROM public.tasks t
             WHERE t.created_by = me AND t.assignee_id <> me AND t.status = 'extension_requested') x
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
      WHERE e.status = 'submitted' AND e.expense_type IS DISTINCT FROM 'field_travel' AND (e.submitted_by IS DISTINCT FROM me OR admin_)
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

  -- 6b ── duty assignments: new duties for me to accept, and duties I sent that were declined
  IF me IS NOT NULL THEN
    RETURN QUERY
    SELECT 'duty'::text, 'duty:new',
      CASE WHEN count(*) = 1 THEN 'New duty — please accept or decline' ELSE count(*) || ' new duties — please accept or decline' END,
      'Sent by your field officer'::text, count(*)::int, NULL::timestamptz, min(d.created_at), '/admin/dashboard'::text, 'high'::text, NULL::text
    FROM public.duty_assignments d
    WHERE d.candidate_id = me AND d.status = 'pending' AND d.duty_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date
    HAVING count(*) > 0;
    RETURN QUERY
    SELECT 'duty'::text, 'duty:declined',
      CASE WHEN count(*) = 1 THEN '1 duty declined — reassign' ELSE count(*) || ' duties declined — reassign' END,
      'Call the person or send the duty to someone else'::text, count(*)::int, NULL::timestamptz, min(d.responded_at), '/admin/dashboard?duties=1'::text, 'high'::text, NULL::text
    FROM public.duty_assignments d
    WHERE d.assigned_by = me AND d.status = 'declined' AND d.followed_up_at IS NULL
    HAVING count(*) > 0;
  END IF;

  -- 7 ── optional extensions (present only once their own migrations are applied)
  FOREACH fn IN ARRAY ARRAY['my_open_presence_checks','rec_hire_requests_to_review'] LOOP
    n := public.my_pending_optional_count(fn);
    IF n > 0 THEN
      RETURN QUERY SELECT
        CASE fn WHEN 'my_open_presence_checks' THEN 'presence' WHEN 'rec_hire_requests_to_review' THEN 'hire_request' ELSE 'travel' END,
        fn,
        CASE fn WHEN 'my_open_presence_checks'
          THEN CASE WHEN n = 1 THEN '1 presence check to answer' ELSE n || ' presence checks to answer' END
          WHEN 'rec_hire_requests_to_review'
          THEN CASE WHEN n = 1 THEN '1 hiring request from a manager' ELSE n || ' hiring requests from managers' END
          ELSE CASE WHEN n = 1 THEN '1 travel claim to review' ELSE n || ' travel claims to review' END END,
        NULL::text, n, NULL::timestamptz, NULL::timestamptz,
        CASE fn WHEN 'my_open_presence_checks' THEN '/admin/dashboard' WHEN 'rec_hire_requests_to_review' THEN '/admin/hr/recruitment/openings?requests=1' ELSE '/admin/field-sense/expenses' END,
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
END $function$;
