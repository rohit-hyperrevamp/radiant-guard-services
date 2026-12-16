-- Temporary "Blank — to be sorted" payroll window (owner 16-Dec, December only): every ACTIVE
-- client contract and its site move here so the owner can sort clients into their real windows
-- from lists. Days = calendar month so periods still resolve. Expired/inactive contracts keep their
-- windows (history). Original windows are kept in the backups; remove the window when sorted.
create table if not exists _bak_blank_window_contracts_20261216 as
  select id, unit_id, payroll_window_id from client_contracts where status = 'active' and coalesce(record_type,'client') = 'client';
create table if not exists _bak_blank_window_units_20261216 as
  select u.id, u.mapping_payroll_window_id from units u where u.id in (select unit_id from _bak_blank_window_contracts_20261216);
alter table _bak_blank_window_contracts_20261216 enable row level security;
alter table _bak_blank_window_units_20261216 enable row level security;
revoke all on _bak_blank_window_contracts_20261216, _bak_blank_window_units_20261216 from anon, authenticated;

insert into payroll_windows (id, label, window_start_day, window_end_day, processing_day, enabled)
values ('b1a40000-0000-4000-8000-000000000000', 'Blank — to be sorted', 1, 31, (select processing_day from payroll_windows where id = '9676d05d-fbb3-4d9a-bdca-b4b9ac65db0c'), true)
on conflict (id) do update set enabled = true;

do $$ begin
  set local session_replication_role = replica; -- window id only: no contract/attendance triggers re-run
  update client_contracts set payroll_window_id = 'b1a40000-0000-4000-8000-000000000000'
   where id in (select id from _bak_blank_window_contracts_20261216);
  update units set mapping_payroll_window_id = 'b1a40000-0000-4000-8000-000000000000'
   where id in (select id from _bak_blank_window_units_20261216);
end $$;
