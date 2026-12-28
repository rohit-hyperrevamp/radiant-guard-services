-- Temporary clients (owner 28-Dec): a branch that takes guards for a few days is its own client with a TEMP
-- number ("TEMP4099" beside "CLI4099"), so its attendance and invoice never mix with the regular client.
alter table public.units add column if not exists is_temporary boolean not null default false;
comment on column public.units.is_temporary is 'Temporary client: kept apart from regular clients in lists and state-wise invoices. Always on for TEMP numbers.';
create index if not exists units_is_temporary_idx on public.units (id) where is_temporary;

create or replace function public.units_temporary_from_code() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.code ~ '^TEMP[0-9]+$' then new.is_temporary := true; end if;
  return new;
end $$;
revoke all on function public.units_temporary_from_code() from public, anon, authenticated;
drop trigger if exists a0_units_temporary_from_code on public.units;
create trigger a0_units_temporary_from_code before insert or update of code, is_temporary on public.units
  for each row execute function public.units_temporary_from_code();
