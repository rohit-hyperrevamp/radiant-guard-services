-- "Stock on the way" went to field officers as an inventory notice linking to the Transfers page, which they may not open:
-- the link threw them back to their dashboard. Their own delivery now opens My stock (where the Receive button is) and is
-- never hidden. Other receivers keep the Transfers page. Live function text is patched, nothing else in it changes.
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.inv_transfer_send(jsonb)'::regprocedure);
  IF position('''own_uniform''' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, '(dt, did)), ''inventory_transfers'',', '(dt, did)), CASE WHEN dt = ''field_officer'' THEN ''own_uniform'' ELSE ''inventory_transfers'' END,');
  n := replace(n, '''/admin/inventory/transfers?id='' || t, ''inv_transfer''', 'CASE WHEN dt = ''field_officer'' THEN ''/admin/inventory'' ELSE ''/admin/inventory/transfers?id='' || t END, ''inv_transfer''');
  IF n = d OR position('THEN ''/admin/inventory'' ELSE' IN n) = 0 OR position('''own_uniform''' IN n) = 0 THEN RAISE EXCEPTION 'inv_transfer_send not patched'; END IF;
  EXECUTE n;
END $do$;
