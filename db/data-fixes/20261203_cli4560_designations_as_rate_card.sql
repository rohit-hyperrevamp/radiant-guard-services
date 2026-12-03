-- Applied 03-Dec-2026 (owner: update CLI4560 KSPG Takwe designations to match the Revised Rate card wef 17-09-2026).
-- Site-level relabel only: Driver -> Driver Cum Guard, Receptionist -> Lady Guard Cum Receptionist, Security Supervisor -> Supervisor
-- (Head Guard unchanged; card "Guard" = master designation Security Guard, unchanged). Changed on contract CON16248 lines,
-- this site's attendance lines (Sep + Oct 2026) and this site's postings. Rates/amounts untouched; employees' own designation
-- (approval-controlled field) untouched. Backup: backup_cli4560_desig_20261203 (tbl, id, old designation).
create temp table k_map(old_id uuid, new_id uuid) on commit drop;
insert into k_map values
  ('832f2593-3724-475d-9228-520492bd9688','b63c5e60-5247-4de2-801b-bf9c8d5bfa81'),  -- Driver -> Driver Cum Guard
  ('00035afb-e12e-4026-9ab5-062f5794896c','e2664ce6-52e1-48a8-99b1-921ab50232ea'),  -- Receptionist -> Lady Guard Cum Receptionist
  ('69a7aaf2-57fa-4ade-a2f6-12a4e69abaf4','692f44b9-f1d8-4c16-95da-cc79331f4867');  -- Security Supervisor -> Supervisor
create table backup_cli4560_desig_20261203 as
  select 'contract_resources' tbl, r.id, r.designation_id old_designation_id, now() backed_up_at
    from contract_resources r join client_contracts cc on cc.id=r.contract_id and cc.status='active'
    where cc.unit_id=(select id from units where code='CLI4560') and r.designation_id in (select old_id from k_map)
  union all select 'attendance_entries', e.id, e.designation_id, now() from attendance_entries e
    where e.unit_id=(select id from units where code='CLI4560') and e.designation_id in (select old_id from k_map)
  union all select 'candidate_units', cu.id, cu.designation_id, now() from candidate_units cu
    where cu.unit_id=(select id from units where code='CLI4560') and cu.designation_id in (select old_id from k_map);
alter table backup_cli4560_desig_20261203 enable row level security;
revoke all on backup_cli4560_desig_20261203 from anon, authenticated;
update contract_resources r set designation_id=m.new_id, updated_at=now() from k_map m, backup_cli4560_desig_20261203 b where b.tbl='contract_resources' and b.id=r.id and m.old_id=r.designation_id;
update attendance_entries e set designation_id=m.new_id, updated_at=now() from k_map m, backup_cli4560_desig_20261203 b where b.tbl='attendance_entries' and b.id=e.id and m.old_id=e.designation_id;
update candidate_units cu set designation_id=m.new_id from k_map m, backup_cli4560_desig_20261203 b where b.tbl='candidate_units' and b.id=cu.id and m.old_id=cu.designation_id;
select nextval('public.charter_units_gen_seq');
