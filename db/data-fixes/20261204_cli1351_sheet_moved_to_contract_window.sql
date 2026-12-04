-- Applied 04-Dec-2026 (owner: "you have to follow the contract ... whatever the contract says, follow that payroll window").
-- CLI1351 BOB Nanded Fata: contract CON15060 window changed 1-30/31 -> 21-20 on 30-Nov (Neeraj Kainth), but the September
-- sheet, payroll run and card had been saved on 10-Oct for 01-30 Sep, so the page kept opening 1-30 Sep.
-- Moved (both draft/open, nothing finalised): attendance_sheets + payroll_runs 01-30 Sep -> 21 Aug - 20 Sep;
-- the card (a 1-30 Sep calendar card) now on 21 Aug - 20 Sep and also attached to 21 Sep - 20 Oct (same file).
-- Attendance entries unchanged (1-20 Sep fall in September's window, 21-30 Sep in October's); regular/cap rule re-run.
-- Backups: backup_cli1351_window_sheets/runs/cards_20261204.
update attendance_sheets set period_start = '2026-08-21', period_end = '2026-09-20'
 where unit_id = 'f3a743fd-9947-4b02-b73c-8d15e808951d' and period_start = '2026-09-01' and period_end = '2026-09-30';
update payroll_runs set period_start = '2026-08-21', period_end = '2026-09-20'
 where unit_id = 'f3a743fd-9947-4b02-b73c-8d15e808951d' and period_start = '2026-09-01' and period_end = '2026-09-30';
