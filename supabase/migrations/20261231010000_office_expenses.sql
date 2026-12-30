-- Office expenses (owner, 31-Dec): stationery and pantry orders to a vendor, open until the tax invoice is attached.
-- Access Control module `office_expenses`: `add` (Edit = add and send own orders), `all_expenses` (View = everyone's, Edit = also
-- attach bills / cancel for others), `told` (View = ticked by default in "Also inform"), `export`. Everything goes through the RPCs.
SET LOCAL lock_timeout = '5s';

CREATE SEQUENCE IF NOT EXISTS public.office_expense_no_seq;
REVOKE ALL ON SEQUENCE public.office_expense_no_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.office_expense_vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (trim(name) <> ''),
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.candidates(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS office_expense_vendors_name ON public.office_expense_vendors (lower(trim(name)));

CREATE TABLE IF NOT EXISTS public.office_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no text NOT NULL UNIQUE DEFAULT 'OE-' || lpad(nextval('public.office_expense_no_seq')::text, 4, '0'),
  category text NOT NULL CHECK (category IN ('stationery', 'pantry')),
  order_date date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ordered', 'closed', 'cancelled')),
  vendor_id uuid NOT NULL REFERENCES public.office_expense_vendors(id),
  vendor_name text NOT NULL,
  vendor_email text NOT NULL DEFAULT '',
  vendor_phone text NOT NULL DEFAULT '',
  items jsonb NOT NULL,
  note text NOT NULL DEFAULT '',
  inform uuid[] NOT NULL DEFAULT '{}',
  created_by uuid NOT NULL REFERENCES public.candidates(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  sent_via text CHECK (sent_via IN ('radiant', 'own_mail', 'phone')),
  amount numeric(12,2) CHECK (amount > 0),
  bill_no text NOT NULL DEFAULT '',
  bill_date date,
  bill_files jsonb NOT NULL DEFAULT '[]',
  closed_at timestamptz,
  closed_by uuid REFERENCES public.candidates(id),
  cancel_reason text NOT NULL DEFAULT '',
  cancelled_at timestamptz,
  request_key uuid UNIQUE,
  CHECK (status <> 'closed' OR (amount IS NOT NULL AND jsonb_array_length(bill_files) > 0))
);
CREATE INDEX IF NOT EXISTS office_expenses_date ON public.office_expenses (order_date DESC);
CREATE INDEX IF NOT EXISTS office_expenses_open ON public.office_expenses (created_by) WHERE status IN ('draft', 'ordered');

ALTER TABLE public.office_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_expense_vendors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.office_expenses, public.office_expense_vendors FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.office_expenses, public.office_expense_vendors TO service_role;
DROP TRIGGER IF EXISTS zz_audit ON public.office_expenses;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.office_expenses FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Office Expenses');
DROP TRIGGER IF EXISTS zz_audit ON public.office_expense_vendors;
CREATE TRIGGER zz_audit AFTER INSERT OR UPDATE OR DELETE ON public.office_expense_vendors FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Office Expenses');

-- ── who may do what ────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._office_expense_can(_sub text, _action text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND (public.is_admin_user() OR (public.is_current_employee_active()
    AND public.current_user_module_access('office_expenses', 'view')
    AND coalesce(public.current_user_explicit_permission('office_expenses', _sub, _action), false)));
$function$;

-- The same order as current_user_effective_permissions, for somebody else: the nearest scope with rows of the module decides.
CREATE OR REPLACE FUNCTION public._office_expense_people(_sub text)
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH ppl AS (SELECT c.id, c.role_key, c.department_id, c.designation_id FROM public.candidates c
     WHERE c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
       AND (EXISTS (SELECT 1 FROM public.access_overrides o WHERE o.module_key = 'office_expenses' AND o.scope_id IN (c.id, c.department_id, c.designation_id))
         OR EXISTS (SELECT 1 FROM public.role_permissions r WHERE r.module_key = 'office_expenses' AND r.role_key = c.role_key))),
  lvl AS (SELECT p.id, o.sub_module_key, o.can_view, CASE
      WHEN o.scope_type = 'employee' AND o.scope_id = p.id THEN 1
      WHEN o.scope_type = 'designation' AND o.scope_id = p.designation_id AND o.department_id = p.department_id THEN 2
      WHEN o.scope_type = 'designation' AND o.scope_id = p.designation_id AND o.department_id IS NULL THEN 3
      WHEN o.scope_type = 'department' AND o.scope_id = p.department_id THEN 4 END lv
    FROM ppl p JOIN public.access_overrides o ON o.module_key = 'office_expenses' AND o.scope_id IN (p.id, p.department_id, p.designation_id)),
  best AS (SELECT id, min(lv) lv FROM lvl WHERE lv IS NOT NULL GROUP BY id)
  SELECT l.id FROM lvl l JOIN best b ON b.id = l.id AND b.lv = l.lv WHERE l.sub_module_key = _sub AND l.can_view
  UNION
  SELECT p.id FROM ppl p JOIN public.role_permissions r ON r.role_key = p.role_key AND r.module_key = 'office_expenses' AND r.sub_module_key = _sub AND r.can_view
   WHERE NOT EXISTS (SELECT 1 FROM best b WHERE b.id = p.id);
$function$;

CREATE OR REPLACE FUNCTION public._office_expense_items_text(_items jsonb)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT string_agg(concat_ws(' ', x.e ->> 'qty', nullif(x.e ->> 'unit', ''), x.e ->> 'name'), ', ' ORDER BY x.n) FROM jsonb_array_elements(_items) WITH ORDINALITY x(e, n);
$function$;

-- One bell notice (and a phone message where the app is installed) per person; never to the person who did it.
CREATE OR REPLACE FUNCTION public._office_expense_tell(_people uuid[], _type text, _title text, _msg text, _expense uuid, _push boolean)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  WITH who AS (SELECT DISTINCT a.id uid, CASE WHEN c.role_key IN ('super_admin', 'admin') OR c.id IN (SELECT public._office_expense_people('')) THEN '/admin/expenses?open=' || _expense ELSE '/admin/notifications' END link
      FROM public.candidates c JOIN auth.users a ON a.email = 'phone-' || c.mobile || '@radiantguard.local'
     WHERE c.id = ANY (_people) AND c.mobile <> '' AND c.status <> 'inactive' AND a.id IS DISTINCT FROM auth.uid()),
  bell AS (INSERT INTO public.notifications (user_id, actor_id, type, title, message, link, entity_type, entity_id)
    SELECT uid, auth.uid(), _type, _title, _msg, link, 'office_expenses', _expense::text FROM who RETURNING 1),
  push AS (INSERT INTO public.presence_check_pushes (user_id, title, body, link, alarm)
    SELECT uid, _title, left(_msg, 180), link, false FROM who WHERE _push AND EXISTS (SELECT 1 FROM public.device_push_tokens t WHERE t.user_id = who.uid) RETURNING 1)
  SELECT count(*) INTO n FROM bell;
  RETURN n;
END $function$;

-- The order, locked, for someone who may act on it: the person who made it, or Edit on everyone's expenses.
CREATE OR REPLACE FUNCTION public._office_expense_mine(_id uuid)
 RETURNS public.office_expenses LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x public.office_expenses;
BEGIN
  SELECT * INTO x FROM public.office_expenses WHERE id = _id FOR UPDATE;
  IF x.id IS NULL OR NOT ((x.created_by = public.current_user_candidate_id() AND public._office_expense_can('add', 'edit')) OR public._office_expense_can('all_expenses', 'edit')) THEN
    RAISE EXCEPTION 'You cannot change this expense.' USING errcode = '42501';
  END IF;
  RETURN x;
END $function$;

-- ── reads ──────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.office_expense_list(_from date DEFAULT NULL, _to date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); all_ boolean := public._office_expense_can('all_expenses', 'view');
  add_ boolean := me IS NOT NULL AND public._office_expense_can('add', 'edit'); manage_ boolean := public._office_expense_can('all_expenses', 'edit'); res jsonb;
BEGIN
  IF NOT (all_ OR add_) THEN RAISE EXCEPTION 'You do not have access to office expenses.' USING errcode = '42501'; END IF;
  -- Open orders are always in the answer, whatever the dates: they still need something done.
  SELECT jsonb_build_object('can_add', add_, 'sees_all', all_, 'rows', coalesce(jsonb_agg(r.j ORDER BY r.order_date DESC, r.created_at DESC), '[]'::jsonb)) INTO res
  FROM (SELECT x.order_date, x.created_at, jsonb_build_object(
      'id', x.id, 'order_no', x.order_no, 'category', x.category, 'order_date', x.order_date, 'status', x.status,
      'in_range', (_from IS NULL OR x.order_date >= _from) AND (_to IS NULL OR x.order_date <= _to),
      'vendor_id', x.vendor_id, 'vendor_name', x.vendor_name, 'vendor_email', x.vendor_email, 'vendor_phone', x.vendor_phone,
      'items', x.items, 'note', x.note, 'amount', x.amount, 'bill_no', x.bill_no, 'bill_date', x.bill_date, 'bill_files', x.bill_files,
      'created_at', x.created_at, 'sent_at', x.sent_at, 'sent_via', x.sent_via, 'closed_at', x.closed_at, 'closed_by', b.full_name,
      'cancelled_at', x.cancelled_at, 'cancel_reason', x.cancel_reason,
      'by_id', c.id, 'by_name', c.full_name, 'by_code', c.employee_code, 'by_department', d.name,
      'mine', x.created_by IS NOT DISTINCT FROM me, 'can_act', manage_ OR (add_ AND x.created_by = me),
      'inform', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.full_name, 'note', dg.name) ORDER BY i.full_name) FROM public.candidates i LEFT JOIN public.designations dg ON dg.id = i.designation_id WHERE i.id = ANY (x.inform)), '[]'::jsonb)) j
    FROM public.office_expenses x JOIN public.candidates c ON c.id = x.created_by
    LEFT JOIN public.departments d ON d.id = c.department_id LEFT JOIN public.candidates b ON b.id = x.closed_by
   WHERE (all_ OR x.created_by = me)
     AND (x.status IN ('draft', 'ordered') OR ((_from IS NULL OR x.order_date >= _from) AND (_to IS NULL OR x.order_date <= _to)))
     AND (x.status <> 'draft' OR x.created_by = me)) r;
  RETURN res;
END $function$;

-- What the form needs: saved vendors, what was ordered before, and who is ticked to be told.
CREATE OR REPLACE FUNCTION public.office_expense_form()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public._office_expense_can('add', 'edit') OR public._office_expense_can('all_expenses', 'edit')) THEN RAISE EXCEPTION 'You cannot add expenses.' USING errcode = '42501'; END IF;
  RETURN jsonb_build_object(
    'vendors', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'email', v.email, 'phone', v.phone) ORDER BY v.name), '[]') FROM public.office_expense_vendors v),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('category', t.category, 'name', t.name, 'unit', t.unit) ORDER BY t.n DESC, t.name), '[]')
       FROM (SELECT x.category, trim(e ->> 'name') name, max(e ->> 'unit') unit, count(*) n FROM public.office_expenses x, jsonb_array_elements(x.items) e GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 100) t),
    'told', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name, 'note', d.name) ORDER BY c.full_name), '[]')
       FROM public.candidates c LEFT JOIN public.designations d ON d.id = c.designation_id WHERE c.id IN (SELECT public._office_expense_people('told')) AND c.id IS DISTINCT FROM public.current_user_candidate_id()));
END $function$;

-- Anyone in Radiant can be picked to be told; office staff come first.
CREATE OR REPLACE FUNCTION public.office_expense_find_people(_words text[])
 RETURNS TABLE(id uuid, name text, code text, note text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.id, trim(c.full_name), c.employee_code, concat_ws(' · ', g.name, d.name)
    FROM public.candidates c LEFT JOIN public.designations g ON g.id = c.designation_id LEFT JOIN public.departments d ON d.id = c.department_id
   WHERE (public._office_expense_can('add', 'edit') OR public._office_expense_can('all_expenses', 'edit'))
     AND c.status = 'active' AND coalesce(c.is_enabled, true) AND c.id IS DISTINCT FROM public.current_user_candidate_id()
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(_words, '{}')) w WHERE position(lower(w) IN lower(concat_ws(' ', c.full_name, c.employee_code, g.name, d.name))) = 0)
   ORDER BY (c.role_key IN ('guard', 'field_officer')), c.full_name LIMIT 30;
$function$;

-- ── writes ─────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.office_expense_save(_id uuid, _category text, _order_date date, _vendor jsonb, _items jsonb, _note text, _inform uuid[], _request_key uuid DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); x public.office_expenses; v public.office_expense_vendors; clean jsonb; vid uuid;
  vname text := trim(coalesce(_vendor ->> 'name', '')); vmail text := lower(trim(coalesce(_vendor ->> 'email', ''))); vphone text := trim(coalesce(_vendor ->> 'phone', ''));
BEGIN
  IF me IS NULL OR NOT public._office_expense_can('add', 'edit') THEN RAISE EXCEPTION 'You cannot add expenses.' USING errcode = '42501'; END IF;
  IF _id IS NULL AND _request_key IS NOT NULL THEN
    SELECT * INTO x FROM public.office_expenses WHERE request_key = _request_key AND created_by = me;
    IF x.id IS NOT NULL THEN _id := x.id; END IF;
  END IF;
  IF _id IS NOT NULL THEN
    x := public._office_expense_mine(_id);
    IF x.status <> 'draft' THEN RAISE EXCEPTION 'This order is already sent. Cancel it and add a new one to change it.'; END IF;
  END IF;
  IF _category IS NULL OR _category NOT IN ('stationery', 'pantry') THEN RAISE EXCEPTION 'Choose Stationery or Pantry.'; END IF;
  IF _order_date IS NULL OR _order_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The date cannot be after today.'; END IF;
  IF vname = '' THEN RAISE EXCEPTION 'Enter the vendor name.'; END IF;
  IF vmail <> '' AND vmail !~ '^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$' THEN RAISE EXCEPTION 'Check the vendor email.'; END IF;
  SELECT jsonb_agg(jsonb_build_object('name', left(trim(e ->> 'name'), 120), 'qty', (e ->> 'qty')::numeric, 'unit', left(trim(coalesce(e ->> 'unit', '')), 20)) ORDER BY n)
    INTO clean FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_items) = 'array' THEN _items ELSE '[]' END) WITH ORDINALITY t(e, n) WHERE trim(coalesce(e ->> 'name', '')) <> '';
  IF clean IS NULL THEN RAISE EXCEPTION 'Add at least one item.'; END IF;
  IF jsonb_array_length(clean) > 60 THEN RAISE EXCEPTION 'Up to 60 items in one order.'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(clean) e WHERE coalesce((e ->> 'qty')::numeric, 0) <= 0) THEN RAISE EXCEPTION 'Enter how many of each item.'; END IF;

  -- The vendor is remembered by name; a new email or number replaces the old one, a blank keeps it.
  SELECT * INTO v FROM public.office_expense_vendors WHERE lower(trim(name)) = lower(vname);
  IF v.id IS NULL THEN
    INSERT INTO public.office_expense_vendors (name, email, phone, created_by) VALUES (vname, vmail, vphone, me)
      ON CONFLICT (lower(trim(name))) DO UPDATE SET updated_at = now() RETURNING id INTO vid;
  ELSE
    vid := v.id;
    IF (vmail <> '' AND vmail <> v.email) OR (vphone <> '' AND vphone <> v.phone) THEN
      UPDATE public.office_expense_vendors SET email = coalesce(nullif(vmail, ''), email), phone = coalesce(nullif(vphone, ''), phone), updated_at = now() WHERE id = vid;
    END IF;
  END IF;

  IF _id IS NULL THEN
    INSERT INTO public.office_expenses (category, order_date, vendor_id, vendor_name, vendor_email, vendor_phone, items, note, inform, created_by, request_key)
    VALUES (_category, _order_date, vid, vname, vmail, vphone, clean, left(trim(coalesce(_note, '')), 1000), coalesce(_inform, '{}'), me, _request_key) RETURNING id INTO _id;
  ELSE
    UPDATE public.office_expenses SET category = _category, order_date = _order_date, vendor_id = vid, vendor_name = vname, vendor_email = vmail, vendor_phone = vphone,
      items = clean, note = left(trim(coalesce(_note, '')), 1000), inform = coalesce(_inform, '{}'), updated_at = now() WHERE id = _id;
  END IF;
  RETURN _id;
END $function$;

-- Where Radiant's own email for this order may go: only the vendor saved on it.
CREATE OR REPLACE FUNCTION public.office_expense_to_send(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x public.office_expenses := public._office_expense_mine(_id);
BEGIN
  IF x.status NOT IN ('draft', 'ordered') THEN RAISE EXCEPTION 'This order is already closed.'; END IF;
  IF x.vendor_email = '' THEN RAISE EXCEPTION 'Enter the vendor email first.'; END IF;
  RETURN jsonb_build_object('order_no', x.order_no, 'email', x.vendor_email);
END $function$;

-- The order went to the vendor: it is now open until the bill is attached, and the ticked people are told once.
CREATE OR REPLACE FUNCTION public.office_expense_sent(_id uuid, _via text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x public.office_expenses := public._office_expense_mine(_id); who text; dept text;
BEGIN
  IF _via IS NULL OR _via NOT IN ('radiant', 'own_mail', 'phone') THEN RAISE EXCEPTION 'Unknown way of ordering.'; END IF;
  IF x.status NOT IN ('draft', 'ordered') THEN RAISE EXCEPTION 'This order is already closed.'; END IF;
  IF _via <> 'phone' AND x.vendor_email = '' THEN RAISE EXCEPTION 'Enter the vendor email first.'; END IF;
  UPDATE public.office_expenses SET status = 'ordered', sent_at = coalesce(sent_at, now()), sent_via = _via, updated_at = now() WHERE id = _id;
  IF x.status = 'ordered' THEN RETURN 0; END IF;  -- sent again: nobody is told twice
  SELECT split_part(trim(c.full_name), ' ', 1), d.name INTO who, dept FROM public.candidates c LEFT JOIN public.departments d ON d.id = c.department_id WHERE c.id = x.created_by;
  RETURN public._office_expense_tell(x.inform, 'own_expense_order', initcap(x.category) || ' ordered by ' || concat_ws(', ', who, dept),
    x.order_no || ' · ' || x.vendor_name || ' · ' || public._office_expense_items_text(x.items), _id, true);
END $function$;

-- Bill attached = expense done. The same call corrects a wrong bill or amount later (logged, nobody told again).
CREATE OR REPLACE FUNCTION public.office_expense_close(_id uuid, _amount numeric, _bill_no text, _bill_date date, _files jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x public.office_expenses := public._office_expense_mine(_id); who text; dept text; clean jsonb;
BEGIN
  IF x.status NOT IN ('ordered', 'closed') THEN RAISE EXCEPTION 'Send the order first.'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Enter the bill amount.'; END IF;
  IF _bill_date IS NOT NULL AND _bill_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The bill date cannot be after today.'; END IF;
  SELECT jsonb_agg(jsonb_build_object('path', f ->> 'path', 'name', left(coalesce(nullif(f ->> 'name', ''), 'Bill'), 200))) INTO clean
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_files) = 'array' THEN _files ELSE '[]' END) f
    JOIN storage.objects o ON o.bucket_id = 'office-expenses' AND o.name = f ->> 'path' WHERE f ->> 'path' LIKE _id::text || '/%';
  IF clean IS NULL THEN RAISE EXCEPTION 'Attach the bill.'; END IF;
  UPDATE public.office_expenses SET status = 'closed', amount = _amount, bill_no = left(trim(coalesce(_bill_no, '')), 60), bill_date = _bill_date, bill_files = clean,
    closed_at = coalesce(closed_at, now()), closed_by = coalesce(closed_by, public.current_user_candidate_id()), updated_at = now() WHERE id = _id;
  DELETE FROM public.notifications WHERE type = 'own_expense_open' AND entity_id = _id::text AND read_at IS NULL;
  IF x.status = 'closed' THEN RETURN; END IF;
  SELECT split_part(trim(c.full_name), ' ', 1), d.name INTO who, dept FROM public.candidates c LEFT JOIN public.departments d ON d.id = c.department_id WHERE c.id = x.created_by;
  PERFORM public._office_expense_tell(x.inform, 'own_expense_done', initcap(x.category) || ' expense ₹' || trim(to_char(_amount, 'FM99,99,99,990.00')) || ' by ' || concat_ws(', ', who, dept),
    x.order_no || ' · ' || x.vendor_name || ' · bill attached', _id, false);
END $function$;

CREATE OR REPLACE FUNCTION public.office_expense_cancel(_id uuid, _reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x public.office_expenses := public._office_expense_mine(_id);
BEGIN
  IF x.status NOT IN ('draft', 'ordered') THEN RAISE EXCEPTION 'This order is already closed.'; END IF;
  IF x.status = 'ordered' AND trim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Write why the order is cancelled.'; END IF;
  UPDATE public.office_expenses SET status = 'cancelled', cancelled_at = now(), cancel_reason = left(trim(coalesce(_reason, '')), 500), updated_at = now() WHERE id = _id;
  DELETE FROM public.notifications WHERE type = 'own_expense_open' AND entity_id = _id::text AND read_at IS NULL;
  IF x.status = 'ordered' THEN
    PERFORM public._office_expense_tell(x.inform, 'own_expense_cancelled', initcap(x.category) || ' order cancelled', x.order_no || ' · ' || x.vendor_name || ' · ' || trim(_reason), _id, false);
  END IF;
END $function$;

-- ── bill files ─────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('office-expenses', 'office-expenses', false, 20971520, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.office_expense_file_allowed(_name text, _action text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.office_expenses x WHERE x.id::text = split_part(_name, '/', 1) AND (
    CASE WHEN _action = 'view' THEN public._office_expense_can('all_expenses', 'view') OR (x.created_by = public.current_user_candidate_id() AND public._office_expense_can('add', 'edit'))
         ELSE x.status IN ('ordered', 'closed') AND (public._office_expense_can('all_expenses', 'edit') OR (x.created_by = public.current_user_candidate_id() AND public._office_expense_can('add', 'edit'))) END));
$function$;
DROP POLICY IF EXISTS "office expense files read" ON storage.objects;
CREATE POLICY "office expense files read" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'office-expenses' AND (SELECT public.office_expense_file_allowed(name, 'view')));
DROP POLICY IF EXISTS "office expense files upload" ON storage.objects;
CREATE POLICY "office expense files upload" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'office-expenses' AND (SELECT public.office_expense_file_allowed(name, 'edit')));

-- ── reminders ──────────────────────────────────────────────────────────────────────────────────────────────────
-- Every morning until the bill is attached: one notice per open order (yesterday's unread one is replaced, not piled up).
CREATE OR REPLACE FUNCTION public.send_office_expense_reminders()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE x record; n int := 0; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  FOR x IN SELECT o.*, today - (o.sent_at AT TIME ZONE 'Asia/Kolkata')::date AS days FROM public.office_expenses o
            WHERE o.status = 'ordered' AND (o.sent_at AT TIME ZONE 'Asia/Kolkata')::date < today
              AND NOT EXISTS (SELECT 1 FROM public.notifications t WHERE t.type = 'own_expense_open' AND t.entity_id = o.id::text AND (t.created_at AT TIME ZONE 'Asia/Kolkata')::date = today) LOOP
    DELETE FROM public.notifications WHERE type = 'own_expense_open' AND entity_id = x.id::text AND read_at IS NULL;
    n := n + public._office_expense_tell(ARRAY[x.created_by], 'own_expense_open', 'Bill not attached: ' || x.vendor_name,
      x.order_no || ' is open for ' || x.days || CASE WHEN x.days = 1 THEN ' day' ELSE ' days' END || '. Attach the tax invoice to close it.', x.id, true);
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public._my_pending_office_expenses()
 RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamptz, since timestamptz, link text, severity text, ref text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT 'expense'::text, 'expense:' || x.id, CASE x.status WHEN 'draft' THEN 'Order not sent: ' ELSE 'Attach the bill: ' END || x.vendor_name,
    x.order_no || ' · ' || public._office_expense_items_text(x.items), 1, NULL::timestamptz, coalesce(x.sent_at, x.created_at), '/admin/expenses?open=' || x.id,
    CASE WHEN x.status = 'ordered' AND x.sent_at < now() - interval '3 days' THEN 'high' ELSE 'normal' END, NULL::text
  FROM public.office_expenses x WHERE x.created_by = public.current_user_candidate_id() AND x.status IN ('draft', 'ordered') AND public._office_expense_can('add', 'edit')
  ORDER BY x.created_at LIMIT 20;
$function$;

-- "My pending" gets this branch; the daily reminder itself is not listed a second time there.
DO $do$
DECLARE src text := pg_get_functiondef('public.my_pending_items()'::regprocedure); out_ text;
BEGIN
  IF position('_my_pending_office_expenses' IN src) > 0 THEN RETURN; END IF;
  out_ := replace(src, '  RETURN QUERY SELECT * FROM public._my_pending_work();', E'  RETURN QUERY SELECT * FROM public._my_pending_work();\n\n  RETURN QUERY SELECT * FROM public._my_pending_office_expenses();');
  out_ := replace(out_, 'nt.read_at IS NULL AND nt.created_at > now() - interval ''14 days''', 'nt.read_at IS NULL AND nt.type <> ''own_expense_open'' AND nt.created_at > now() - interval ''14 days''');
  IF position('_my_pending_office_expenses' IN out_) = 0 OR position('own_expense_open' IN out_) = 0 THEN RAISE EXCEPTION 'my_pending_items has changed: add the expense branch by hand'; END IF;
  EXECUTE out_;
END $do$;

SELECT cron.unschedule('office-expense-reminders') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'office-expense-reminders');
SELECT cron.schedule('office-expense-reminders', '30 4 * * *', 'SELECT public.send_office_expense_reminders()');

REVOKE ALL ON FUNCTION public._office_expense_can(text, text), public._office_expense_people(text), public._office_expense_items_text(jsonb), public._office_expense_tell(uuid[], text, text, text, uuid, boolean),
  public._office_expense_mine(uuid), public.send_office_expense_reminders(), public._my_pending_office_expenses() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.office_expense_list(date, date), public.office_expense_form(), public.office_expense_find_people(text[]), public.office_expense_save(uuid, text, date, jsonb, jsonb, text, uuid[], uuid),
  public.office_expense_to_send(uuid), public.office_expense_sent(uuid, text), public.office_expense_close(uuid, numeric, text, date, jsonb), public.office_expense_cancel(uuid, text), public.office_expense_file_allowed(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.office_expense_list(date, date), public.office_expense_form(), public.office_expense_find_people(text[]), public.office_expense_save(uuid, text, date, jsonb, jsonb, text, uuid[], uuid),
  public.office_expense_to_send(uuid), public.office_expense_sent(uuid, text), public.office_expense_close(uuid, numeric, text, date, jsonb), public.office_expense_cancel(uuid, text), public.office_expense_file_allowed(text, text) TO authenticated, service_role;

-- Leadership sees every office expense on its dashboard.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'leadership', 'office_expenses', s, true, false, false, false FROM unnest(ARRAY['', 'all_expenses', 'export']) s
WHERE NOT EXISTS (SELECT 1 FROM public.role_permissions r WHERE r.role_key = 'leadership' AND r.module_key = 'office_expenses' AND r.sub_module_key = s);
