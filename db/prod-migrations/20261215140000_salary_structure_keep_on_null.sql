-- Screens opened before 15-Dec did not load salary_structure and wrote NULL back on save,
-- wiping a role's salary structure. A NULL over an existing structure is ignored; a
-- deliberate "no salary structure" is written as '{}' by the current editor.
create or replace function public.salary_structure_keep_on_null()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.salary_structure is null and old.salary_structure is not null then
    new.salary_structure := old.salary_structure;
  end if;
  return new;
end $$;

drop trigger if exists a00_salary_structure_keep_on_null on public.contract_resources;
create trigger a00_salary_structure_keep_on_null before update on public.contract_resources
  for each row execute function public.salary_structure_keep_on_null();
drop trigger if exists a00_salary_structure_keep_on_null on public.contract_rate_revisions;
create trigger a00_salary_structure_keep_on_null before update on public.contract_rate_revisions
  for each row execute function public.salary_structure_keep_on_null();
revoke execute on function public.salary_structure_keep_on_null() from anon, authenticated;
