-- Applied 04-Dec-2026 (owner, explicit: "CLI 2982 review this particular contract, and I want you to replicate that contract,
-- the rate structure for these two client as well ... 4468 and 3126. So match it properly.")
-- Source: CLI2982 BFL Warangal Subedari, active contract CON14588 (1 x Security Guard, 8h).
-- Copied every rate field of its contract_resources line onto CLI4468 CON16236 and CLI3126 CON16237 (each one line):
--   components (Basic 4250, DA 9483.75, Uniform Allowances 200 -> gross 13933.75), deductions (PF, ESIC, PT Telangana),
--   employer contributions (PF, ESIC, Leave with Wages, Bonus, Reliever Charges, Management Fee 658), payroll day base
--   Days Minus Four, billing day base Actual Days in Month, rounding and OT settings.
-- Contract headers already matched (payroll window 21-20, IGST, exact day rate, billing/service type) and were not touched.
-- Previous lines (gross 22146.60 with HRA, Four HRA, Paid Holiday, Washing): backup_cli4468_cli3126_rate_as_cli2982_20261204.
update contract_resources t set components = s.components, gross = s.gross, deductions = s.deductions,
       employer_contributions = s.employer_contributions, benefits = s.benefits, payroll_day_base_id = s.payroll_day_base_id,
       billing_day_base_id = s.billing_day_base_id, round_off_final = s.round_off_final, round_off_totals = s.round_off_totals,
       ot_multiplier = s.ot_multiplier, ot_basis = s.ot_basis, shift_hours = s.shift_hours, invoice_present_cap = s.invoice_present_cap
  from contract_resources s join client_contracts sc on sc.id = s.contract_id and sc.contract_code = 'CON14588',
       client_contracts tc
 where tc.id = t.contract_id and tc.contract_code in ('CON16236', 'CON16237');
