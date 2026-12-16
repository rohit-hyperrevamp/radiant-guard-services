-- Rates by experience (owner 16-Dec, first used by BFSL): a contract may price one post twice —
-- a Regular role (service up to N months, default 12) and an Increment role (service beyond N months).
-- Experience = attendance date − the employee's joining date (candidates.preferred_joining_date).
-- When the contract switch is on, every attendance entry saved on either role is moved to the role of
-- the band the person is in ON THAT DAY, so the sheet, payroll, invoice, finance and dashboard all
-- follow without any engine change (they price by the line's designation). Off = nothing happens.

alter table public.client_contracts
  add column if not exists experience_rates boolean not null default false,
  add column if not exists experience_months integer not null default 12;
alter table public.client_contracts drop constraint if exists client_contracts_experience_months_chk;
alter table public.client_contracts add constraint client_contracts_experience_months_chk check (experience_months between 1 and 600);

alter table public.contract_resources
  add column if not exists experience_band text,
  add column if not exists experience_pair_designation_id uuid references public.designations(id);
alter table public.contract_resources drop constraint if exists contract_resources_experience_band_chk;
alter table public.contract_resources add constraint contract_resources_experience_band_chk check (experience_band is null or experience_band in ('regular','increment'));

comment on column public.client_contracts.experience_rates is 'Rates by experience: attendance moves between each Regular/Increment role pair by the employee''s service (joining date) on the day.';
comment on column public.client_contracts.experience_months is 'Service up to this many months = Regular; beyond = Increment.';
comment on column public.contract_resources.experience_band is 'regular | increment — this role''s band when the contract prices by experience.';
comment on column public.contract_resources.experience_pair_designation_id is 'Designation of the partner role (the other band) in the same contract.';

-- Band for a person on a day: Regular up to and including the day N months after joining, Increment after it.
-- No joining date = Regular (no proven experience).
create or replace function public.experience_band_on(_joined date, _day date, _months integer)
returns text language sql immutable as $$
  select case when _joined is not null and _day > (_joined + make_interval(months => greatest(coalesce(_months, 12), 1)))::date
              then 'increment' else 'regular' end
$$;

create or replace function public.attendance_entries_experience_band()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_contract uuid; v_on boolean; v_months integer;
  v_band text; v_pair uuid; v_want text; v_target uuid; v_joined date; v_today_band text;
  v_line record;
begin
  if new.designation_id is null or new.candidate_id is null or new.unit_id is null or new.entry_date is null then return new; end if;
  if tg_op = 'UPDATE' and new.designation_id is not distinct from old.designation_id and new.unit_id is not distinct from old.unit_id
     and new.entry_date is not distinct from old.entry_date and new.candidate_id is not distinct from old.candidate_id then return new; end if;
  -- Same period contract as enforce_attendance_contract_designation.
  select k.id, k.experience_rates, k.experience_months into v_contract, v_on, v_months from client_contracts k
   where k.unit_id = new.unit_id and k.record_type = 'client' and k.status in ('active','expired') and coalesce(k.is_internal,false) = false
     and new.entry_date between k.start_date and coalesce(k.end_date, date '2999-12-31')
   order by k.start_date desc, (k.status = 'active') desc limit 1;
  if v_contract is null or not coalesce(v_on, false) then return new; end if;
  select r.experience_band, r.experience_pair_designation_id into v_band, v_pair from contract_resources r
   where r.contract_id = v_contract and r.designation_id = new.designation_id and r.experience_band is not null limit 1;
  if v_band is null or v_pair is null then return new; end if;
  select c.preferred_joining_date into v_joined from candidates c where c.id = new.candidate_id;
  v_want := experience_band_on(v_joined, new.entry_date, v_months);
  if v_want = v_band then
    v_target := new.designation_id;
  else
    select r.designation_id into v_target from contract_resources r
     where r.contract_id = v_contract and r.designation_id = v_pair and r.experience_band = v_want limit 1;
    if v_target is null then return new; end if;  -- partner role missing: leave the line as entered
    new.designation_id := v_target;
  end if;
  -- Keep the person's posting line on the band they are in today, so the sheet shows one row per post.
  v_today_band := experience_band_on(v_joined, (now() at time zone 'Asia/Kolkata')::date, v_months);
  if not exists (select 1 from candidate_units cu where cu.candidate_id = new.candidate_id and cu.unit_id = new.unit_id and cu.designation_id = v_target) then
    select cu.* into v_line from candidate_units cu
     where cu.candidate_id = new.candidate_id and cu.unit_id = new.unit_id
       and cu.designation_id in (select r.designation_id from contract_resources r where r.contract_id = v_contract
                                   and r.experience_band is not null and (r.designation_id = v_pair or r.experience_pair_designation_id = v_target))
     order by cu.is_primary desc limit 1;
    if v_line.id is not null and v_want = v_today_band then
      update candidate_units set designation_id = v_target where id = v_line.id;
    elsif v_line.id is not null then
      insert into candidate_units (candidate_id, unit_id, designation_id, shift_hours, is_reliever, is_primary)
      values (new.candidate_id, new.unit_id, v_target, v_line.shift_hours, v_line.is_reliever, false)
      on conflict on constraint candidate_units_line_key do nothing;
    end if;
  end if;
  return new;
end $$;

-- "a00" sorts before every other BEFORE trigger, so posting, contract-role and shift checks see the final role.
drop trigger if exists a00_attendance_experience_band on public.attendance_entries;
create trigger a00_attendance_experience_band before insert or update of designation_id, unit_id, entry_date, candidate_id
  on public.attendance_entries for each row execute function public.attendance_entries_experience_band();

grant execute on function public.experience_band_on(date, date, integer) to authenticated;
revoke execute on function public.attendance_entries_experience_band() from public, anon, authenticated;
