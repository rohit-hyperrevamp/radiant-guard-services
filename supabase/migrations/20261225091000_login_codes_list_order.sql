-- People without a mobile come last on the Login Codes list.
create or replace function public.login_code_people(_q text default '', _filter text default 'all', _limit int default 50, _offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _words text[]; _digits text := regexp_replace(coalesce(_q, ''), '\D', '', 'g'); _out jsonb;
begin
  if not public.current_user_can_manage_login_codes() then raise exception 'You do not have access to login codes.'; end if;
  _words := array(select replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_')
                    from unnest(regexp_split_to_array(lower(trim(coalesce(_q, ''))), '\s+')) w where w <> '');
  with base as (
    select c.id, c.full_name, c.employee_code, c.mobile, c.role_key, c.designation_id, c.department_id,
           l.candidate_id is not null own, l.code_length, l.set_at, l.set_by
      from public.candidates c left join public.login_codes l on l.candidate_id = c.id
     where c.status = 'active' and coalesce(c.is_enabled, true)
  ), hit as (
    select * from base b
     where not exists (select 1 from unnest(_words) w
             where not (lower(coalesce(b.full_name, '')) like '%' || w || '%'
                     or lower(coalesce(b.employee_code, '')) like '%' || w || '%'
                     or coalesce(b.mobile, '') like '%' || w || '%'))
        or (length(_digits) >= 10 and b.mobile = right(_digits, 10))
  ), pick as (
    select * from hit where case _filter when 'own' then own when 'default' then not own and coalesce(mobile, '') <> ''
                                         when 'nomobile' then coalesce(mobile, '') = '' else true end
  ), page as (
    select * from pick order by
      (lower(employee_code) = lower(trim(coalesce(_q, '')))) desc nulls last, (mobile = trim(coalesce(_q, ''))) desc nulls last,
      (cardinality(_words) > 0 and lower(full_name) like _words[1] || '%') desc nulls last,
      (coalesce(mobile, '') = ''), full_name, id
    limit least(greatest(_limit, 1), 100) offset greatest(_offset, 0)
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'own', count(*) filter (where own),
                 'default', count(*) filter (where not own and coalesce(mobile, '') <> ''),
                 'nomobile', count(*) filter (where coalesce(mobile, '') = '')) from hit),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'code', p.employee_code, 'mobile', p.mobile,
                 'role', p.role_key, 'role_name', r.name, 'designation', d.name, 'department', dp.name, 'own', p.own,
                 'length', p.code_length, 'set_at', p.set_at, 'set_by', sb.full_name,
                 'can_set', public._login_code_may_set(p.role_key, p.id))
                 order by (lower(p.employee_code) = lower(trim(coalesce(_q, '')))) desc nulls last, (p.mobile = trim(coalesce(_q, ''))) desc nulls last,
                   (cardinality(_words) > 0 and lower(p.full_name) like _words[1] || '%') desc nulls last,
                   (coalesce(p.mobile, '') = ''), p.full_name, p.id)
               from page p left join public.designations d on d.id = p.designation_id
               left join public.departments dp on dp.id = p.department_id
               left join public.roles r on r.key = p.role_key
               left join public.candidates sb on sb.id = p.set_by), '[]'::jsonb)) into _out;
  return _out;
end $$;
