-- Applied 03-Dec-2026 (owner: 55 Bank of Baroda sites -- "if there is any redundancy, remove them completely for September; they are
-- inactive and must not be visible in September"). Every listed site has a duplicate site for the same branch (CLI45xx-47xx).
-- Check before removal: 14 sites had no September worked days; 26 had every September worked day also on the duplicate; 14 had
-- the same days on the duplicate except 1-4 worked weekly-off/holiday days that the duplicate records as WO/PH; CLI2829 Taleigao's
-- duplicate CLI4584 held none of guard 49494's 26 days -> those entries are MOVED to CLI4584 instead of deleted.
-- For all 55 originals: September attendance entries, sheets, payroll runs, role choices / pins and cached totals removed;
-- September cards moved to the duplicate when it had none, else removed; active contracts ended 31-Aug-2026 (status expired;
-- a contract starting after 31-Aug set inactive) so the sites are not listed from September on (contract-coverage rule).
-- Full backup: backup_bob_redundant_sep_20261203 (tbl, row_data jsonb).
begin;
create temp table pairs(orig text, twin text) on commit drop;
insert into pairs values
  ('CLI1022','CLI4633'),
  ('CLI1035','CLI4624'),
  ('CLI1036','CLI4623'),
  ('CLI2655','CLI4737'),
  ('CLI2656','CLI4736'),
  ('CLI2657','CLI4735'),
  ('CLI2658','CLI4734'),
  ('CLI2659','CLI4733'),
  ('CLI2660','CLI4732'),
  ('CLI2661','CLI4731'),
  ('CLI2662','CLI4730'),
  ('CLI2663','CLI4729'),
  ('CLI2665','CLI4728'),
  ('CLI2666','CLI4727'),
  ('CLI2668','CLI4725'),
  ('CLI2676','CLI4718'),
  ('CLI2677','CLI4717'),
  ('CLI2678','CLI4716'),
  ('CLI2679','CLI4715'),
  ('CLI2680','CLI4714'),
  ('CLI2681','CLI4713'),
  ('CLI2682','CLI4712'),
  ('CLI2683','CLI4711'),
  ('CLI2701','CLI4696'),
  ('CLI2702','CLI4695'),
  ('CLI2703','CLI4694'),
  ('CLI2704','CLI4693'),
  ('CLI2705','CLI4692'),
  ('CLI2706','CLI4691'),
  ('CLI2707','CLI4690'),
  ('CLI2714','CLI4604'),
  ('CLI2822','CLI4591'),
  ('CLI2823','CLI4569'),
  ('CLI2825','CLI4588'),
  ('CLI2827','CLI4586'),
  ('CLI2829','CLI4584'),
  ('CLI2830','CLI4689'),
  ('CLI2831','CLI4688'),
  ('CLI2833','CLI4687'),
  ('CLI2834','CLI4686'),
  ('CLI2835','CLI4685'),
  ('CLI3031','CLI4684'),
  ('CLI3098','CLI4683'),
  ('CLI3297','CLI4682'),
  ('CLI3422','CLI4681'),
  ('CLI3783','CLI4680'),
  ('CLI3828','CLI4670'),
  ('CLI3873','CLI4578'),
  ('CLI3874','CLI4577'),
  ('CLI3875','CLI4576'),
  ('CLI3876','CLI4575'),
  ('CLI4016','CLI4663'),
  ('CLI4119','CLI4662'),
  ('CLI4389','CLI4661'),
  ('CLI4473','CLI4660');
create temp table pu on commit drop as
  select p.orig, p.twin, uo.id orig_id, ut.id twin_id from pairs p join public.units uo on uo.code=p.orig join public.units ut on ut.code=p.twin;
do $$ begin if (select count(*) from pu) <> 55 then raise exception 'expected 55 site pairs, got %', (select count(*) from pu); end if; end $$;

create table backup_bob_redundant_sep_20261203 as
  select 'attendance_entries' tbl, to_jsonb(e) row_data from public.attendance_entries e where e.unit_id in (select orig_id from pu) and e.entry_date between '2026-09-01' and '2026-09-30'
  union all select 'attendance_sheets', to_jsonb(s) from public.attendance_sheets s where s.unit_id in (select orig_id from pu) and s.period_end between '2026-09-01' and '2026-10-10'
  union all select 'payroll_runs', to_jsonb(r) from public.payroll_runs r where r.unit_id in (select orig_id from pu) and r.period_end between '2026-09-01' and '2026-10-10'
  union all select 'attendance_card_copies', to_jsonb(c) from public.attendance_card_copies c where c.unit_id in (select orig_id from pu) and c.period_end between '2026-09-01' and '2026-10-10'
  union all select 'attendance_role_choices', to_jsonb(a) from public.attendance_role_choices a where a.unit_id in (select orig_id from pu) and a.month='2026-09-01'
  union all select 'attendance_primary_pins', to_jsonb(p) from public.attendance_primary_pins p where p.unit_id in (select orig_id from pu) and p.month='2026-09-01'
  union all select 'finance_period_totals', to_jsonb(f) from public.finance_period_totals f where f.unit_id in (select orig_id from pu) and f.period_end between '2026-09-01' and '2026-10-10'
  union all select 'client_contracts', to_jsonb(cc) from public.client_contracts cc where cc.unit_id in (select orig_id from pu) and cc.status='active';
alter table backup_bob_redundant_sep_20261203 enable row level security;
revoke all on backup_bob_redundant_sep_20261203 from anon, authenticated;

-- 1) CLI2829 Taleigao: move September entries to its duplicate (CLI4584 had none)
update public.attendance_entries e set unit_id=pu.twin_id, updated_at=now()
  from pu where pu.orig='CLI2829' and e.unit_id=pu.orig_id and e.entry_date between '2026-09-01' and '2026-09-30';
-- 2) remove remaining September entries on the originals
delete from public.attendance_entries e using pu where e.unit_id=pu.orig_id and e.entry_date between '2026-09-01' and '2026-09-30';
-- 3) cards: move to the duplicate when it has none for September, else remove
update public.attendance_card_copies c set unit_id=pu.twin_id
  from pu where c.unit_id=pu.orig_id and c.period_end between '2026-09-01' and '2026-10-10'
    and not exists (select 1 from public.attendance_card_copies t where t.unit_id=pu.twin_id and t.period_end between '2026-09-01' and '2026-10-10');
delete from public.attendance_card_copies c using pu where c.unit_id=pu.orig_id and c.period_end between '2026-09-01' and '2026-10-10';
-- 4) September sheets, payroll runs, choices, pins, cached totals on the originals
delete from public.payroll_runs r using pu where r.unit_id=pu.orig_id and r.period_end between '2026-09-01' and '2026-10-10';
delete from public.attendance_sheets s using pu where s.unit_id=pu.orig_id and s.period_end between '2026-09-01' and '2026-10-10';
delete from public.attendance_role_choices a using pu where a.unit_id=pu.orig_id and a.month='2026-09-01';
delete from public.attendance_primary_pins p using pu where p.unit_id=pu.orig_id and p.month='2026-09-01';
delete from public.finance_period_totals f using pu where f.unit_id=pu.orig_id and f.period_end between '2026-09-01' and '2026-10-10';
-- 5) contracts end 31-Aug-2026
update public.client_contracts cc set end_date='2026-08-31', expiry_date='2026-08-31', status='expired', updated_at=now()
  where cc.unit_id in (select orig_id from pu) and cc.status='active' and cc.start_date <= '2026-08-31';
update public.client_contracts cc set status='inactive', updated_at=now()
  where cc.unit_id in (select orig_id from pu) and cc.status='active' and cc.start_date > '2026-08-31';
select nextval('public.charter_units_gen_seq');
commit;
