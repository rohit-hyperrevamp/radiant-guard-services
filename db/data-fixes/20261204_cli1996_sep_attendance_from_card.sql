-- Applied 04-Dec-2026 (owner: fill CLI1996 J K Solutions (Ashtikala) September 2026 attendance from the attached sheet).
-- Card (Ashtikala farm jk solution September 26.xlsx): 15517 Kapale Mahendra Vasantrao, 15452 Mahesh Sudhakar Mahadik,
-- 38266 Ramadhari Dehariya - each P on 1..30 Sep, Total Days 30, sheet total 90. The site had no September entries before.
insert into attendance_entries (unit_id, candidate_id, entry_date, code, ot_hours, designation_id, shift_hours, is_reliever)
select 'f038e2fd-105d-4e69-be01-eaa59dbdc240', c.id, d::date, 'P', 0, 'aad77ba7-98d2-44cb-a0f1-b598eed740f4', 8, false
  from candidates c, generate_series('2026-09-01'::date, '2026-09-30'::date, interval '1 day') d
 where c.employee_code in ('15517', '15452', '38266');
