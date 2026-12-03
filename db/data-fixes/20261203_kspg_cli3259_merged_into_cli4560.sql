-- Applied 03-Dec-2026 (owner: CLI3259 KSPG Takwe is the old site, CLI4560 the current one - move CLI3259's attendance into CLI4560,
-- updating CLI4560 where the person/day already exists, then make CLI3259 inactive).
-- Scope: September 2026 (both sheets draft). October is NOT merged: CLI4560's October sheet is approved (owner to decide).
-- Merge per person/day: CLI4560 keeps a real code (not A / empty); otherwise it takes CLI3259's code. ED: CLI4560 ends with the
-- larger of the two sites' ED (never summed - same shift entered on both). Person/days only on CLI3259 move across unchanged.
-- Then CLI3259's Sep entries, sheet, draft payroll run are removed; its Sep card moves to CLI4560; contract CON16171 ends
-- 31-Aug-2026 (expired); units.status = inactive. Backups: backup_kspg_cli3259_merge_20261203 (rows as jsonb).
create table if not exists backup_kspg_cli3259_merge_20261203 (tbl text, row_data jsonb, backed_up_at timestamptz default now());
alter table backup_kspg_cli3259_merge_20261203 enable row level security;
revoke all on backup_kspg_cli3259_merge_20261203 from anon, authenticated;

create temp table k_ids as select
  (select id from units where code='CLI3259') old_u, (select id from units where code='CLI4560') new_u;

insert into backup_kspg_cli3259_merge_20261203(tbl,row_data)
  select 'attendance_entries', to_jsonb(e) from attendance_entries e, k_ids k
  where e.unit_id in (k.old_u,k.new_u) and e.entry_date between '2026-09-01' and '2026-09-30';

-- per person/day summaries
create temp table k_old as
  select e.candidate_id, e.entry_date,
    (array_agg(e.code order by case e.code when 'P' then 1 when 'PH' then 2 when 'WO' then 3 when 'W' then 4 else 5 end) filter (where e.code is not null and e.code<>'A'))[1] code,
    coalesce(sum(e.ot_hours),0) ot
  from attendance_entries e, k_ids k where e.unit_id=k.old_u and e.entry_date between '2026-09-01' and '2026-09-30'
  group by 1,2;
create temp table k_new as
  select e.candidate_id, e.entry_date,
    bool_or(e.code is not null and e.code<>'A') has_real,
    coalesce(sum(e.ot_hours),0) ot,
    (array_agg(e.id order by (e.code is null), e.is_reliever, e.created_at))[1] target_id
  from attendance_entries e, k_ids k where e.unit_id=k.new_u and e.entry_date between '2026-09-01' and '2026-09-30'
  group by 1,2;

create temp table k_stats as select
  (select count(*) from k_old o join k_new n using (candidate_id, entry_date) where not n.has_real and o.code is not null) code_updates,
  (select count(*) from k_old o join k_new n using (candidate_id, entry_date) where o.ot > n.ot) ed_updates,
  (select count(*) from k_old o where not exists (select 1 from k_new n where n.candidate_id=o.candidate_id and n.entry_date=o.entry_date)) moved_person_days;

-- 1) update existing CLI4560 rows
update attendance_entries t set
  code = case when not n.has_real and o.code is not null then o.code else t.code end,
  ot_hours = case when o.ot > n.ot then coalesce(t.ot_hours,0) + (o.ot - n.ot) else t.ot_hours end,
  updated_at = now()
from k_old o join k_new n using (candidate_id, entry_date)
where t.id = n.target_id and ((not n.has_real and o.code is not null) or o.ot > n.ot);

-- 2) move person/days that exist only on CLI3259 (all their rows, unit changed)
update attendance_entries e set unit_id = k.new_u, updated_at = now()
from k_ids k
where e.unit_id = k.old_u and e.entry_date between '2026-09-01' and '2026-09-30'
  and not exists (select 1 from attendance_entries x where x.unit_id=k.new_u and x.candidate_id=e.candidate_id and x.entry_date=e.entry_date);

-- 3) remove what is left on CLI3259 for September (already merged above)
delete from attendance_entries e using k_ids k where e.unit_id=k.old_u and e.entry_date between '2026-09-01' and '2026-09-30';

-- 4) CLI3259 September sheet / draft payroll run, card, contract, status
insert into backup_kspg_cli3259_merge_20261203(tbl,row_data) select 'attendance_sheets', to_jsonb(s) from attendance_sheets s, k_ids k where s.unit_id=k.old_u;
insert into backup_kspg_cli3259_merge_20261203(tbl,row_data) select 'payroll_runs', to_jsonb(p) from payroll_runs p, k_ids k where p.unit_id=k.old_u;
insert into backup_kspg_cli3259_merge_20261203(tbl,row_data) select 'attendance_card_copies', to_jsonb(c) from attendance_card_copies c, k_ids k where c.unit_id=k.old_u;
insert into backup_kspg_cli3259_merge_20261203(tbl,row_data) select 'client_contracts', to_jsonb(c) from client_contracts c, k_ids k where c.unit_id=k.old_u and c.status='active';
insert into backup_kspg_cli3259_merge_20261203(tbl,row_data) select 'units', to_jsonb(u) from units u, k_ids k where u.id=k.old_u;
delete from payroll_runs p using k_ids k where p.unit_id=k.old_u and p.status='draft' and p.period_start='2026-09-01';
delete from attendance_sheets s using k_ids k where s.unit_id=k.old_u and s.period_start='2026-09-01';
update attendance_card_copies c set unit_id=k.new_u from k_ids k where c.unit_id=k.old_u and c.period_start='2026-09-01' and c.period_end='2026-09-30';
update client_contracts c set end_date='2026-08-31', expiry_date='2026-08-31', status='expired', updated_at=now() from k_ids k where c.unit_id=k.old_u and c.status='active';
update units u set status='inactive', updated_at=now() from k_ids k where u.id=k.old_u;
select nextval('public.charter_units_gen_seq');
