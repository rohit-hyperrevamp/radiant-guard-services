-- Applied 03-Dec-2026 (owner: add Ashish Ballal's day on the CLI4481 Piramal House card; he was inactive - make him active by changing his dates).
-- 36938 Ashish Ashok Ballal (inactive since 01-Mar-2025, Pages import) reactivated through quick_reactivate_attendance_employee
-- (run as Super Admin: start 08-Sep-2026, no end date; previous status/dates kept in onboarding_details.reactivation_history),
-- then his card day entered: 08-Sep-2026 P, Security Guard, CLI4481. Card total now 179.
select public.quick_reactivate_attendance_employee('90df2db3-e07b-4dce-bb13-f2ead25af5a2', '2026-09-08', null);
insert into public.attendance_entries (unit_id, candidate_id, entry_date, code, ot_hours, designation_id, shift_hours, is_reliever)
values ((select id from public.units where code='CLI4481'), '90df2db3-e07b-4dce-bb13-f2ead25af5a2', '2026-09-08', 'P', 0, 'aad77ba7-98d2-44cb-a0f1-b598eed740f4', 8, false)
on conflict do nothing;
