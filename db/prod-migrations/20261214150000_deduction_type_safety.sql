-- Deduction Types: payroll finds statutory/common deductions by code, so those codes
-- (and the code of any type already used) cannot change; usage counts for the page.
create or replace function public.deduction_type_system_codes()
returns text[] language sql immutable as $$
  select array['epf_employee','esi_employee','professional_tax','lwf_employee','welfare_fund',
               'uniform','gpaip','recruitment_fee','salary_advance','general_deduction','miscellaneous']
$$;

create or replace function public.enforce_deduction_type_code()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.code is distinct from old.code then
    if old.code = any(public.deduction_type_system_codes()) then
      raise exception 'The code "%" is used by payroll and cannot be changed. You can still rename the type.', old.code;
    end if;
    if exists (select 1 from public.deductions d where d.deduction_type_id = old.id) then
      raise exception 'This type is already used on deductions, so its code cannot change. You can still rename it.';
    end if;
  end if;
  if tg_op = 'DELETE' then
    if old.code = any(public.deduction_type_system_codes()) then
      raise exception '"%" is used by payroll and cannot be deleted. Switch it off instead.', old.name;
    end if;
    if exists (select 1 from public.deductions d where d.deduction_type_id = old.id) then
      raise exception '"%" is used on existing deductions and cannot be deleted. Switch it off instead — old deductions keep it.', old.name;
    end if;
    return old;
  end if;
  return new;
end $$;

drop trigger if exists a0_deduction_type_code on public.deduction_types;
create trigger a0_deduction_type_code before update or delete on public.deduction_types
  for each row execute function public.enforce_deduction_type_code();

create or replace function public.deduction_type_usage()
returns table(deduction_type_id uuid, uses bigint)
language sql stable security definer set search_path = public as $$
  select d.deduction_type_id, count(*) from public.deductions d
  where public.current_user_is_backoffice()
  group by 1
$$;
revoke all on function public.deduction_type_usage() from public, anon;
grant execute on function public.deduction_type_usage() to authenticated;
