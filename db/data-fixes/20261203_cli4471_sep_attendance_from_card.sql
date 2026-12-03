-- Applied 03-Dec-2026 (owner: fill CLI4471 Poonawalla Fincorp Diu September attendance from its card).
-- Card: "Poonawalla All Attendance Gujarat Sep 2026.pdf" page 92, Branch Name Diu - 49507 Kishor Bhai (Chauhan Kishorkumar Bhayabhai),
-- Security Guard, P on 4..30-Sep-2026 = 27 days (1-3 Sep blank). Shift taken from the site's contract line.
insert into public.attendance_entries (unit_id, candidate_id, entry_date, code, ot_hours, designation_id, shift_hours, is_reliever)
select u.id, c.id, d::date, 'P', 0, r.designation_id, r.shift_hours, false
from public.units u
join public.client_contracts cc on cc.unit_id=u.id and cc.status='active'
join public.contract_resources r on r.contract_id=cc.id
join public.designations dg on dg.id=r.designation_id and dg.name='Security Guard'
join public.candidates c on c.employee_code='49507'
cross join generate_series('2026-09-04'::date, '2026-09-30'::date, '1 day') d
where u.code='CLI4471'
on conflict do nothing;
