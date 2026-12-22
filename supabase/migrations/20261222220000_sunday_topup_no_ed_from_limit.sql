-- Fixed 26 — Sunday top-up (owner 22-Dec): a day worked above 26 is neither paid nor billed. The
-- database must therefore not turn it into Extra Duty (the Present-limit rebalance would, and ED is
-- paid and billed). The muster keeps the real P; the engines leave the duty out and show it as
-- "not counted" (src/lib/weekly-off-top-up.ts dropAboveFixedDays).
UPDATE public.payroll_day_bases SET caps_present = false WHERE code = 'FIXED_26_SUNDAY_TOPUP';
