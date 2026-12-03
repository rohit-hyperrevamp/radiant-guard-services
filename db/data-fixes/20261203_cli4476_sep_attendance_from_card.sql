-- Applied 03-Dec-2026 (owner: enter CLI4476 Gurukrupa Motors attendance from the card attached to its sheet).
-- Card CLI4476.pdf (Gurukrupa Motors Pvt Ltd, Sep-2026, signed 05-10-26): 49453 Ranjit Patil and 49452 Shankar Lokhande
-- each A on 1-13 Sep and P on 14-30 Sep = 17 days each, total 34. Sheet 01..30-Sep-2026 was empty (draft).
begin;
insert into public.attendance_entries (unit_id, candidate_id, entry_date, code, ot_hours, designation_id, shift_hours, is_reliever)
select u.id, c.id, d::date, case when d::date >= '2026-09-14' then 'P' else 'A' end, 0,
       'aad77ba7-98d2-44cb-a0f1-b598eed740f4', 8, false
from public.units u, public.candidates c, generate_series('2026-09-01'::date, '2026-09-30'::date, '1 day') d
where u.code='CLI4476' and c.employee_code in ('49452','49453')
on conflict do nothing;
commit;
