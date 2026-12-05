-- Owner request 06-Dec-2026: L&T Finance (Gujarat) contracts bill Extra Duty on its own
-- invoice (contract option 3 "Separate Extra Duty invoice"). The L&T organisation split
-- already routes ED + reliever to part "OT+Reliever" (part2), so ED lands there.
-- 36 contracts changed (35 active + 1 expired covering Sep-2026); 2 were already set.
-- Backup: backup_lt_gj_ed_mode_20261206.
update client_contracts c set invoice_ed_mode = 'separate_invoice'
  from units u
 where u.id = c.unit_id and u.name ilike 'L&T%' and u.billing_state ilike 'guj%'
   and (c.status = 'active' or (c.status = 'expired' and c.end_date >= '2026-08-21'))
   and c.invoice_ed_mode is distinct from 'separate_invoice';
-- Undo: update client_contracts c set invoice_ed_mode = b.invoice_ed_mode
--   from backup_lt_gj_ed_mode_20261206 b where b.id = c.id;
