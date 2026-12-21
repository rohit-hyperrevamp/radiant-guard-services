-- TEMPORARY (owner 21-Dec, ends 28-Dec-2026 23:59 IST): office staff on a listed office
-- network may sign in with the last 4 digits of their mobile instead of an SMS code
-- (MSG91 was pausing SMS for the shared office internet address). SMS OTP still works.
-- Office staff = active, enabled, a back-office role (not guard / field officer / driver).
-- Called only by the server with the service key; every use is logged.
create table if not exists public.office_code_logins (
  id bigint generated always as identity primary key,
  candidate_id uuid references public.candidates(id),
  mobile text not null,
  ip text,
  created_at timestamptz not null default now()
);
alter table public.office_code_logins enable row level security;
revoke all on public.office_code_logins from anon, authenticated;
grant select on public.office_code_logins to authenticated;
drop policy if exists office_code_logins_read on public.office_code_logins;
create policy office_code_logins_read on public.office_code_logins for select to authenticated
  using (public.current_user_is_super_admin());

create or replace function public.office_code_login_candidate(_mobile text, _ip text)
returns uuid language sql stable security definer set search_path = public as $$
  select c.id
    from public.candidates c
    left join public.designations d on d.id = c.designation_id
   where now() < timestamptz '2026-12-28 23:59:59+05:30'
     and _ip is not null and _ip ~ '^[0-9a-fA-F:.]+$'
     and exists (select 1 from public.attendance_office_networks n
                  where n.is_active and _ip::inet <<= n.network)
     and c.mobile = _mobile
     and c.status = 'active' and coalesce(c.is_enabled, true)
     and nullif(trim(c.role_key), '') is not null
     and c.role_key not in ('guard', 'field_officer', 'driver')
     and coalesce(d.name, '') !~* '(driver|field officer|guard)'
   order by c.updated_at desc nulls last
   limit 1
$$;
revoke all on function public.office_code_login_candidate(text, text) from public, anon, authenticated;
