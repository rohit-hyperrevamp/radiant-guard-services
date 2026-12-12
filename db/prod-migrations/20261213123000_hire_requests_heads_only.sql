-- Hiring requests come from department heads (and transport managers for the drivers they lead) only.
-- Access Control decides: an explicit dashboard::w_hire_requests row wins (on = may request even if not a head,
-- off = may not even as a head); no row = department heads only. Recruitment still owns hiring itself.
create or replace function public.current_user_can_request_hire()
returns boolean language sql stable security definer set search_path = public as $$
  with me as (select public.current_user_candidate_id() cid,
                     public.current_user_explicit_permission('dashboard', 'w_hire_requests', 'view') sw)
  select auth.uid() is not null and public.is_current_employee_active() and (
    public.is_admin_user()
    or (select sw from me) is true
    or ((select sw from me) is null and (
          exists (select 1 from departments d join candidates h on h.id = d.head_candidate_id
                  where d.enabled and h.id = (select cid from me) and h.is_enabled and h.status in ('active','approved'))
          or exists (select 1 from transport_team_members t where t.manager_id = (select cid from me)))));
$$;
revoke all on function public.current_user_can_request_hire() from public, anon;
grant execute on function public.current_user_can_request_hire() to authenticated;

do $$
declare src text;
begin
  src := pg_get_functiondef('public.rec_request_hire(text,uuid,integer,text,text,date,uuid,uuid,jsonb)'::regprocedure);
  src := replace(src,
    'if not public.is_current_employee_active() or not (public.is_admin_user() or public.current_user_is_backoffice()) then
    raise exception ''Hiring requests are raised by staff managers'' using errcode = ''42501'';',
    'if not public.current_user_can_request_hire() then
    raise exception ''Hiring requests are raised by department heads'' using errcode = ''42501'';');
  if position('current_user_can_request_hire' in src) = 0 then raise exception 'rec_request_hire gate not replaced'; end if;
  execute src;
end $$;
