-- A department head may open (eye button) the hidden details — Aadhaar, PAN, bank, IFSC, UAN, ESIC, DOB — of people in
-- the department they head; every look is logged as basis 'department_head'. Access Control can withdraw it with an
-- explicit employees::view_sensitive row set to off. Everyone else still sees them masked and uses "Request access";
-- changing any of them still goes through the employee_sensitive_change approval (Leadership).
alter table public.sensitive_reveal_log drop constraint if exists sensitive_reveal_log_basis_check;
alter table public.sensitive_reveal_log add constraint sensitive_reveal_log_basis_check
  check (basis = any (array['self','permission','grant','department_head']));

create or replace function public.current_user_heads_department_of(_candidate uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and public.current_user_explicit_permission('employees', 'view_sensitive', 'view') is distinct from false
    and exists (select 1 from candidates c join departments d on d.id = c.department_id and d.enabled
                join candidates h on h.id = d.head_candidate_id and h.is_enabled and h.status in ('active','approved')
                where c.id = _candidate and h.id = public.current_user_candidate_id());
$$;
revoke all on function public.current_user_heads_department_of(uuid) from public, anon;
grant execute on function public.current_user_heads_department_of(uuid) to authenticated;

do $$
declare src text;
begin
  src := pg_get_functiondef('public.reveal_sensitive_value(text,uuid,text,text)'::regprocedure);
  src := replace(src,
    '  ELSIF public.current_user_can_view_sensitive() THEN basis := ''permission'';',
    '  ELSIF public.current_user_can_view_sensitive() THEN basis := ''permission'';
  ELSIF _kind = ''employee'' AND public.current_user_heads_department_of(_id) THEN basis := ''department_head'';');
  if position('department_head' in src) = 0 then raise exception 'reveal_sensitive_value not patched'; end if;
  execute src;
end $$;
