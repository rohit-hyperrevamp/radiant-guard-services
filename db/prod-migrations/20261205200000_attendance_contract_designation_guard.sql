-- Attendance can only be saved on a designation the site's contract has (owner, 05-Dec-2026): a line on any other role would
-- bill 0 on the invoice. Same matching as the invoice engine (designation-match.ts): the exact designation, or exactly one
-- contract role with the same normalised name ("Lady Guard" = "Lady Security Guard", duplicates of one name).
-- Applies to people entering/importing attendance (top-level statement with a signed-in user). Automatic processes (punch sync,
-- daily autofill, cap rebalance - nested triggers or no user) and lines that already have attendance this month keep working,
-- so saved data can still be corrected; non-billable designations (Field Officer, Manager...) and sites without a priced
-- client contract are not checked.
create or replace function public.attendance_designation_norm(p_name text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_name,'')), '[^a-z0-9]+', ' ', 'g'),
         '\msecurity\M', ' ', 'g'), '\mfemale\M', 'lady', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public.enforce_attendance_contract_designation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_contract uuid;
  v_name text;
  v_billable boolean;
  v_code text;
  v_allowed text;
begin
  if new.designation_id is null or pg_trigger_depth() > 1 or auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.designation_id is not distinct from old.designation_id
     and new.unit_id is not distinct from old.unit_id and new.entry_date is not distinct from old.entry_date then return new; end if;
  -- Skip only true staff roles: marked non-billable AND billed on no contract anywhere (a role some contract prices is checked).
  select d.name, coalesce(d.billable, true) or exists (select 1 from contract_resources r where r.designation_id = d.id)
    into v_name, v_billable from designations d where d.id = new.designation_id;
  if not v_billable then return new; end if;
  select k.id into v_contract from client_contracts k
   where k.unit_id = new.unit_id and k.record_type = 'client' and k.status in ('active','expired') and coalesce(k.is_internal,false) = false
     and new.entry_date between k.start_date and coalesce(k.end_date, date '2999-12-31')
   order by k.start_date desc, (k.status = 'active') desc limit 1;
  if v_contract is null or not exists (select 1 from contract_resources r where r.contract_id = v_contract) then return new; end if;
  if exists (select 1 from contract_resources r where r.contract_id = v_contract and r.designation_id = new.designation_id) then return new; end if;
  if (select count(distinct r.designation_id) from contract_resources r join designations d on d.id = r.designation_id
       where r.contract_id = v_contract and attendance_designation_norm(d.name) = attendance_designation_norm(v_name)) = 1 then return new; end if;
  -- An existing line this month (saved before this rule) can still be edited; only a NEW off-contract line is refused.
  if exists (select 1 from attendance_entries e where e.unit_id = new.unit_id and e.candidate_id = new.candidate_id
              and e.designation_id = new.designation_id and e.id is distinct from new.id
              and date_trunc('month', e.entry_date) = date_trunc('month', new.entry_date)) then return new; end if;
  select u.code into v_code from units u where u.id = new.unit_id;
  select string_agg(distinct d.name, ', ' order by d.name) into v_allowed
    from contract_resources r join designations d on d.id = r.designation_id where r.contract_id = v_contract;
  raise exception 'OFF_CONTRACT_ROLE: "%" is not on this site''s contract (%). Use one of: %.', v_name, coalesce(v_code, 'this site'), v_allowed
    using errcode = 'P0001', hint = 'Pick one of the contract roles, or add this role (with its rate) to the contract first.';
end $$;

drop trigger if exists a1_attendance_contract_designation on public.attendance_entries;
create trigger a1_attendance_contract_designation
  before insert or update of designation_id, unit_id, entry_date on public.attendance_entries
  for each row execute function public.enforce_attendance_contract_designation();
