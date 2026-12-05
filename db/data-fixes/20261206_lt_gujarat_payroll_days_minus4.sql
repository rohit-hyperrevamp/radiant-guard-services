-- Owner request 06-Dec-2026: all L&T Finance (Gujarat) sites use "Days Minus Four"
-- for both billing and payroll days. Billing was already DAYS_MINUS_4 on every line;
-- 59 active lines moved payroll FIXED_26 -> DAYS_MINUS_4. Rates untouched.
-- Lines on DAYS_MINUS_4_ALL_P (2) were left as they are (already Days-4, all duties as Present).
-- Backup: backup_lt_gj_days_minus4_20261206 (59 rows).
update contract_resources r
   set payroll_day_base_id = '1bffe4e2-dce4-4f34-be14-9038afcd6e58',   -- payroll DAYS_MINUS_4
       billing_day_base_id = 'da912811-7b87-4517-aba9-42636592b921'    -- billing DAYS_MINUS_4
  from client_contracts c, units u
 where c.id = r.contract_id and u.id = c.unit_id
   and u.name ilike 'L&T%' and u.billing_state ilike 'guj%'
   and (c.status = 'active' or (c.status = 'expired' and c.end_date >= '2026-08-21'))
   and r.payroll_day_base_id is distinct from '50981a67-f10e-47d0-b350-84f699544a4b';
-- Undo: update contract_resources r set payroll_day_base_id = b.payroll_day_base_id,
--   billing_day_base_id = b.billing_day_base_id from backup_lt_gj_days_minus4_20261206 b where b.id = r.id;
