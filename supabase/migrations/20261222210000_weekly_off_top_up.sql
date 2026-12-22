-- "Fixed 26 — Sunday top-up" (owner 22-Dec, L&T first; any client by picking it in Resources).
-- A role's month is worth 26 duties per post. When the period has fewer working days (days − Sundays),
-- Sundays fill the gap — credit to whoever covered that week (tie → regular; reliever's credit is
-- Extra Duty). The credit is worked out in the app engines (src/lib/weekly-off-top-up.ts) and added to
-- payroll / invoice / sheet totals; the muster is never changed. Regular duty stays limited to 26.
ALTER TABLE public.payroll_day_bases ADD COLUMN IF NOT EXISTS weekly_off_top_up boolean NOT NULL DEFAULT false;
ALTER TABLE public.billing_day_bases ADD COLUMN IF NOT EXISTS weekly_off_top_up boolean NOT NULL DEFAULT false;

INSERT INTO public.payroll_day_bases (name, code, method, fixed_days, caps_present, enabled, is_default, sort_order, description, weekly_off_top_up)
SELECT 'Fixed 26 Days — Sunday top-up', 'FIXED_26_SUNDAY_TOPUP', 'fixed_days', 26, true, true, false, 3,
       'Salary divided by 26. In a month with fewer than 26 working days (days minus Sundays), Sundays are credited up to 26 — to the guard who covered that week (tie: regular). A reliever''s credited Sunday is Extra Duty. Regular duty never goes above 26.',
       true
WHERE NOT EXISTS (SELECT 1 FROM public.payroll_day_bases WHERE code = 'FIXED_26_SUNDAY_TOPUP');

INSERT INTO public.billing_day_bases (name, code, method, fixed_days, enabled, is_default, sort_order, description, weekly_off_top_up)
SELECT 'Fixed 26 Days — Sunday top-up', 'FIXED_26_SUNDAY_TOPUP', 'fixed_days', 26, true, false, 3,
       'Billed on 26 duties. In a month with fewer than 26 working days (days minus Sundays), Sundays are credited up to 26 — to the guard who covered that week (tie: regular). A reliever''s credited Sunday is billed as Extra Duty.',
       true
WHERE NOT EXISTS (SELECT 1 FROM public.billing_day_bases WHERE code = 'FIXED_26_SUNDAY_TOPUP');
