-- Uniform Manager 5/7: guard hand-over with a REAL one-time code, returns and
-- exchanges, offboarding collection, damaged stock, vendor returns and stock
-- adjustments — all server-side and atomic.
--
-- Hand-over (give and/or take back, one "batch"):
--   1. issuer (HQ counter / branch / field officer) starts it   → inv_guard_handover_start
--   2. guard opens My Uniform and taps "Show my code"             → inv_my_handover_code
--      (6 digits, made on the server, only a salted hash is kept,
--       10-minute life, 5 wrong tries end it; a new tap = new code)
--   3. issuer types the code                                      → inv_guard_handover_verify
--      → stock moves, hand-over completed (onboarding completion and
--        uniform deductions fire from this genuine verified completion only)
-- The browser never creates or checks the code, and the plain code is never
-- stored. inv_issuances.otp_code (plain text) is removed.

ALTER TABLE public.inv_issuances DROP CONSTRAINT IF EXISTS inv_issuances_status_check;
ALTER TABLE public.inv_issuances ADD CONSTRAINT inv_issuances_status_check
  CHECK (status = ANY (ARRAY['draft','issued','completed','cancelled']));
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'issue';
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS batch_id uuid;
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS request_id uuid;
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE public.inv_issuances ADD COLUMN IF NOT EXISTS cancel_reason text NOT NULL DEFAULT '';
ALTER TABLE public.inv_issuances DROP CONSTRAINT IF EXISTS inv_issuances_kind_check;
ALTER TABLE public.inv_issuances ADD CONSTRAINT inv_issuances_kind_check CHECK (kind IN ('issue','return','collection'));
CREATE INDEX IF NOT EXISTS inv_issuances_batch_idx ON public.inv_issuances(batch_id);
ALTER TABLE public.inv_issuance_lines ADD COLUMN IF NOT EXISTS return_reason text NOT NULL DEFAULT '';
ALTER TABLE public.inv_issuances DROP COLUMN IF EXISTS otp_code;
-- Back-fill: finished hand-overs become their own batch (history views).
-- Older unfinished officer issues (stock already left the branch, no batch)
-- stay out of every code flow; see the release notes.
UPDATE public.inv_issuances SET batch_id = id WHERE batch_id IS NULL AND status = 'completed';

CREATE TABLE IF NOT EXISTS public.inv_handover_codes (
  batch_id uuid PRIMARY KEY,
  guard_id uuid NOT NULL,
  code_hash text NOT NULL,
  salt text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.inv_handover_codes ENABLE ROW LEVEL SECURITY;   -- no policies: never readable through the API
REVOKE ALL ON public.inv_handover_codes FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.inv_code_hash(_salt text, _code text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(_salt || ':' || _code, 'UTF8')), 'hex') $$;
REVOKE ALL ON FUNCTION public.inv_code_hash(text, text) FROM PUBLIC, anon, authenticated;

-- Return reasons the issuer picks (plain words in the app):
--   size_small, size_large → back to saleable stock
--   torn, defective        → damaged-stock shelf of the receiver
--   missing                → written off (guard lost it)
--   other                  → saleable stock (note required)
CREATE OR REPLACE FUNCTION public.inv_return_target(_reason text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _reason WHEN 'torn' THEN 'defective' WHEN 'defective' THEN 'defective' WHEN 'missing' THEN 'scrap' ELSE 'good' END
$$;

-- Can the signed-in person serve this guard (look him up / hand over)?
CREATE OR REPLACE FUNCTION public.inv_can_serve_guard(_guard uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin_user()
      OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = _guard AND c.reports_to = public.current_user_candidate_id())
      OR (public.inv_can('issuances', 'edit')
          AND (NOT public.current_user_has_branch_scope() OR public.is_candidate_in_current_user_branch(_guard)
               OR _guard IN (SELECT public.current_user_assigned_guard_ids())));
$$;

-- Start a hand-over. Payload:
-- {request_key, guard_id, holder_type, holder_id, notes, request_id?,
--  give:[{item_id, size_value, qty}],
--  take_back:[{item_id, size_value, qty, reason, note}]}
-- Returns the batch id the guard's code belongs to.
CREATE OR REPLACE FUNCTION public.inv_guard_handover_start(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  key text := nullif(_p->>'request_key', ''); g uuid := nullif(_p->>'guard_id', '')::uuid;
  ht text := _p->>'holder_type'; hid uuid := nullif(_p->>'holder_id', '')::uuid;
  batch uuid; iss uuid; l jsonb; qty numeric; sort int; have numeric; gname text; reason text;
  gives int := 0; backs int := 0; summary text := '';
BEGIN
  IF key IS NOT NULL THEN
    SELECT i.batch_id INTO batch FROM public.inv_issuances i WHERE i.request_key IN (key, key || ':give', key || ':back') LIMIT 1;
    IF batch IS NOT NULL THEN RETURN batch; END IF;
  END IF;
  IF g IS NULL OR NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = g) THEN RAISE EXCEPTION 'Choose the guard'; END IF;
  IF ht NOT IN ('warehouse','branch','field_officer') OR hid IS NULL THEN RAISE EXCEPTION 'Choose whose stock is used'; END IF;
  IF NOT public.inv_can_act_for(ht, hid, 'issuances') THEN RAISE EXCEPTION 'You cannot hand over stock from this place'; END IF;
  IF NOT public.inv_can_serve_guard(g) THEN RAISE EXCEPTION 'This guard is not in your area'; END IF;
  IF EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.status = 'issued' AND i.kind IN ('issue','return')
               AND (i.destination_id = g OR i.source_id = g) AND i.created_at > now() - interval '1 day'
               AND (i.source_id = hid OR i.destination_id = hid)) THEN
    RAISE EXCEPTION 'This guard already has a hand-over waiting for his code. Finish or cancel it first';
  END IF;
  SELECT full_name INTO gname FROM public.candidates WHERE id = g;
  batch := gen_random_uuid();

  IF jsonb_array_length(coalesce(_p->'give', '[]'::jsonb)) > 0 THEN
    INSERT INTO public.inv_issuances (issuance_number, issuance_type, kind, source_type, source_id, destination_type, destination_id,
      issuance_date, status, issued_by, issued_at, ack_method, notes, request_key, batch_id, request_id)
    VALUES (public.inv_next_number('public.inv_issuance_number_seq', 'ISS', 'inv_issuances', 'issuance_number'),
      ht || '_to_guard', 'issue', ht, hid, 'guard', g, CURRENT_DATE, 'issued', auth.uid(), now(), 'otp',
      coalesce(_p->>'notes', ''), CASE WHEN key IS NOT NULL THEN key || ':give' END, batch, nullif(_p->>'request_id', '')::uuid)
    RETURNING id INTO iss;
    sort := 0;
    FOR l IN SELECT * FROM jsonb_array_elements(_p->'give') LOOP
      qty := coalesce((l->>'qty')::numeric, 0);
      IF qty <= 0 THEN CONTINUE; END IF;
      SELECT b.qty INTO have FROM public.inv_stock_balances b WHERE b.location_type = ht AND b.location_id = hid
         AND b.item_id = (l->>'item_id')::uuid AND b.size_value = coalesce(l->>'size_value', '');
      IF coalesce(have, 0) < qty THEN
        RAISE EXCEPTION 'Not enough stock: % (size %) — only % here',
          (SELECT name FROM public.inv_items WHERE id = (l->>'item_id')::uuid), coalesce(nullif(l->>'size_value', ''), '—'), coalesce(have, 0);
      END IF;
      sort := sort + 1; gives := gives + 1;
      INSERT INTO public.inv_issuance_lines (issuance_id, item_id, size_value, qty, condition, sort_order, issue_price)
      VALUES (iss, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, 'new', sort,
        (SELECT nullif(i.standard_issue_price, 0) FROM public.inv_items i WHERE i.id = (l->>'item_id')::uuid));
    END LOOP;
    IF gives = 0 THEN DELETE FROM public.inv_issuances WHERE id = iss; ELSE summary := 'get ' || gives || ' item(s)'; END IF;
  END IF;

  IF jsonb_array_length(coalesce(_p->'take_back', '[]'::jsonb)) > 0 THEN
    INSERT INTO public.inv_issuances (issuance_number, issuance_type, kind, source_type, source_id, destination_type, destination_id,
      issuance_date, status, issued_by, issued_at, ack_method, notes, request_key, batch_id)
    VALUES (public.inv_next_number('public.inv_issuance_number_seq', 'RET', 'inv_issuances', 'issuance_number'),
      'guard_return', 'return', 'guard', g, ht, hid, CURRENT_DATE, 'issued', auth.uid(), now(), 'otp',
      coalesce(_p->>'notes', ''), CASE WHEN key IS NOT NULL THEN key || ':back' END, batch)
    RETURNING id INTO iss;
    sort := 0;
    FOR l IN SELECT * FROM jsonb_array_elements(_p->'take_back') LOOP
      qty := coalesce((l->>'qty')::numeric, 0);
      IF qty <= 0 THEN CONTINUE; END IF;
      reason := coalesce(nullif(l->>'reason', ''), 'other');
      IF reason NOT IN ('size_small','size_large','torn','defective','missing','other') THEN RAISE EXCEPTION 'Pick a return reason'; END IF;
      IF reason = 'other' AND length(trim(coalesce(l->>'note', ''))) < 3 THEN RAISE EXCEPTION 'Write a short note for "Other"'; END IF;
      sort := sort + 1; backs := backs + 1;
      INSERT INTO public.inv_issuance_lines (issuance_id, item_id, size_value, qty, condition, sort_order, return_reason, notes)
      VALUES (iss, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty,
        CASE public.inv_return_target(reason) WHEN 'good' THEN 'good' WHEN 'defective' THEN 'damaged' ELSE 'missing' END,
        sort, reason, coalesce(l->>'note', ''));
    END LOOP;
    IF backs = 0 THEN DELETE FROM public.inv_issuances WHERE id = iss;
    ELSE summary := summary || CASE WHEN summary <> '' THEN ' and ' ELSE '' END || 'return ' || backs || ' item(s)'; END IF;
  END IF;

  IF gives + backs = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;

  PERFORM public.inv_notify(ARRAY[public.get_user_id_by_candidate_id(g)], 'inventory_issuances',
    'Uniform hand-over — your code is needed',
    'You will ' || summary || '. Open My Uniform, tap "Show my code" and tell it to ' ||
      coalesce(public.inv_location_label(ht, hid), 'the issuer') || '.',
    '/admin/my-inventory', 'inv_handover', batch::text);
  RETURN batch;
END $$;

-- The guard's own code (made fresh each tap; only the hash is stored).
CREATE OR REPLACE FUNCTION public.inv_my_handover_code(_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); code text; salt text; exp timestamptz := now() + interval '10 minutes';
BEGIN
  IF me IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.inv_issuances i WHERE i.batch_id = _batch_id AND i.status = 'issued'
      AND ((i.kind = 'issue' AND i.destination_id = me) OR (i.kind = 'return' AND i.source_id = me))) THEN
    RAISE EXCEPTION 'There is nothing waiting for your code';
  END IF;
  code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  salt := replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.inv_handover_codes (batch_id, guard_id, code_hash, salt, expires_at, attempts, created_at)
  VALUES (_batch_id, me, public.inv_code_hash(salt, code), salt, exp, 0, now())
  ON CONFLICT (batch_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, salt = EXCLUDED.salt, expires_at = EXCLUDED.expires_at,
    attempts = 0, created_at = now(), guard_id = EXCLUDED.guard_id;
  RETURN jsonb_build_object('code', code, 'expires_at', exp);
END $$;

-- Issuer types the guard's code. Wrong code → {ok:false, attempts_left} (the
-- count is kept); right code → everything in the batch completes at once.
CREATE OR REPLACE FUNCTION public.inv_guard_handover_verify(_batch_id uuid, _code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  hc public.inv_handover_codes; iss public.inv_issuances; ln public.inv_issuance_lines; holder_type text; holder_id uuid;
  g uuid; target text; given text := ''; taken text := ''; cost numeric; req uuid;
BEGIN
  SELECT * INTO iss FROM public.inv_issuances i WHERE i.batch_id = _batch_id ORDER BY i.kind LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hand-over not found'; END IF;
  holder_type := CASE WHEN iss.kind = 'issue' THEN iss.source_type ELSE iss.destination_type END;
  holder_id := CASE WHEN iss.kind = 'issue' THEN iss.source_id ELSE iss.destination_id END;
  g := CASE WHEN iss.kind = 'issue' THEN iss.destination_id ELSE iss.source_id END;
  IF NOT public.inv_can_act_for(holder_type, holder_id, 'issuances') THEN RAISE EXCEPTION 'You cannot complete this hand-over'; END IF;
  PERFORM 1 FROM public.inv_issuances i WHERE i.batch_id = _batch_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.batch_id = _batch_id AND i.status = 'issued') THEN
    IF EXISTS (SELECT 1 FROM public.inv_issuances i WHERE i.batch_id = _batch_id AND i.status = 'completed') THEN
      RETURN jsonb_build_object('ok', true, 'already', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'This hand-over was cancelled');
  END IF;

  SELECT * INTO hc FROM public.inv_handover_codes c WHERE c.batch_id = _batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ask the guard to open My Uniform and tap "Show my code"');
  END IF;
  IF hc.attempts >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Too many wrong tries. Ask the guard to tap "Show my code" again for a new code');
  END IF;
  IF hc.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The code has expired. Ask the guard to tap "Show my code" again');
  END IF;
  IF public.inv_code_hash(hc.salt, regexp_replace(coalesce(_code, ''), '\D', '', 'g')) <> hc.code_hash THEN
    UPDATE public.inv_handover_codes SET attempts = attempts + 1 WHERE batch_id = _batch_id;
    RETURN jsonb_build_object('ok', false, 'error', 'Wrong code', 'attempts_left', greatest(0, 4 - hc.attempts));
  END IF;
  DELETE FROM public.inv_handover_codes WHERE batch_id = _batch_id;

  FOR iss IN SELECT * FROM public.inv_issuances i WHERE i.batch_id = _batch_id AND i.status = 'issued' ORDER BY i.kind DESC LOOP
    FOR ln IN SELECT * FROM public.inv_issuance_lines x WHERE x.issuance_id = iss.id ORDER BY x.sort_order LOOP
      IF iss.kind = 'issue' THEN
        PERFORM public.inv_post('ISSUE_GUARD_OUT', holder_type, holder_id, ln.item_id, ln.size_value, -ln.qty, 'issuance', iss.id,
          'Given to ' || coalesce(public.inv_location_label('guard', g), 'guard') || ' on ' || iss.issuance_number);
        PERFORM public.inv_post('ISSUE_GUARD_IN', 'guard', g, ln.item_id, ln.size_value, ln.qty, 'issuance', iss.id,
          'Received on ' || iss.issuance_number);
        SELECT c.standard_cost INTO cost FROM public.inv_item_costs c WHERE c.item_id = ln.item_id;
        INSERT INTO public.inv_issue_line_costs (issuance_line_id, unit_cost) VALUES (ln.id, coalesce(cost, 0))
        ON CONFLICT (issuance_line_id) DO UPDATE SET unit_cost = EXCLUDED.unit_cost;
        given := given || CASE WHEN given <> '' THEN ', ' ELSE '' END
          || (SELECT name FROM public.inv_items WHERE id = ln.item_id) || CASE WHEN ln.size_value <> '' THEN ' (' || ln.size_value || ')' ELSE '' END
          || ' × ' || ln.qty;
      ELSE
        PERFORM public.inv_ensure_holding('guard', g, ln.item_id, ln.size_value, ln.qty, 'issuance', iss.id);
        PERFORM public.inv_post('GUARD_RETURN_OUT', 'guard', g, ln.item_id, ln.size_value, -ln.qty, 'issuance', iss.id,
          'Returned on ' || iss.issuance_number || ' (' || ln.return_reason || ')');
        target := public.inv_return_target(ln.return_reason);
        PERFORM public.inv_post('GUARD_RETURN_IN',
          CASE target WHEN 'good' THEN holder_type WHEN 'defective' THEN 'defective' ELSE 'scrap' END,
          holder_id, ln.item_id, ln.size_value, ln.qty, 'issuance', iss.id,
          'Returned by ' || coalesce(public.inv_location_label('guard', g), 'guard') || ' (' || ln.return_reason || ')');
        taken := taken || CASE WHEN taken <> '' THEN ', ' ELSE '' END
          || (SELECT name FROM public.inv_items WHERE id = ln.item_id) || CASE WHEN ln.size_value <> '' THEN ' (' || ln.size_value || ')' ELSE '' END
          || ' × ' || ln.qty;
      END IF;
    END LOOP;
    UPDATE public.inv_issuances SET status = 'completed', ack_method = 'otp', ack_otp_verified = true, acknowledged_at = now(),
      received_at = now(), received_by = CASE WHEN iss.kind = 'issue' THEN g ELSE public.current_user_candidate_id() END
     WHERE id = iss.id;
    IF iss.request_id IS NOT NULL THEN req := iss.request_id; END IF;
  END LOOP;

  PERFORM public.inv_notify(ARRAY[public.get_user_id_by_candidate_id(g)], 'inventory_issuances',
    CASE WHEN given <> '' THEN 'You received your uniform' ELSE 'Your return is recorded' END,
    concat_ws('. ', CASE WHEN given <> '' THEN 'You received: ' || given END, CASE WHEN taken <> '' THEN 'You returned: ' || taken END),
    '/admin/my-inventory', 'inv_handover', _batch_id::text);
  IF req IS NOT NULL AND to_regprocedure('public.inv_request_after_handover(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.inv_request_after_handover($1)' USING req;
  END IF;
  RETURN jsonb_build_object('ok', true, 'given', given, 'returned', taken);
END $$;

-- Cancel a hand-over still waiting for the code (issuer side).
CREATE OR REPLACE FUNCTION public.inv_guard_handover_cancel(_batch_id uuid, _reason text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE iss public.inv_issuances; ht text; hid uuid;
BEGIN
  SELECT * INTO iss FROM public.inv_issuances i WHERE i.batch_id = _batch_id ORDER BY i.kind LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hand-over not found'; END IF;
  ht := CASE WHEN iss.kind = 'issue' THEN iss.source_type ELSE iss.destination_type END;
  hid := CASE WHEN iss.kind = 'issue' THEN iss.source_id ELSE iss.destination_id END;
  IF NOT public.inv_can_act_for(ht, hid, 'issuances') THEN RAISE EXCEPTION 'You cannot cancel this hand-over'; END IF;
  UPDATE public.inv_issuances SET status = 'cancelled', cancelled_at = now(), cancel_reason = coalesce(_reason, '')
   WHERE batch_id = _batch_id AND status = 'issued';
  DELETE FROM public.inv_handover_codes WHERE batch_id = _batch_id;
  RETURN 'cancelled';
END $$;

-- Guards the signed-in issuer may serve, by name / ID / phone (any word order).
CREATE OR REPLACE FUNCTION public.inv_guard_search(_q text)
RETURNS TABLE(id uuid, full_name text, employee_code text, unit_name text, mobile_last4 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH words AS (SELECT w FROM regexp_split_to_table(lower(trim(coalesce(_q, ''))), '\s+') w WHERE w <> '')
  SELECT c.id, c.full_name, c.employee_code, u.name, right(c.mobile, 4)
    FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id
   WHERE c.role_key IN ('guard','security_guard') AND c.status IN ('active','approved')
     AND length(trim(coalesce(_q, ''))) >= 2
     AND NOT EXISTS (SELECT 1 FROM words WHERE position(words.w IN lower(coalesce(c.full_name, '') || ' ' || coalesce(c.employee_code, '') || ' ' || coalesce(c.mobile, ''))) = 0)
     AND public.inv_can_serve_guard(c.id)
   ORDER BY c.full_name LIMIT 20;
$$;

-- Everything the counter needs about one guard.
CREATE OR REPLACE FUNCTION public.inv_guard_counter(_guard uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.candidates; out jsonb;
BEGIN
  IF NOT public.inv_can_serve_guard(_guard) THEN RAISE EXCEPTION 'This guard is not in your area'; END IF;
  SELECT * INTO c FROM public.candidates WHERE id = _guard;
  SELECT jsonb_build_object(
    'guard', jsonb_build_object('id', c.id, 'full_name', c.full_name, 'employee_code', c.employee_code, 'status', c.status,
      'unit_name', (SELECT u.name FROM public.units u WHERE u.id = c.unit_id),
      'client_name', (SELECT cu.name FROM public.units u JOIN public.customers cu ON cu.id = u.customer_id WHERE u.id = c.unit_id),
      'uniform_included', (SELECT coalesce(u.uniform_included, true) FROM public.units u WHERE u.id = c.unit_id),
      'first_kit_pending', coalesce(c.onboarding_details->>'issuance_status', '') = 'pending',
      'field_officer', (SELECT f.full_name FROM public.candidates f WHERE f.id = c.reports_to)),
    'holdings', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', b.item_id, 'item_name', i.name, 'colour', i.colour,
        'size_value', b.size_value, 'qty', b.qty) ORDER BY i.name, b.size_value)
      FROM public.inv_stock_balances b JOIN public.inv_items i ON i.id = b.item_id
      WHERE b.location_type = 'guard' AND b.location_id = _guard AND b.qty > 0), '[]'::jsonb),
    'pending', coalesce((SELECT jsonb_agg(DISTINCT i.batch_id) FROM public.inv_issuances i
      WHERE i.status = 'issued' AND i.batch_id IS NOT NULL AND i.kind IN ('issue','return')
        AND (i.destination_id = _guard OR i.source_id = _guard)), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(h ORDER BY h->>'at' DESC) FROM (
        SELECT jsonb_build_object('at', coalesce(i.acknowledged_at, i.created_at), 'number', i.issuance_number, 'kind', i.kind,
          'status', i.status, 'item_name', it.name, 'size_value', l.size_value, 'qty', l.qty, 'reason', l.return_reason) h
          FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id JOIN public.inv_items it ON it.id = l.item_id
         WHERE (i.destination_id = _guard OR i.source_id = _guard) AND i.status = 'completed'
         ORDER BY coalesce(i.acknowledged_at, i.created_at) DESC LIMIT 30) s), '[]'::jsonb)
  ) INTO out;
  RETURN out;
END $$;

-- A pending batch (for the issuer's "waiting for code" card and the guard).
CREATE OR REPLACE FUNCTION public.inv_handover_batch(_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE iss public.inv_issuances; g uuid; ht text; hid uuid; me uuid := public.current_user_candidate_id();
BEGIN
  SELECT * INTO iss FROM public.inv_issuances i WHERE i.batch_id = _batch_id ORDER BY i.kind LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  g := CASE WHEN iss.kind = 'issue' THEN iss.destination_id ELSE iss.source_id END;
  ht := CASE WHEN iss.kind = 'issue' THEN iss.source_type ELSE iss.destination_type END;
  hid := CASE WHEN iss.kind = 'issue' THEN iss.source_id ELSE iss.destination_id END;
  IF NOT (g = me OR public.inv_can_act_for(ht, hid, 'issuances') OR public.inv_can('issuances', 'view')) THEN
    RAISE EXCEPTION 'You cannot see this hand-over';
  END IF;
  RETURN jsonb_build_object('batch_id', _batch_id, 'guard_id', g, 'guard_name', public.inv_location_label('guard', g),
    'holder_type', ht, 'holder_id', hid, 'holder_name', public.inv_location_label(ht, hid),
    'status', (SELECT CASE WHEN bool_or(i.status = 'issued') THEN 'waiting' WHEN bool_or(i.status = 'completed') THEN 'completed' ELSE 'cancelled' END
               FROM public.inv_issuances i WHERE i.batch_id = _batch_id),
    'created_at', iss.created_at,
    'code_shown', EXISTS (SELECT 1 FROM public.inv_handover_codes c WHERE c.batch_id = _batch_id AND c.expires_at > now()),
    'lines', (SELECT jsonb_agg(jsonb_build_object('kind', i.kind, 'item_id', l.item_id, 'item_name', it.name, 'colour', it.colour,
                'size_value', l.size_value, 'qty', l.qty, 'reason', l.return_reason, 'issue_price', l.issue_price) ORDER BY i.kind, l.sort_order)
              FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id JOIN public.inv_items it ON it.id = l.item_id
             WHERE i.batch_id = _batch_id));
END $$;

-- Everything a guard / officer sees about his own uniform.
CREATE OR REPLACE FUNCTION public.inv_my_uniform()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); lt text;
BEGIN
  IF me IS NULL THEN RETURN NULL; END IF;
  lt := CASE WHEN public.inv_holder_type(me) = 'guard' THEN 'guard' ELSE 'field_officer' END;
  RETURN jsonb_build_object(
    'me', jsonb_build_object('id', me, 'kind', lt, 'name', public.inv_location_label(lt, me)),
    'holdings', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', b.item_id, 'item_name', i.name, 'colour', i.colour,
        'size_value', b.size_value, 'qty', b.qty) ORDER BY i.name, b.size_value)
      FROM public.inv_stock_balances b JOIN public.inv_items i ON i.id = b.item_id
      WHERE b.location_type IN ('guard', 'field_officer') AND b.location_id = me AND b.qty > 0), '[]'::jsonb),
    'pending', coalesce((SELECT jsonb_agg(public.inv_handover_batch(x.batch_id)) FROM (
        SELECT DISTINCT i.batch_id FROM public.inv_issuances i
         WHERE i.status = 'issued' AND i.batch_id IS NOT NULL
           AND ((i.kind = 'issue' AND i.destination_id = me) OR (i.kind = 'return' AND i.source_id = me))) x), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(h ORDER BY h->>'at' DESC) FROM (
        SELECT jsonb_build_object('at', coalesce(i.acknowledged_at, i.created_at), 'number', i.issuance_number, 'kind', i.kind,
          'item_name', it.name, 'size_value', l.size_value, 'qty', l.qty, 'reason', l.return_reason,
          'from', public.inv_location_label(i.source_type, i.source_id)) h
          FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id JOIN public.inv_items it ON it.id = l.item_id
         WHERE (i.destination_id = me OR i.source_id = me) AND i.status = 'completed'
         ORDER BY coalesce(i.acknowledged_at, i.created_at) DESC LIMIT 50) s), '[]'::jsonb));
END $$;

-- Offboarding / collection: take items back from a person who is leaving
-- (no code — the person may not have the app any more). Payload:
-- {request_key, person_id, holder_type, holder_id, notes, lines:[{item_id, size_value, qty, condition: good|damaged|missing}]}
CREATE OR REPLACE FUNCTION public.inv_collect_from_person(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  key text := nullif(_p->>'request_key', ''); person uuid := nullif(_p->>'person_id', '')::uuid;
  ht text := _p->>'holder_type'; hid uuid := nullif(_p->>'holder_id', '')::uuid; iss uuid; l jsonb; qty numeric;
  cond text; ptype text; sort int := 0;
BEGIN
  IF key IS NOT NULL THEN
    SELECT i.id INTO iss FROM public.inv_issuances i WHERE i.request_key = key;
    IF iss IS NOT NULL THEN RETURN iss; END IF;
  END IF;
  IF person IS NULL THEN RAISE EXCEPTION 'Choose the person'; END IF;
  IF ht NOT IN ('warehouse','branch','field_officer') OR hid IS NULL THEN RAISE EXCEPTION 'Choose where the items go'; END IF;
  IF NOT (public.inv_can_act_for(ht, hid, 'collections')
          OR public.current_user_module_access('employees', 'edit')
          OR EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = person AND c.reports_to = public.current_user_candidate_id())) THEN
    RAISE EXCEPTION 'You do not have permission to collect items';
  END IF;
  ptype := CASE WHEN public.inv_holder_type(person) = 'guard' THEN 'guard' ELSE 'field_officer' END;
  INSERT INTO public.inv_issuances (issuance_number, issuance_type, kind, source_type, source_id, destination_type, destination_id,
    issuance_date, status, issued_by, issued_at, acknowledged_at, received_at, received_by, ack_method, notes, request_key)
  VALUES (public.inv_next_number('public.inv_issuance_number_seq', 'COL', 'inv_issuances', 'issuance_number'),
    'collection', 'collection', ptype, person, ht, hid, CURRENT_DATE, 'completed', auth.uid(), now(), now(), now(),
    public.current_user_candidate_id(), 'collection', coalesce(_p->>'notes', ''), key)
  RETURNING id INTO iss;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(_p->'lines', '[]'::jsonb)) LOOP
    qty := coalesce((l->>'qty')::numeric, 0);
    IF qty <= 0 THEN CONTINUE; END IF;
    cond := coalesce(nullif(l->>'condition', ''), 'good');
    IF cond NOT IN ('good','damaged','missing') THEN cond := 'good'; END IF;
    sort := sort + 1;
    INSERT INTO public.inv_issuance_lines (issuance_id, item_id, size_value, qty, condition, sort_order, return_reason)
    VALUES (iss, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, cond, sort,
      CASE cond WHEN 'damaged' THEN 'torn' WHEN 'missing' THEN 'missing' ELSE 'other' END);
    PERFORM public.inv_ensure_holding(ptype, person, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, 'issuance', iss);
    PERFORM public.inv_post('COLLECTION_OUT', ptype, person, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), -qty, 'issuance', iss, 'Collected on exit');
    PERFORM public.inv_post('COLLECTION_IN', CASE cond WHEN 'good' THEN ht WHEN 'damaged' THEN 'defective' ELSE 'scrap' END, hid,
      (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty, 'issuance', iss,
      'Collected from ' || coalesce(public.inv_location_label(ptype, person), 'employee'));
  END LOOP;
  IF sort = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;
  RETURN iss;
END $$;

-- Damaged stock: repaired → back to saleable stock, or written off.
CREATE OR REPLACE FUNCTION public.inv_defective_action(_holder_id uuid, _item uuid, _size text, _qty numeric, _action text, _note text DEFAULT '')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ht text := public.inv_holder_type(_holder_id);
BEGIN
  IF NOT public.inv_can_act_for('defective', _holder_id, 'stock_report') THEN RAISE EXCEPTION 'You cannot change this damaged stock'; END IF;
  IF coalesce(_qty, 0) <= 0 THEN RAISE EXCEPTION 'Type a quantity'; END IF;
  IF _action NOT IN ('repaired', 'write_off') THEN RAISE EXCEPTION 'Choose Repaired or Write off'; END IF;
  PERFORM public.inv_post('DEFECTIVE_OUT', 'defective', _holder_id, _item, _size, -_qty, 'defective', _holder_id, coalesce(_note, ''));
  PERFORM public.inv_post(CASE WHEN _action = 'repaired' THEN 'REPAIRED_IN' ELSE 'WRITE_OFF' END,
    CASE WHEN _action = 'repaired' THEN ht ELSE 'scrap' END, _holder_id, _item, _size, _qty, 'defective', _holder_id, coalesce(_note, ''));
  RETURN _action;
END $$;

-- ------------------------------------------------------- return to vendor --
CREATE SEQUENCE IF NOT EXISTS public.inv_vendor_return_number_seq;
CREATE TABLE IF NOT EXISTS public.inv_vendor_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_number text NOT NULL UNIQUE,
  vendor_id uuid NOT NULL REFERENCES public.inv_vendors(id),
  warehouse_id uuid NOT NULL REFERENCES public.inv_warehouses(id),
  po_id uuid REFERENCES public.inv_purchase_orders(id) ON DELETE SET NULL,
  return_date date NOT NULL DEFAULT CURRENT_DATE,
  from_stock text NOT NULL DEFAULT 'defective' CHECK (from_stock IN ('defective','good')),
  challan_number text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  request_key text UNIQUE,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.inv_vendor_return_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id uuid NOT NULL REFERENCES public.inv_vendor_returns(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.inv_items(id),
  size_value text NOT NULL DEFAULT '',
  qty numeric NOT NULL CHECK (qty > 0)
);
ALTER TABLE public.inv_vendor_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inv_vendor_return_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inv_vendor_returns, public.inv_vendor_return_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.inv_vendor_returns, public.inv_vendor_return_lines FROM authenticated;
DROP POLICY IF EXISTS inv_vendor_returns_read ON public.inv_vendor_returns;
CREATE POLICY inv_vendor_returns_read ON public.inv_vendor_returns FOR SELECT TO authenticated USING ((SELECT public.inv_can('goods_receipts', 'view')));
DROP POLICY IF EXISTS inv_vendor_return_lines_read ON public.inv_vendor_return_lines;
CREATE POLICY inv_vendor_return_lines_read ON public.inv_vendor_return_lines FOR SELECT TO authenticated USING ((SELECT public.inv_can('goods_receipts', 'view')));
DROP TRIGGER IF EXISTS zz_audit ON public.inv_vendor_returns;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.inv_vendor_returns FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Uniform Vendor Returns');

-- {request_key, vendor_id, warehouse_id, po_id?, from_stock, challan_number, reason, notes, lines:[{item_id,size_value,qty}]}
CREATE OR REPLACE FUNCTION public.inv_return_to_vendor(_p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE key text := nullif(_p->>'request_key', ''); r uuid; l jsonb; qty numeric; n text; wh uuid := nullif(_p->>'warehouse_id', '')::uuid;
        src text := coalesce(nullif(_p->>'from_stock', ''), 'defective'); sort int := 0;
BEGIN
  IF key IS NOT NULL THEN SELECT x.id INTO r FROM public.inv_vendor_returns x WHERE x.request_key = key; IF r IS NOT NULL THEN RETURN r; END IF; END IF;
  IF wh IS NULL OR NOT (public.inv_can('goods_receipts', 'edit') AND public.inv_can_act_for('warehouse', wh, 'goods_receipts')) THEN
    RAISE EXCEPTION 'You do not have permission to send stock back to vendors';
  END IF;
  IF nullif(_p->>'vendor_id', '') IS NULL THEN RAISE EXCEPTION 'Choose the vendor'; END IF;
  IF length(trim(coalesce(_p->>'reason', ''))) < 3 THEN RAISE EXCEPTION 'Write why the goods go back'; END IF;
  n := public.inv_next_number('public.inv_vendor_return_number_seq', 'RTV', 'inv_vendor_returns', 'return_number');
  INSERT INTO public.inv_vendor_returns (return_number, vendor_id, warehouse_id, po_id, from_stock, challan_number, reason, notes, request_key)
  VALUES (n, (_p->>'vendor_id')::uuid, wh, nullif(_p->>'po_id', '')::uuid, CASE WHEN src = 'good' THEN 'good' ELSE 'defective' END,
    coalesce(_p->>'challan_number', ''), trim(_p->>'reason'), coalesce(_p->>'notes', ''), key)
  RETURNING id INTO r;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(_p->'lines', '[]'::jsonb)) LOOP
    qty := coalesce((l->>'qty')::numeric, 0);
    IF qty <= 0 THEN CONTINUE; END IF;
    sort := sort + 1;
    INSERT INTO public.inv_vendor_return_lines (return_id, item_id, size_value, qty) VALUES (r, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), qty);
    PERFORM public.inv_post('VENDOR_RETURN', CASE WHEN src = 'good' THEN 'warehouse' ELSE 'defective' END, wh,
      (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), -qty, 'vendor_return', r, 'Sent back to vendor on ' || n);
  END LOOP;
  IF sort = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;
  RETURN r;
END $$;

-- Opening stock / stock count corrections. Payload:
-- {location_type, location_id, reason, lines:[{item_id, size_value, qty_change}]}
CREATE OR REPLACE FUNCTION public.inv_adjust_stock(_p jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lt text := _p->>'location_type'; lid uuid := nullif(_p->>'location_id', '')::uuid; l jsonb; n int := 0; q numeric;
BEGIN
  IF lt NOT IN ('warehouse','branch','field_officer','guard','defective') OR lid IS NULL THEN RAISE EXCEPTION 'Choose the place'; END IF;
  IF NOT public.inv_can('stock_report', 'edit') THEN RAISE EXCEPTION 'You do not have permission to adjust stock'; END IF;
  IF lt IN ('warehouse','branch') AND NOT public.inv_can_act_for(lt, lid, 'stock_report') THEN RAISE EXCEPTION 'You cannot adjust stock at this place'; END IF;
  IF length(trim(coalesce(_p->>'reason', ''))) < 3 THEN RAISE EXCEPTION 'Write the reason'; END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(_p->'lines', '[]'::jsonb)) LOOP
    q := coalesce((l->>'qty_change')::numeric, 0);
    IF q = 0 THEN CONTINUE; END IF;
    n := n + 1;
    PERFORM public.inv_post('ADJUSTMENT', lt, lid, (l->>'item_id')::uuid, coalesce(l->>'size_value', ''), q, 'adjustment', NULL, trim(_p->>'reason'));
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.inv_guard_handover_start(jsonb), public.inv_my_handover_code(uuid), public.inv_guard_handover_verify(uuid, text),
  public.inv_guard_handover_cancel(uuid, text), public.inv_guard_search(text), public.inv_guard_counter(uuid), public.inv_handover_batch(uuid),
  public.inv_my_uniform(), public.inv_collect_from_person(jsonb), public.inv_defective_action(uuid, uuid, text, numeric, text, text),
  public.inv_return_to_vendor(jsonb), public.inv_adjust_stock(jsonb), public.inv_can_serve_guard(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_guard_handover_start(jsonb), public.inv_my_handover_code(uuid), public.inv_guard_handover_verify(uuid, text),
  public.inv_guard_handover_cancel(uuid, text), public.inv_guard_search(text), public.inv_guard_counter(uuid), public.inv_handover_batch(uuid),
  public.inv_my_uniform(), public.inv_collect_from_person(jsonb), public.inv_defective_action(uuid, uuid, text, numeric, text, text),
  public.inv_return_to_vendor(jsonb), public.inv_adjust_stock(jsonb), public.inv_can_serve_guard(uuid) TO authenticated;
