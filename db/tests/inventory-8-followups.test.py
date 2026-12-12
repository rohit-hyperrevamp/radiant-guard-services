"""Rollback-first verification of 20261212150700_inv_followups.sql:
places list, named hand-over history, person holdings (exit checklist) and the
scoped dashboard card — run as real admin, field officer and guard.
"""
from inv_test_lib import run

checks = r"""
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
WITH it AS (INSERT INTO public.inv_items (item_code, name, standard_issue_price) VALUES ('ZZ-TEST-CAP', 'Test cap', 200) RETURNING id)
SELECT set_config('t.item', (SELECT id::text FROM it), true);
SELECT set_config('t.hq', public.inv_hq_id()::text, true);
CREATE OR REPLACE FUNCTION pg_temp.act(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  SELECT set_config('request.jwt.claim.sub', _uid, true); $$;

-- admin: 5 in, 3 to the officer
SELECT pg_temp.act(current_setting('t.admin'));
SET LOCAL ROLE authenticated;
SELECT public.inv_adjust_stock(jsonb_build_object('location_type', 'warehouse', 'location_id', current_setting('t.hq'),
  'reason', 'test opening', 'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty_change', 5))));
SELECT set_config('t.tr', public.inv_transfer_send(jsonb_build_object('request_key', 'zz-test8-tr', 'source_type', 'warehouse',
  'source_id', current_setting('t.hq'), 'destination_type', 'field_officer', 'destination_id', current_setting('t.fo'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 3))))::text, true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.inv_places_i_can_act_for('transfers') p WHERE p.location_type = 'warehouse' AND p.location_id = current_setting('t.hq')::uuid) THEN
    RAISE EXCEPTION 'admin should be able to send from HQ';
  END IF;
  IF (public.inv_dashboard_card()->>'scoped')::boolean THEN RAISE EXCEPTION 'admin card should not be scoped'; END IF;
END $$;
RESET ROLE;

-- officer: receive, start a hand-over; his own stock is in his places list
SELECT pg_temp.act(current_setting('t.fo_uid'));
SET LOCAL ROLE authenticated;
SELECT public.inv_transfer_receive(current_setting('t.tr')::uuid,
  (SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'accepted_qty', 3, 'rejected_qty', 0))
     FROM public.inv_transfer_lines l WHERE l.transfer_id = current_setting('t.tr')::uuid), '');
SELECT public.inv_guard_handover_start(jsonb_build_object('request_key', 'zz-test8-ho', 'guard_id', current_setting('t.guard'),
  'holder_type', 'field_officer', 'holder_id', current_setting('t.fo'),
  'give', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.item'), 'qty', 1))));
DO $$ DECLARE h jsonb; BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.inv_places_i_can_act_for('transfers') p WHERE p.location_type = 'field_officer' AND p.location_id = current_setting('t.fo')::uuid) THEN
    RAISE EXCEPTION 'officer should be able to send his own stock';
  END IF;
  SELECT x INTO h FROM jsonb_array_elements(public.inv_recent_handovers(50)) x WHERE x->>'destination_id' = current_setting('t.guard') LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'officer should see his hand-over'; END IF;
  IF coalesce(h->>'destination_label', '') = '' OR jsonb_array_length(h->'inv_issuance_lines') <> 1 THEN RAISE EXCEPTION 'hand-over row lacks name/lines: %', h; END IF;
END $$;
RESET ROLE;

-- guard: no places, cannot read someone else's holdings, no card
SELECT pg_temp.act(current_setting('t.guard_uid'));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.inv_places_i_can_act_for('transfers')) THEN RAISE EXCEPTION 'guard should have no places'; END IF;
  IF EXISTS (SELECT 1 FROM public.inv_person_holdings(current_setting('t.fo')::uuid)) THEN RAISE EXCEPTION 'guard read officer holdings'; END IF;
  IF jsonb_array_length(public.inv_recent_handovers(50)) > 0 AND public.current_user_module_access('inventory', 'view') IS NOT TRUE THEN
    RAISE EXCEPTION 'guard sees hand-over history';
  END IF;
END $$;
RESET ROLE;

-- admin: officer holdings = 3 (1 still waiting for the guard's code)
SELECT pg_temp.act(current_setting('t.admin'));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT sum(qty) FROM public.inv_person_holdings(current_setting('t.fo')::uuid) WHERE item_id = current_setting('t.item')::uuid) <> 3 THEN
    RAISE EXCEPTION 'officer holdings wrong';
  END IF;
END $$;
RESET ROLE;
"""

run("20261212150700_inv_followups.sql", checks, "Inventory follow-ups (places, history, holdings, scoped card)")
