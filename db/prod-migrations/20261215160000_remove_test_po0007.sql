-- Owner 15-Dec: PO-0007 to vendor "Test" (VEN-026) and its Belt price were the owner's test of the new order form. Remove. Backup kept.
BEGIN;
CREATE TABLE public._bak_test_po0007_20261215 AS
  SELECT 'inv_purchase_orders' t, to_jsonb(x) r FROM inv_purchase_orders x WHERE id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b'
  UNION ALL SELECT 'inv_po_lines', to_jsonb(x) FROM inv_po_lines x WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b'
  UNION ALL SELECT 'inv_po_line_prices', to_jsonb(x) FROM inv_po_line_prices x WHERE po_line_id IN (SELECT id FROM inv_po_lines WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b')
  UNION ALL SELECT 'inv_po_money', to_jsonb(x) FROM inv_po_money x WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b'
  UNION ALL SELECT 'inv_po_schedules', to_jsonb(x) FROM inv_po_schedules x WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b'
  UNION ALL SELECT 'inv_vendor_rate_cards', to_jsonb(x) FROM inv_vendor_rate_cards x WHERE vendor_id = '883b6bbe-a8ed-498c-884a-4bebb2f74082'
  UNION ALL SELECT 'inv_vendors', to_jsonb(x) FROM inv_vendors x WHERE id = '883b6bbe-a8ed-498c-884a-4bebb2f74082'
  UNION ALL SELECT 'notifications', to_jsonb(x) FROM notifications x WHERE entity_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b' OR link LIKE '%5c57b940-9a77-41b5-b517-bc7c2c5d025b%';
ALTER TABLE public._bak_test_po0007_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_test_po0007_20261215 FROM anon, authenticated;
DELETE FROM notifications WHERE entity_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b' OR link LIKE '%5c57b940-9a77-41b5-b517-bc7c2c5d025b%';
DELETE FROM inv_po_schedules WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b';
DELETE FROM inv_po_line_prices WHERE po_line_id IN (SELECT id FROM inv_po_lines WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b');
DELETE FROM inv_po_money WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b';
DELETE FROM inv_po_lines WHERE po_id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b';
DELETE FROM inv_purchase_orders WHERE id = '5c57b940-9a77-41b5-b517-bc7c2c5d025b';
DELETE FROM inv_vendor_rate_cards WHERE vendor_id = '883b6bbe-a8ed-498c-884a-4bebb2f74082';
DELETE FROM inv_vendors WHERE id = '883b6bbe-a8ed-498c-884a-4bebb2f74082';
COMMIT;
