-- Role rows in the Access Control matrix are saved as explicit off for every sub-module, so "off" at role level is
-- just the default. The department-head rules (hiring requests, seeing own department's hidden details) are therefore
-- switched by department / designation / person rows only; a role row set ON still grants.
create or replace function public.current_user_override_switch(_module text, _sub text)
returns boolean language sql stable security definer set search_path = public as $$
  with me as (select c.id, c.department_id, c.designation_id from candidates c where c.id = public.current_user_candidate_id())
  select o.can_view from access_overrides o, me
  where o.module_key = _module and coalesce(o.sub_module_key, '') = _sub
    and ((o.scope_type = 'employee' and o.scope_id = me.id)
      or (o.scope_type = 'designation' and o.scope_id = me.designation_id and (o.department_id = me.department_id or o.department_id is null))
      or (o.scope_type = 'department' and o.scope_id = me.department_id))
  order by case when o.scope_type = 'employee' then 1 when o.scope_type = 'designation' and o.department_id is not null then 2
                when o.scope_type = 'designation' then 3 else 4 end
  limit 1;
$$;
revoke all on function public.current_user_override_switch(text, text) from public, anon;
grant execute on function public.current_user_override_switch(text, text) to authenticated;

create or replace function public.current_user_can_request_hire()
returns boolean language sql stable security definer set search_path = public as $$
  with me as (select public.current_user_candidate_id() cid,
                     public.current_user_override_switch('dashboard', 'w_hire_requests') sw,
                     public.current_user_explicit_permission('dashboard', 'w_hire_requests', 'view') eff)
  select auth.uid() is not null and public.is_current_employee_active() and (
    public.is_admin_user()
    or (select sw from me) is true
    or ((select sw from me) is null and (select eff from me) is true)
    or ((select sw from me) is null and (
          exists (select 1 from departments d join candidates h on h.id = d.head_candidate_id
                  where d.enabled and h.id = (select cid from me) and h.is_enabled and h.status in ('active','approved'))
          or exists (select 1 from transport_team_members t where t.manager_id = (select cid from me)))));
$$;

create or replace function public.current_user_heads_department_of(_candidate uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and public.current_user_override_switch('employees', 'view_sensitive') is distinct from false
    and exists (select 1 from candidates c join departments d on d.id = c.department_id and d.enabled
                join candidates h on h.id = d.head_candidate_id and h.is_enabled and h.status in ('active','approved')
                where c.id = _candidate and h.id = public.current_user_candidate_id());
$$;
