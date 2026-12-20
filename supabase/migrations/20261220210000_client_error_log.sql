-- Page crashes seen by people ("This page didn't load"), so the real causes get fixed (owner 20-Dec).
create table if not exists public.client_errors (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  path text,
  message text,
  stack text,
  kind text,          -- stale_build | offline | crash
  recovered boolean not null default false,
  app text,           -- web | android | ios
  user_agent text
);
create index if not exists client_errors_created_idx on public.client_errors (created_at desc);
alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon;
grant insert on public.client_errors to authenticated;
grant usage on sequence public.client_errors_id_seq to authenticated;
drop policy if exists client_errors_insert_own on public.client_errors;
create policy client_errors_insert_own on public.client_errors for insert to authenticated
  with check (user_id = auth.uid() and length(coalesce(message,'')) <= 2000 and length(coalesce(stack,'')) <= 8000);
drop policy if exists client_errors_read_super on public.client_errors;
create policy client_errors_read_super on public.client_errors for select to authenticated
  using (public.current_user_is_super_admin());
grant select on public.client_errors to authenticated;
