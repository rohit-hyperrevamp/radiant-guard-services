"""Rollback-first verification of 20261212150600_inv_reports_alerts.sql plus an
end-to-end run of the whole Uniform Manager flow as real users (admin, field
officer, guard) inside the rolled-back transaction:
  stock in → HQ→officer transfer with partial reject → negative refused →
  OTP hand-over (wrong code counted, right code completes) → guard cannot
  write issuances → return (torn → damaged shelf) → guard request → PO with
  two deliveries → money view gated → costs hidden from the guard.
"""
from inv_test_lib import run

checks = r"""
-- ---------- fixtures (as owner) ----------
SELECT set_config('t.admin', (SELECT u.id::text FROM public.candidates c JOIN auth.users u ON u.email = 'phone-' || c.mobile || '@radiantguard.local'
  WHERE c.role_key IN ('super_admin','admin') AND c.status = 'active' ORDER BY c.role_key DESC LIMIT 1), true);
SELECT set_config('t.guard', x.g::text, true), set_config('t.guard_uid', x.gu::text, true),
       set_config('t.fo', x.f::text, true), set_config('t.fo_uid', x.fu::text, true)
  FROM (SELECT g.id g, gu.id gu, f.id f, fu.id fu FROM public.candidates g
          JOIN public.candidates f ON f.id = g.reports_to
          JOIN auth.users gu ON gu.email = 'phone-' || g.mobile || '@radiantguard.local'
          JOIN auth.users fu ON fu.email = 'phone-' || f.mobile || '@radiantguard.local'
         WHERE g.role_key = 'guard' AND g.status = 'active' AND f.role_key = 'field_officer' AND f.status = 'active'
           AND coalesce(f.is_enabled, true)
           AND (SELECT count(*) FROM public.candidates x WHERE x.mobile = g.mobile) = 1
           AND (SELECT count(*) FROM public.candidates x WHERE x.mobile = f.mobile) = 1
         LIMIT 1) x;
DO $$ BEGIN
  IF current_setting('t.admin', true) IS NULL OR current_setting('t.guard', true) IS NULL THEN RAISE EXCEPTION 'test people not found'; END IF;
END $$;
WITH it AS (INSERT INTO public.inv_items (item_code, name, standard_issue_price) VALUES ('ZZ-TEST-SHIRT', 'Test shirt', 500) RETURNING id)
SELECT set_config('t.item', (SELECT id::text FROM it), true);
SELECT set_config('t.hq', public.inv_hq_id()::text, true);
WITH v AS (INSERT INTO public.inv_vendors (vendor_code, name, state) VALUES ('ZZ-TEST-V', 'Test vendor', 'Delhi') RETURNING id)
SELECT set_config('t.vendor', (SELECT id::text FROM v), true);
INSERT INTO public.inv_vendor_rate_cards (vendor_id, item_id, size_value, unit_price, tax_percent)
VALUES (current_setting('t.vendor')::uuid, current_setting('t.item')::uuid, '', 300, 5);

CREATE OR REPLACE FUNCTION pg_temp.qty(_t text, _id text) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce((SELECT qty FROM public.inv_stock_balances WHERE location_type = _t AND location_id = _id::uuid
    AND item_id = current_setting('t.item')::uuid AND size_value = ''), 0) $$;
CREATE OR REPLACE FUNCTION pg_temp.act(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  SELECT set_config('request.jwt.claim.sub', _uid, true); $$;

-- ---------- admin: opening stock 10 at HQ, send 5 to the officer ----------
SELECT pg_temp.act(current_setting('t.admin'));
SET LOCAL ROLE authenticated;
SELECT public.inv_adjust_stock(jsonb_build_object('location_type', 'warehouse', 'location_id', current_setting('t.hq'),
  'reason', 'test opening', 'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty_change', 10))));
SELECT set_config('t.tr', public.inv_transfer_send(jsonb_build_object('request_key', 'zz-test-tr', 'source_type', 'warehouse',
  'source_id', current_setting('t.hq'), 'destination_type', 'field_officer', 'destination_id', current_setting('t.fo'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 5)))) ::text, true);
-- double click returns the same transfer
DO $$ BEGIN
  IF public.inv_transfer_send(jsonb_build_object('request_key', 'zz-test-tr', 'source_type', 'warehouse', 'source_id', current_setting('t.hq'),
     'destination_type', 'field_officer', 'destination_id', current_setting('t.fo'),
     'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 5))))::text <> current_setting('t.tr') THEN
    RAISE EXCEPTION 'idempotency failed';
  END IF;
  BEGIN
    PERFORM public.inv_transfer_send(jsonb_build_object('source_type', 'warehouse', 'source_id', current_setting('t.hq'),
      'destination_type', 'field_officer', 'destination_id', current_setting('t.fo'),
      'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 500))));
    RAISE EXCEPTION 'negative transfer allowed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Not enough stock%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF pg_temp.qty('warehouse', current_setting('t.hq')) <> 5 THEN RAISE EXCEPTION 'HQ should hold 5 after sending'; END IF;
END $$;

-- ---------- officer: receive 4, reject 1 (wrong size → back to HQ) ----------
SELECT pg_temp.act(current_setting('t.fo_uid'));
SET LOCAL ROLE authenticated;
SELECT public.inv_transfer_receive(current_setting('t.tr')::uuid,
  (SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'accepted_qty', 4, 'rejected_qty', 1, 'reject_reason', 'Wrong size'))
     FROM public.inv_transfer_lines l WHERE l.transfer_id = current_setting('t.tr')::uuid), 'ok');
-- hand-over of 2 to his guard
SELECT set_config('t.batch', public.inv_guard_handover_start(jsonb_build_object('request_key', 'zz-test-ho', 'guard_id', current_setting('t.guard'),
  'holder_type', 'field_officer', 'holder_id', current_setting('t.fo'),
  'give', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 2))))::text, true);
RESET ROLE;
DO $$ BEGIN
  IF pg_temp.qty('field_officer', current_setting('t.fo')) <> 4 OR pg_temp.qty('warehouse', current_setting('t.hq')) <> 6 THEN
    RAISE EXCEPTION 'partial receive balances wrong';
  END IF;
  IF (SELECT status FROM public.inv_transfers WHERE id = current_setting('t.tr')::uuid) <> 'partially_received' THEN RAISE EXCEPTION 'transfer status'; END IF;
END $$;

-- ---------- guard: sees the hand-over, gets a code, cannot cheat ----------
SELECT pg_temp.act(current_setting('t.guard_uid'));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF jsonb_array_length(public.inv_my_uniform()->'pending') <> 1 THEN RAISE EXCEPTION 'guard should see one waiting hand-over'; END IF;
  BEGIN
    UPDATE public.inv_issuances SET status = 'completed' WHERE batch_id = current_setting('t.batch')::uuid;
    RAISE EXCEPTION 'guard could update issuance';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.inv_handover_codes;
    RAISE EXCEPTION 'guard could read codes';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM public.inv_item_costs) THEN RAISE EXCEPTION 'guard can read costs'; END IF;
  BEGIN
    PERFORM public.inv_money_summary(CURRENT_DATE - 30, CURRENT_DATE);
    RAISE EXCEPTION 'guard reached money view';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Prices and margins%' THEN RAISE; END IF; END;
END $$;
SELECT set_config('t.code', public.inv_my_handover_code(current_setting('t.batch')::uuid)->>'code', true);
-- guard asks for a new item (goes to his officer)
SELECT set_config('t.req', public.inv_request_create(jsonb_build_object('request_key', 'zz-test-req', 'reason', 'torn',
  'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 1))))::text, true);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT holder_type || ':' || holder_id FROM public.inv_requests WHERE id = current_setting('t.req')::uuid)
     <> 'field_officer:' || current_setting('t.fo') THEN RAISE EXCEPTION 'request should go to the guard''s officer'; END IF;
END $$;

-- ---------- officer: wrong code counted, right code completes ----------
SELECT pg_temp.act(current_setting('t.fo_uid'));
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; wrong text; BEGIN
  wrong := lpad(((current_setting('t.code')::int + 1) % 1000000)::text, 6, '0');
  r := public.inv_guard_handover_verify(current_setting('t.batch')::uuid, wrong);
  IF (r->>'ok')::boolean OR (r->>'attempts_left')::int <> 4 THEN RAISE EXCEPTION 'wrong code not refused: %', r; END IF;
  r := public.inv_guard_handover_verify(current_setting('t.batch')::uuid, current_setting('t.code'));
  IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'right code refused: %', r; END IF;
  r := public.inv_guard_handover_verify(current_setting('t.batch')::uuid, current_setting('t.code'));
  IF NOT coalesce((r->>'already')::boolean, false) THEN RAISE EXCEPTION 'second verify must be a no-op'; END IF;
END $$;
-- return 1 torn shirt
SELECT set_config('t.batch2', public.inv_guard_handover_start(jsonb_build_object('guard_id', current_setting('t.guard'),
  'holder_type', 'field_officer', 'holder_id', current_setting('t.fo'),
  'take_back', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 1, 'reason', 'torn'))))::text, true);
-- officer forwards the guard's request up the chain
SELECT public.inv_request_forward(current_setting('t.req')::uuid, 'none left');
RESET ROLE;
DO $$ BEGIN
  IF pg_temp.qty('field_officer', current_setting('t.fo')) <> 2 OR pg_temp.qty('guard', current_setting('t.guard')) <> 2 THEN
    RAISE EXCEPTION 'hand-over balances wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inv_issuances WHERE batch_id = current_setting('t.batch')::uuid AND status = 'completed' AND ack_otp_verified) THEN
    RAISE EXCEPTION 'issuance not completed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inv_issue_line_costs c JOIN public.inv_issuance_lines l ON l.id = c.issuance_line_id
                  JOIN public.inv_issuances i ON i.id = l.issuance_id WHERE i.batch_id = current_setting('t.batch')::uuid) THEN
    RAISE EXCEPTION 'cost snapshot missing';
  END IF;
  IF (SELECT holder_type FROM public.inv_requests WHERE id = current_setting('t.req')::uuid) NOT IN ('branch','warehouse') THEN
    RAISE EXCEPTION 'forward did not move up';
  END IF;
END $$;
SELECT pg_temp.act(current_setting('t.guard_uid'));
SET LOCAL ROLE authenticated;
SELECT set_config('t.code2', public.inv_my_handover_code(current_setting('t.batch2')::uuid)->>'code', true);
RESET ROLE;
SELECT pg_temp.act(current_setting('t.fo_uid'));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF NOT (public.inv_guard_handover_verify(current_setting('t.batch2')::uuid, current_setting('t.code2'))->>'ok')::boolean THEN
    RAISE EXCEPTION 'return verify failed';
  END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF pg_temp.qty('guard', current_setting('t.guard')) <> 1 OR pg_temp.qty('defective', current_setting('t.fo')) <> 1 THEN
    RAISE EXCEPTION 'torn return should land on the damaged shelf';
  END IF;
END $$;

-- ---------- admin: PO for 6 in two deliveries, receive 3 + reject 1 ----------
SELECT pg_temp.act(current_setting('t.admin'));
SET LOCAL ROLE authenticated;
SELECT set_config('t.po', public.inv_po_save(jsonb_build_object('vendor_id', current_setting('t.vendor'), 'warehouse_id', current_setting('t.hq'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'ordered_qty', 6,
     'schedules', jsonb_build_array(jsonb_build_object('due_date', CURRENT_DATE + 7, 'qty', 4), jsonb_build_object('due_date', CURRENT_DATE + 14, 'qty', 2))))))::text, true);
SELECT public.inv_po_submit(current_setting('t.po')::uuid);
SELECT public.inv_po_receive(current_setting('t.po')::uuid, jsonb_build_object('request_key', 'zz-test-grn', 'challan_number', 'CH-1',
  'lines', (SELECT jsonb_agg(jsonb_build_object('po_line_id', l.id, 'accepted_qty', 3, 'rejected_qty', 1, 'reject_reason', 'Stitching'))
            FROM public.inv_po_lines l WHERE l.po_id = current_setting('t.po')::uuid)));
DO $$ DECLARE tl jsonb; m jsonb; BEGIN
  tl := public.inv_po_timeline(current_setting('t.po')::uuid);
  IF tl->'po'->>'status' <> 'partially_received' THEN RAISE EXCEPTION 'PO status %', tl->'po'->>'status'; END IF;
  IF (tl->'lines'->0->>'pending_qty')::numeric <> 3 OR (tl->'lines'->0->>'unit_price')::numeric <> 300 THEN RAISE EXCEPTION 'timeline lines %', tl->'lines'; END IF;
  IF jsonb_array_length(tl->'schedules') <> 2 OR jsonb_array_length(tl->'receipts') <> 1 THEN RAISE EXCEPTION 'timeline parts'; END IF;
  m := public.inv_money_summary(CURRENT_DATE - 1, CURRENT_DATE);
  IF (m->>'purchase_cost')::numeric < 900 OR (m->>'issue_value')::numeric < 1000 THEN RAISE EXCEPTION 'money summary %', m; END IF;
  IF public.inv_dashboard_card() IS NULL THEN RAISE EXCEPTION 'dashboard card empty for admin'; END IF;
  IF (public.inv_tracking(jsonb_build_object('item_id', current_setting('t.item')))->>'total')::int < 8 THEN RAISE EXCEPTION 'tracking rows missing'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF pg_temp.qty('warehouse', current_setting('t.hq')) <> 9 THEN RAISE EXCEPTION 'HQ should hold 9 after the delivery'; END IF;
  IF (SELECT standard_cost FROM public.inv_item_costs WHERE item_id = current_setting('t.item')::uuid) <> 300 THEN RAISE EXCEPTION 'average cost not set'; END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'inventory-stock-alerts') THEN RAISE EXCEPTION 'alert cron missing'; END IF;
  PERFORM public.inv_send_stock_alerts();
END $$;
"""

run("20261212150600_inv_reports_alerts.sql", checks, "Inventory reports + end-to-end flow")
