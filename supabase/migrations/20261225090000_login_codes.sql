-- Login codes (owner 25-Dec-2026): people log in with their mobile number and a code managed in
-- Control Center → Login Codes. Without a code of their own, the code is the last N digits of the
-- mobile. Ships switched OFF (method 'otp'); Super Admin / Leadership switch it on from the page.
-- Codes are stored only as bcrypt hashes; every table is closed to the API.
create table if not exists public.login_code_settings (
  id boolean primary key default true check (id),
  method text not null default 'otp' check (method in ('otp','code')),
  code_length int not null default 4 check (code_length in (4,6,8)),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.login_code_settings(id) values (true) on conflict do nothing;

create table if not exists public.login_codes (
  candidate_id uuid primary key references public.candidates(id) on delete cascade,
  code_hash text not null,
  code_length int not null check (code_length in (4,6,8)),
  set_by uuid,
  set_at timestamptz not null default now()
);

create table if not exists public.login_code_attempts (
  id bigint generated always as identity primary key,
  mobile text not null,
  ip text not null default 'unknown',
  ok boolean not null,
  cleared boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists login_code_attempts_mobile_idx on public.login_code_attempts(mobile, created_at desc);
create index if not exists login_code_attempts_ip_idx on public.login_code_attempts(ip, created_at desc);

alter table public.login_code_settings enable row level security;
alter table public.login_codes enable row level security;
alter table public.login_code_attempts enable row level security;
revoke all on public.login_code_settings, public.login_codes, public.login_code_attempts from public, anon, authenticated;

create or replace function public.current_user_can_manage_login_codes()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_role_key(), '') = 'leadership'
      or coalesce(public.current_user_module_access('control_center', 'edit'), false)
$$;

-- The one active, enabled employee who owns a mobile (and is not the server-fixed Super Admin).
create or replace function public._login_code_person(_mobile text)
returns uuid language sql stable security definer set search_path = public as $$
  select c.id from public.candidates c
   where c.mobile = _mobile and _mobile ~ '^\d{10}$'
     and c.status = 'active' and coalesce(c.is_enabled, true)
     and coalesce(c.role_key, '') <> 'super_admin'
   order by c.updated_at desc nulls last limit 1
$$;

-- Server only: which method the login screen should ask this number for.
create or replace function public.login_code_info(_mobile text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when s.method = 'code' and p.id is not null
              then jsonb_build_object('method', 'code', 'length', coalesce(l.code_length, s.code_length))
              else jsonb_build_object('method', 'otp') end
    from public.login_code_settings s
    left join lateral (select public._login_code_person(_mobile) id) p on true
    left join public.login_codes l on l.candidate_id = p.id
$$;

-- Server only: checks a code, with a durable lock. 5 wrong from one place or 15 from anywhere
-- lock the number for 15 minutes; one address may not try many different numbers either.
create or replace function public.login_code_check(_mobile text, _code text, _ip text)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  _s public.login_code_settings; _id uuid; _l public.login_codes; _good boolean;
  _here int; _all int; _net int; _from text := coalesce(nullif(trim(_ip), ''), 'unknown');
begin
  select * into _s from public.login_code_settings;
  if _s.method is distinct from 'code' then return jsonb_build_object('status', 'off'); end if;
  if _mobile !~ '^\d{10}$' or _code !~ '^\d{4,8}$' then return jsonb_build_object('status', 'wrong', 'left', 0); end if;
  perform pg_advisory_xact_lock(hashtext('login-code:' || _mobile));
  select count(*) filter (where ip = _from), count(*) into _here, _all
    from public.login_code_attempts
   where mobile = _mobile and not ok and not cleared and created_at > now() - interval '15 minutes';
  select count(distinct mobile) into _net from public.login_code_attempts
   where ip = _from and not ok and not cleared and created_at > now() - interval '15 minutes';
  if _here >= 5 or _all >= 15 or _net >= 30 then return jsonb_build_object('status', 'locked'); end if;

  _id := public._login_code_person(_mobile);
  if _id is not null then select * into _l from public.login_codes where candidate_id = _id; end if;
  _good := case when _id is null then false
                when _l.candidate_id is not null then _l.code_hash = crypt(_code, _l.code_hash)
                else _code = right(_mobile, _s.code_length) end;
  insert into public.login_code_attempts(mobile, ip, ok) values (_mobile, _from, _good);
  if _good then
    update public.login_code_attempts set cleared = true
     where mobile = _mobile and ip = _from and not ok and not cleared;
    return jsonb_build_object('status', 'ok');
  end if;
  return jsonb_build_object('status', 'wrong', 'left', greatest(0, 4 - _here));
end $$;

-- Who may change this person's code: Admin / Leadership accounts only by the Super Admin or themselves.
create or replace function public._login_code_may_set(_role text, _candidate uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_user_can_manage_login_codes() and coalesce(_role, '') <> 'super_admin'
     and (public.current_user_is_super_admin()
          or coalesce(_role, '') not in ('admin', 'leadership')
          or _candidate = public.current_user_candidate_id())
$$;

create or replace function public.login_code_settings_get()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.current_user_can_manage_login_codes() then raise exception 'You do not have access to login codes.'; end if;
  return (select jsonb_build_object('method', s.method, 'code_length', s.code_length, 'updated_at', s.updated_at,
            'updated_by', (select c.full_name from public.candidates c where c.id = s.updated_by),
            'can_switch', public.current_user_is_super_admin() or public.current_user_role_key() = 'leadership')
          from public.login_code_settings s);
end $$;

create or replace function public.login_code_settings_save(_method text, _length int)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare _old public.login_code_settings;
begin
  if not (public.current_user_is_super_admin() or coalesce(public.current_user_role_key(), '') = 'leadership') then
    raise exception 'Only the Super Admin or Leadership can change how people log in.';
  end if;
  if _method not in ('otp','code') or _length not in (4,6,8) then raise exception 'Choose 4, 6 or 8 digits.'; end if;
  select * into _old from public.login_code_settings for update;
  update public.login_code_settings set method = _method, code_length = _length, updated_at = now(),
         updated_by = public.current_user_candidate_id();
  insert into public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  values ('Login Codes', 'update', 'login_code_settings', '', 'Login method', auth.uid(), 'success', '',
    jsonb_build_object('from', jsonb_build_object('method', _old.method, 'length', _old.code_length),
                       'to', jsonb_build_object('method', _method, 'length', _length)), 'database', '', '', '', '');
  return public.login_code_settings_get();
end $$;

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
      (cardinality(_words) > 0 and lower(full_name) like _words[1] || '%') desc nulls last, full_name, id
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
                   (cardinality(_words) > 0 and lower(p.full_name) like _words[1] || '%') desc nulls last, p.full_name, p.id)
               from page p left join public.designations d on d.id = p.designation_id
               left join public.departments dp on dp.id = p.department_id
               left join public.roles r on r.key = p.role_key
               left join public.candidates sb on sb.id = p.set_by), '[]'::jsonb)) into _out;
  return _out;
end $$;

-- _code null = back to the default (last digits of the mobile).
create or replace function public.login_code_set(_candidate uuid, _code text)
returns void language plpgsql volatile security definer set search_path = public, extensions as $$
declare _c record; _len int;
begin
  select id, full_name, role_key, mobile into _c from public.candidates
   where id = _candidate and status = 'active' and coalesce(is_enabled, true);
  if _c.id is null then raise exception 'This employee is not active.'; end if;
  if not public._login_code_may_set(_c.role_key, _c.id) then
    raise exception 'Only the Super Admin can change the code of an Admin or Leadership account.';
  end if;
  if coalesce(_c.mobile, '') !~ '^\d{10}$' then raise exception 'Add a 10-digit mobile number to this employee first.'; end if;
  if _code is null then
    delete from public.login_codes where candidate_id = _candidate;
  else
    select code_length into _len from public.login_code_settings;
    if _code !~ ('^\d{' || _len || '}$') then raise exception 'The code must be exactly % digits.', _len; end if;
    insert into public.login_codes(candidate_id, code_hash, code_length, set_by, set_at)
    values (_candidate, crypt(_code, gen_salt('bf', 8)), _len, public.current_user_candidate_id(), now())
    on conflict (candidate_id) do update set code_hash = excluded.code_hash, code_length = excluded.code_length,
      set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  update public.login_code_attempts set cleared = true where mobile = _c.mobile and not ok and not cleared;
  insert into public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  values ('Login Codes', 'update', 'login_codes', _candidate::text, _c.full_name, auth.uid(), 'success', '',
    jsonb_build_object('note', case when _code is null then 'Back to the default code' else 'New login code set' end), 'database', '', '', '', '');
end $$;

revoke all on function public._login_code_person(text), public.login_code_info(text), public.login_code_check(text, text, text),
  public._login_code_may_set(text, uuid), public.login_code_settings_get(), public.login_code_settings_save(text, int),
  public.login_code_people(text, text, int, int), public.login_code_set(uuid, text), public.current_user_can_manage_login_codes()
  from public, anon, authenticated;
grant execute on function public.login_code_info(text), public.login_code_check(text, text, text) to service_role;
grant execute on function public.login_code_settings_get(), public.login_code_settings_save(text, int),
  public.login_code_people(text, text, int, int), public.login_code_set(uuid, text), public.current_user_can_manage_login_codes() to authenticated;
