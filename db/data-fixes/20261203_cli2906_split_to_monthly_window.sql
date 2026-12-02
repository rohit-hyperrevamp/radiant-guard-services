-- Applied 03-Dec-2026 (owner: move CLI2906 Bajel Projects Tadipatri to the 1-to-30/31 payroll window).
-- The contract window changed 26-25 -> 1-30/31 on 04-Nov; an automatic update then stretched the open sheet 26-Aug..25-Sep
-- to 26-Aug..30-Sep (36 days), so August days were counted in September (e.g. 36968: 6 + 26 = 32 P).
-- Last paid period under the old window: 26-Jul..25-Aug-2026 (payslip archive). Now:
--   September sheet / payroll run / card: 01-Sep..30-Sep
--   August transition sheet / payroll run / card: 26-Aug..31-Aug (the days not yet paid)
-- No attendance rows are deleted or moved; only the period records. Stale cached totals for 26-Aug..30-Sep removed.
-- Backup (rows as JSON): backup_cli2906_window_split_20261203.
begin;
create table backup_cli2906_window_split_20261203 as
  select 'attendance_sheets' tbl, to_jsonb(s) row_data from public.attendance_sheets s where s.id='86c5ffd9-e43e-4362-93a5-4b8ccfa6d582'
  union all select 'payroll_runs', to_jsonb(p) from public.payroll_runs p where p.id='95cf4928-5a38-4a70-8308-f8d8830e98ae'
  union all select 'attendance_card_copies', to_jsonb(c) from public.attendance_card_copies c where c.id='90790a76-e16a-4522-a1e9-68fd24f6f155'
  union all select 'finance_period_totals', to_jsonb(f) from public.finance_period_totals f where f.unit_id='1dc198d3-aa84-46eb-979b-4997c37288a2' and f.period_start='2026-08-26' and f.period_end='2026-09-30';
alter table backup_cli2906_window_split_20261203 enable row level security;
revoke all on backup_cli2906_window_split_20261203 from anon, authenticated;

update public.attendance_sheets set period_start='2026-09-01', updated_at=now() where id='86c5ffd9-e43e-4362-93a5-4b8ccfa6d582';
insert into public.attendance_sheets (unit_id, period_start, period_end, status)
  values ('1dc198d3-aa84-46eb-979b-4997c37288a2', '2026-08-26', '2026-08-31', 'draft');

update public.payroll_runs set period_start='2026-09-01', updated_at=now() where id='95cf4928-5a38-4a70-8308-f8d8830e98ae';
insert into public.payroll_runs (unit_id, period_start, period_end, status, payroll_status, invoice_status)
  values ('1dc198d3-aa84-46eb-979b-4997c37288a2', '2026-08-26', '2026-08-31', 'draft', 'open', 'open')
  on conflict (unit_id, period_start, period_end) do nothing; -- the sheet insert already creates the run

update public.attendance_card_copies set period_start='2026-09-01' where id='90790a76-e16a-4522-a1e9-68fd24f6f155';
insert into public.attendance_card_copies (unit_id, period_start, period_end, storage_path, file_name, sources, check_summary)
  select unit_id, '2026-08-26', '2026-08-31', storage_path, file_name, sources,
         '{"note":"Same card as the September sheet; it covers 26-Aug..30-Sep (split 03-Dec-2026 when the site moved to the 1-30/31 window)"}'::jsonb
  from public.attendance_card_copies where id='90790a76-e16a-4522-a1e9-68fd24f6f155';

delete from public.finance_period_totals where unit_id='1dc198d3-aa84-46eb-979b-4997c37288a2' and period_start='2026-08-26' and period_end='2026-09-30';

select public.apply_guard_attendance_rules(c, '2026-08-01', '2026-09-30')
  from (select distinct candidate_id c from public.attendance_entries where unit_id='1dc198d3-aa84-46eb-979b-4997c37288a2' and entry_date between '2026-08-26' and '2026-09-30') x;
commit;
