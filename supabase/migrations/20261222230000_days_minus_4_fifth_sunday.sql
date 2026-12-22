-- Applied 22-Dec on the live database (data part run once from the operations script; recorded here).
-- L&T December (21-Nov-2026 →): owner 22-Dec — "Days Minus Four — 5th Sunday as P", applied as a dated rate
-- from 21-Nov-2026 on every L&T role on the Sunday top-up choice; earlier months keep Fixed 26 — Sunday top-up.
insert into public.payroll_day_bases (name, code, method, fixed_days, weekly_off_top_up, caps_present, is_default, enabled, sort_order, description)
select 'Days Minus Four — 5th Sunday as P', 'DAYS_MINUS_4_SUNDAY_TOPUP', 'actual_minus_days', 4, true, false, false, true, 4,
  'Days of the period minus 4 (30 → 26, 31 → 27). In a period with 5 Sundays one Sunday is credited as P to the guard who covered that week (tie: regular; a reliever''s is Extra Duty). Present above that is Extra Duty (OT); OT marked stays OT.'
where not exists (select 1 from public.payroll_day_bases where code='DAYS_MINUS_4_SUNDAY_TOPUP');
insert into public.billing_day_bases (name, code, method, fixed_days, weekly_off_top_up, is_default, enabled, sort_order, description)
select 'Days Minus Four — 5th Sunday as P', 'DAYS_MINUS_4_SUNDAY_TOPUP', 'actual_minus_days', 4, true, false, true, 4,
  'Days of the period minus 4 (30 → 26, 31 → 27). In a period with 5 Sundays one Sunday is credited as P (billed). Present above that is billed as Extra Duty (OT).'
where not exists (select 1 from public.billing_day_bases where code='DAYS_MINUS_4_SUNDAY_TOPUP');

create temp table src on commit drop as
-- Then every active L&T role on FIXED_26_SUNDAY_TOPUP got an approved rate revision from 2026-11-21: an exact copy of the rate in force
-- with the days choice switched to DAYS_MINUS_4_SUNDAY_TOPUP (377 roles; list in _ltz_dec_minus4_revs_20261222). Earlier months unchanged.
