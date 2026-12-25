-- Login codes for everyone who can log in (owner 25-Dec): approved people too, not only active ones,
-- so nobody is sent an SMS while the login method is "code". The Super Admin keeps a separate code.
create or replace function public._login_code_person(_mobile text)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select c.id from public.candidates c
   where c.mobile = _mobile and _mobile ~ '^\d{10}$'
     and c.status in ('active', 'approved') and coalesce(c.is_enabled, true)
     and not exists (select 1 from public.candidates s where s.mobile = _mobile and s.role_key = 'super_admin'
                       and s.status in ('active', 'approved') and coalesce(s.is_enabled, true))
   order by (c.status = 'active') desc, c.updated_at desc nulls last limit 1
$$;
revoke all on function public._login_code_person(text) from public, anon, authenticated;
