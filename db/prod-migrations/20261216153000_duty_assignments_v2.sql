-- Duty assignments v2 (owner 16-Dec): several days (from → to), self-assign (auto-accepted), home site in
-- the people search (default "back to normal" site), reach computed once per call (fast), daily job:
-- last day → officer reminded to reassign; after the last day → employee told to go back to their own site.
ALTER TABLE public.duty_assignments ADD COLUMN IF NOT EXISTS end_date date;
UPDATE public.duty_assignments SET end_date = duty_date WHERE end_date IS NULL;
ALTER TABLE public.duty_assignments ALTER COLUMN end_date SET NOT NULL;
ALTER TABLE public.duty_assignments ADD COLUMN IF NOT EXISTS last_day_notified_at timestamptz;
ALTER TABLE public.duty_assignments ADD COLUMN IF NOT EXISTS ended_notified_at timestamptz;
ALTER TABLE public.duty_assignments DROP CONSTRAINT IF EXISTS duty_assignments_dates_chk;
ALTER TABLE public.duty_assignments ADD CONSTRAINT duty_assignments_dates_chk CHECK (end_date >= duty_date AND end_date <= duty_date + 62);
ALTER TABLE public.duty_assignments DROP CONSTRAINT IF EXISTS duty_assignments_status_check;
ALTER TABLE public.duty_assignments ADD CONSTRAINT duty_assignments_status_check CHECK (status IN ('pending','accepted','declined','cancelled','completed'));

-- Units the caller may send duties to; NULL = every site (admin / attendance::all_units).
CREATE OR REPLACE FUNCTION public._duty_reach() RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.current_user_is_backoffice() THEN RETURN '{}'::uuid[]; END IF;
  IF public.is_admin_user() OR coalesce(public.current_user_explicit_permission('attendance','all_units','view'), false) THEN RETURN NULL; END IF;
  RETURN coalesce(public.current_user_unit_ids(), '{}'::uuid[]);
END $$;

CREATE OR REPLACE FUNCTION public.duty_can_assign_unit(_unit uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r uuid[] := public._duty_reach();
BEGIN RETURN public.current_user_is_backoffice() AND (r IS NULL OR _unit = ANY (r)); END $$;

DROP FUNCTION IF EXISTS public.duty_assign_sites(text);
CREATE FUNCTION public.duty_assign_sites(_q text DEFAULT '')
RETURNS TABLE(unit_id uuid, code text, name text, org text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r uuid[] := public._duty_reach(); words text[] := regexp_split_to_array(trim(coalesce(_q,'')), '\s+');
BEGIN
  IF NOT public.current_user_is_backoffice() THEN RETURN; END IF;
  RETURN QUERY
  SELECT u.id, u.code, u.name, cu.name
    FROM public.units u LEFT JOIN public.customers cu ON cu.id = u.customer_id
   WHERE coalesce(u.is_billable, true) AND coalesce(u.status, 'active') = 'active'
     AND (r IS NULL OR u.id = ANY (r))
     AND (trim(coalesce(_q,'')) = '' OR (coalesce(u.code,'') || ' ' || coalesce(u.name,'') || ' ' || coalesce(cu.name,''))
          ILIKE ALL (SELECT '%' || w || '%' FROM unnest(words) w))
   ORDER BY (u.code ILIKE trim(coalesce(_q,''))) DESC, u.name
   LIMIT 30;
END $$;

DROP FUNCTION IF EXISTS public.duty_assign_site_roles(uuid);
CREATE FUNCTION public.duty_assign_site_roles(_unit uuid)
RETURNS TABLE(designation_id uuid, designation text, shift_hours integer, people integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RETURN; END IF;
  RETURN QUERY
  WITH c AS (
    SELECT cc.id FROM public.client_contracts cc
     WHERE cc.unit_id = _unit AND coalesce(cc.record_type,'client') = 'client' AND cc.status = 'active'
     ORDER BY cc.start_date DESC NULLS LAST LIMIT 1),
  r AS (
    SELECT DISTINCT ON (res.designation_id, coalesce(res.shift_hours, 8)) res.designation_id, d.name::text AS dn,
           coalesce(res.shift_hours, 8)::int AS h, coalesce(res.quantity, 0)::int AS q, res.sort_order
      FROM c JOIN public.contract_resources res ON res.contract_id = c.id
      LEFT JOIN public.designations d ON d.id = res.designation_id
     WHERE res.designation_id IS NOT NULL
     ORDER BY res.designation_id, coalesce(res.shift_hours, 8), res.sort_order NULLS LAST)
  SELECT r.designation_id, r.dn, r.h, r.q FROM r ORDER BY r.sort_order NULLS LAST, r.dn;
END $$;

DROP FUNCTION IF EXISTS public.duty_assign_people(text);
CREATE FUNCTION public.duty_assign_people(_q text)
RETURNS TABLE(candidate_id uuid, code text, name text, designation text, home_unit_id uuid, home_code text, home text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE q text := trim(coalesce(_q,'')); digits text := regexp_replace(coalesce(_q,''), '\D', '', 'g');
BEGIN
  IF NOT public.current_user_is_backoffice() OR length(q) < 2 THEN RETURN; END IF;
  RETURN QUERY
  SELECT c.id, c.employee_code, c.full_name, d.name::text, c.unit_id, u.code, u.name
    FROM public.candidates c
    LEFT JOIN public.designations d ON d.id = c.designation_id
    LEFT JOIN public.units u ON u.id = c.unit_id
   WHERE c.status = 'active' AND coalesce(c.is_enabled, true)
     AND (c.employee_code ILIKE q || '%'
          OR c.full_name ILIKE ALL (SELECT '%' || w || '%' FROM regexp_split_to_table(q, '\s+') w)
          OR (length(digits) >= 6 AND c.mobile LIKE '%' || digits || '%'))
   ORDER BY (c.employee_code = q) DESC, c.full_name
   LIMIT 20;
END $$;

CREATE OR REPLACE FUNCTION public._duty_text(d public.duty_assignments) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT concat_ws(' · ',
    CASE WHEN d.end_date > d.duty_date THEN to_char(d.duty_date, 'DD Mon') || ' – ' || to_char(d.end_date, 'DD Mon')
                                             || ' (' || (d.end_date - d.duty_date + 1) || ' days)'
         ELSE to_char(d.duty_date, 'Dy DD Mon') END,
    initcap(d.shift) || ' shift from ' || to_char(d.start_time, 'HH12:MI AM'),
    d.duty_hours || '-hour duty',
    (SELECT g.name FROM public.designations g WHERE g.id = d.designation_id),
    (SELECT u.code || ' ' || u.name FROM public.units u WHERE u.id = d.unit_id));
$$;

DROP FUNCTION IF EXISTS public.duty_assign(uuid,uuid,date,text,time,uuid,text,uuid);
CREATE FUNCTION public.duty_assign(
  _candidate uuid, _unit uuid, _date date, _shift text, _start time, _designation uuid,
  _note text DEFAULT NULL, _replaces uuid DEFAULT NULL, _end date DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); _hours int; _row public.duty_assignments; _by text;
        _to date := coalesce(_end, _date); _self boolean := (_candidate = me);
BEGIN
  IF NOT public.duty_can_assign_unit(_unit) THEN RAISE EXCEPTION 'You can send duties only to your own sites'; END IF;
  IF _date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Pick today or a later date'; END IF;
  IF _to < _date THEN RAISE EXCEPTION 'The last day cannot be before the first day'; END IF;
  IF _to > _date + 62 THEN RAISE EXCEPTION 'A duty can run for at most two months'; END IF;
  IF _designation IS NULL THEN RAISE EXCEPTION 'Choose the role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _candidate AND c.status = 'active' AND coalesce(c.is_enabled, true)) THEN
    RAISE EXCEPTION 'This employee is not active';
  END IF;
  SELECT r.shift_hours INTO _hours FROM public.duty_assign_site_roles(_unit) r WHERE r.designation_id = _designation LIMIT 1;
  IF _hours IS NULL THEN RAISE EXCEPTION 'This role is not on the site''s contract'; END IF;
  IF EXISTS (SELECT 1 FROM public.duty_assignments d WHERE d.candidate_id = _candidate
              AND d.status IN ('pending','accepted') AND d.id IS DISTINCT FROM _replaces
              AND d.duty_date <= _to AND d.end_date >= _date) THEN
    RAISE EXCEPTION 'This person already has a duty on those dates';
  END IF;
  IF _replaces IS NOT NULL THEN
    UPDATE public.duty_assignments SET followed_up_at = coalesce(followed_up_at, now()),
      status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
     WHERE id = _replaces AND (assigned_by = me OR public.is_admin_user());
  END IF;
  INSERT INTO public.duty_assignments (candidate_id, unit_id, duty_date, end_date, shift, start_time, duty_hours, designation_id, note, assigned_by, replaces_id)
  VALUES (_candidate, _unit, _date, _to, _shift, _start, _hours, _designation, nullif(trim(_note),''), me, _replaces)
  RETURNING * INTO _row;
  IF _self THEN
    PERFORM public._duty_accept_posting(_row);
    UPDATE public.duty_assignments SET status = 'accepted', responded_at = now() WHERE id = _row.id;
  ELSE
    SELECT full_name INTO _by FROM public.candidates WHERE id = me;
    PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_candidate), 'duty_assigned',
      'New duty from ' || coalesce(_by, 'your field officer'), public._duty_text(_row),
      '/admin/dashboard', 'duty_assignment', _row.id::text);
  END IF;
  RETURN _row.id;
END $$;

-- Accepting posts the person on the site (reliever line in the chosen role) so they can log in there and
-- appear on its sheet; the home site is unchanged.
CREATE OR REPLACE FUNCTION public._duty_accept_posting(d public.duty_assignments) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = d.candidate_id AND c.unit_id = d.unit_id AND c.designation_id IS NOT DISTINCT FROM d.designation_id) THEN RETURN; END IF;
  INSERT INTO public.candidate_units (candidate_id, unit_id, designation_id, is_reliever, is_primary)
  VALUES (d.candidate_id, d.unit_id, d.designation_id, true, false)
  ON CONFLICT ON CONSTRAINT candidate_units_line_key DO NOTHING;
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
  IF _accept THEN PERFORM public._duty_accept_posting(_row); END IF;
  SELECT full_name INTO _name FROM public.candidates WHERE id = me;
  PERFORM public.transport_notify(public.get_user_id_by_candidate_id(_row.assigned_by),
    CASE WHEN _accept THEN 'duty_accepted' ELSE 'duty_declined' END,
    coalesce(_name,'Employee') || CASE WHEN _accept THEN ' accepted the duty' ELSE ' declined the duty — ' || _row.decline_reason END,
    public._duty_text(_row) || coalesce(' · "' || _row.decline_note || '"', ''),
    '/admin/dashboard?duties=1', 'duty_assignment', _row.id::text);
END $$;

DROP FUNCTION IF EXISTS public.duty_assignments_list(text);
CREATE FUNCTION public.duty_assignments_list(_mode text)
RETURNS TABLE(id uuid, status text, duty_date date, end_date date, shift text, start_time time, duty_hours int, role text,
  unit_code text, unit_name text, address text, person text, person_code text, assigned_by_name text,
  decline_reason text, decline_note text, created_at timestamptz, responded_at timestamptz, followed_up boolean,
  candidate_id uuid, unit_id uuid, designation_id uuid, note text, home_unit_id uuid, home_code text, home_name text, last_day boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE me uuid := public.current_user_candidate_id(); today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  RETURN QUERY
  SELECT d.id, d.status, d.duty_date, d.end_date, d.shift, d.start_time, d.duty_hours, g.name::text,
         u.code, u.name, concat_ws(', ', nullif(u.client_address,''), nullif(u.client_city,'')),
         p.full_name, p.employee_code, b.full_name, d.decline_reason, d.decline_note, d.created_at, d.responded_at,
         d.followed_up_at IS NOT NULL, d.candidate_id, d.unit_id, d.designation_id, d.note,
         p.unit_id, hu.code, hu.name, (d.status = 'accepted' AND d.end_date = today)
    FROM public.duty_assignments d
    JOIN public.units u ON u.id = d.unit_id
    JOIN public.candidates p ON p.id = d.candidate_id
    LEFT JOIN public.units hu ON hu.id = p.unit_id
    LEFT JOIN public.candidates b ON b.id = d.assigned_by
    LEFT JOIN public.designations g ON g.id = d.designation_id
   WHERE CASE WHEN _mode = 'sent' THEN d.assigned_by = me AND (d.created_at > now() - interval '45 days' OR d.end_date >= today)
              ELSE d.candidate_id = me AND d.end_date >= today - 1 AND d.status IN ('pending','accepted') END
   ORDER BY CASE WHEN _mode = 'sent' THEN ((d.status = 'declined' AND d.followed_up_at IS NULL) OR (d.status = 'accepted' AND d.end_date = today AND d.followed_up_at IS NULL))::int
                 ELSE (d.status = 'pending')::int END DESC,
            d.duty_date, d.start_time
   LIMIT 100;
END $$;

-- Daily (08:00 IST): last day → officer reminded; finished → employee back to own site, officer told.
CREATE OR REPLACE FUNCTION public.duty_assignments_daily() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; r record; n int := 0;
BEGIN
  FOR r IN SELECT d.*, p.full_name AS pname, hu.code AS hcode, hu.name AS hname
             FROM public.duty_assignments d JOIN public.candidates p ON p.id = d.candidate_id
             LEFT JOIN public.units hu ON hu.id = p.unit_id
            WHERE d.status = 'accepted' AND d.end_date = today AND d.last_day_notified_at IS NULL LOOP
    IF r.assigned_by IS DISTINCT FROM r.candidate_id THEN
      PERFORM public.transport_notify(public.get_user_id_by_candidate_id(r.assigned_by), 'duty_last_day',
        'Last duty day today — ' || coalesce(r.pname,'employee'),
        public._duty_text((SELECT d2 FROM public.duty_assignments d2 WHERE d2.id = r.id))
          || ' · Reassign for tomorrow or send back to ' || coalesce(r.hcode || ' ' || r.hname, 'their own site'),
        '/admin/dashboard?duties=1', 'duty_assignment', r.id::text);
    END IF;
    UPDATE public.duty_assignments SET last_day_notified_at = now() WHERE id = r.id; n := n + 1;
  END LOOP;
  FOR r IN SELECT d.*, hu.code AS hcode, hu.name AS hname, u.code AS ucode, u.name AS uname, p.full_name AS pname
             FROM public.duty_assignments d JOIN public.candidates p ON p.id = d.candidate_id
             JOIN public.units u ON u.id = d.unit_id LEFT JOIN public.units hu ON hu.id = p.unit_id
            WHERE d.status = 'accepted' AND d.end_date < today AND d.ended_notified_at IS NULL LOOP
    UPDATE public.duty_assignments SET status = 'completed', ended_notified_at = now() WHERE id = r.id;
    IF NOT EXISTS (SELECT 1 FROM public.duty_assignments x WHERE x.candidate_id = r.candidate_id
                    AND x.status IN ('pending','accepted') AND x.duty_date <= today AND x.end_date >= today) THEN
      PERFORM public.transport_notify(public.get_user_id_by_candidate_id(r.candidate_id), 'duty_finished',
        'Duty at ' || r.ucode || ' finished',
        'From today go back to your regular duty' || coalesce(' at ' || r.hcode || ' ' || r.hname, '') || '.',
        '/admin/dashboard', 'duty_assignment', r.id::text);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.duty_assignments_daily() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'duty-assignments-daily';
SELECT cron.schedule('duty-assignments-daily', '30 2 * * *', 'SELECT public.duty_assignments_daily()');

REVOKE ALL ON FUNCTION public._duty_reach(), public._duty_accept_posting(public.duty_assignments) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.duty_assign_sites(text), public.duty_assign_site_roles(uuid), public.duty_assign_people(text),
  public.duty_assign(uuid,uuid,date,text,time,uuid,text,uuid,date), public.duty_assignments_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duty_assign_sites(text), public.duty_assign_site_roles(uuid), public.duty_assign_people(text),
  public.duty_assign(uuid,uuid,date,text,time,uuid,text,uuid,date), public.duty_assignments_list(text) TO authenticated;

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
    WHERE d.candidate_id = me AND d.status = 'pending' AND d.end_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date
    HAVING count(*) > 0;
    RETURN QUERY
    SELECT 'duty'::text, 'duty:declined',
      CASE WHEN count(*) = 1 THEN '1 duty declined — reassign' ELSE count(*) || ' duties declined — reassign' END,
      'Call the person or send the duty to someone else'::text, count(*)::int, NULL::timestamptz, min(d.responded_at), '/admin/dashboard?duties=1'::text, 'high'::text, NULL::text
    FROM public.duty_assignments d
    WHERE d.assigned_by = me AND d.status = 'declined' AND d.followed_up_at IS NULL
    HAVING count(*) > 0;
    RETURN QUERY
    SELECT 'duty'::text, 'duty:last_day',
      CASE WHEN count(*) = 1 THEN '1 duty ends today — reassign' ELSE count(*) || ' duties end today — reassign' END,
      'Send them to the next client or back to their own site'::text, count(*)::int, NULL::timestamptz, min(d.created_at), '/admin/dashboard?duties=1'::text, 'normal'::text, NULL::text
    FROM public.duty_assignments d
    WHERE d.assigned_by = me AND d.candidate_id <> me AND d.status = 'accepted' AND d.followed_up_at IS NULL
      AND d.end_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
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
