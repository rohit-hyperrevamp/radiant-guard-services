-- One name per master item: Cost Components, Allowances and Deduction Types refuse a new (or renamed)
-- item whose name matches another one apart from spacing, case, dashes or "ESI" vs "ESIC" — the
-- duplicates that split compliance heads ("EE ESI 0.75%" vs "EE ESIC 0.75%"). Existing rows are
-- unchanged; the check runs only when a name is created or changed.

create or replace function public.master_name_key(_name text)
returns text language sql immutable as $$
  select regexp_replace(
           regexp_replace(lower(translate(coalesce(_name, ''), '−–—₹', '---')), '\mesi\M', 'esic', 'g'),
           '[^a-z0-9%.]+', '', 'g')
$$;

create or replace function public.enforce_master_name_unique()
returns trigger language plpgsql set search_path = public as $$
declare other text;
begin
  if tg_op = 'UPDATE' and public.master_name_key(new.name) = public.master_name_key(old.name) then
    return new;
  end if;
  if btrim(coalesce(new.name, '')) = '' then
    raise exception 'Give the item a name.';
  end if;
  execute format('select name from public.%I where id <> $1 and public.master_name_key(name) = public.master_name_key($2) limit 1', tg_table_name)
    into other using new.id, new.name;
  if other is not null then
    raise exception 'An item called "%" already exists. Use that one, or give this item a name that says how it is different.', other
      using errcode = 'unique_violation';
  end if;
  return new;
end $$;

drop trigger if exists a0_master_name_unique on public.cost_components;
create trigger a0_master_name_unique before insert or update of name on public.cost_components
  for each row execute function public.enforce_master_name_unique();
drop trigger if exists a0_master_name_unique on public.allowance_types;
create trigger a0_master_name_unique before insert or update of name on public.allowance_types
  for each row execute function public.enforce_master_name_unique();
drop trigger if exists a0_master_name_unique on public.deduction_types;
create trigger a0_master_name_unique before insert or update of name on public.deduction_types
  for each row execute function public.enforce_master_name_unique();
