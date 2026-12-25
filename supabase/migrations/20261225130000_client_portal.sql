-- Client login (25-Dec-2026): a client's representative opens /client with their mobile and a personal
-- 8-digit code, sees ONLY the approved attendance and issued invoices of the sites staff gave them, and
-- can approve a period's attendance or raise a query. Ships with no accounts, so it is off until staff add one.
-- Clients never get a Supabase login and never read a table: every read and write goes through the
-- service-key functions below, which check the session, the person and the site on every call.
create table if not exists public.client_portal_users (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  mobile text not null unique check (mobile ~ '^[6-9]\d{9}$'),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.client_portal_user_units (
  user_id uuid not null references public.client_portal_users(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  added_by uuid,
  added_at timestamptz not null default now(),
  primary key (user_id, unit_id)
);
create index if not exists client_portal_user_units_unit_idx on public.client_portal_user_units(unit_id);
create table if not exists public.client_portal_codes (
  user_id uuid primary key references public.client_portal_users(id) on delete cascade,
  code_hash text not null,
  set_by uuid,
  set_at timestamptz not null default now()
);
create table if not exists public.client_portal_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.client_portal_users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  ip text not null default 'unknown',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '12 hours',
  revoked_at timestamptz
);
create index if not exists client_portal_sessions_user_idx on public.client_portal_sessions(user_id, created_at desc);
create table if not exists public.client_portal_attempts (
  id bigint generated always as identity primary key,
  mobile text not null,
  ip text not null default 'unknown',
  ok boolean not null,
  cleared boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists client_portal_attempts_mobile_idx on public.client_portal_attempts(mobile, created_at desc);
create index if not exists client_portal_attempts_ip_idx on public.client_portal_attempts(ip, created_at desc);
-- A record of what the client said. It never changes attendance, payroll or invoice status.
create table if not exists public.client_attendance_reviews (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete restrict,
  period_start date not null,
  period_end date not null,
  sheet_id uuid not null,
  sheet_version int not null,
  sheet_updated_at timestamptz not null,
  fingerprint text not null,
  status text not null check (status in ('approved','query')),
  note text not null default '' check (length(note) <= 1000),
  portal_user_id uuid not null references public.client_portal_users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  closed_by uuid,
  check (status <> 'query' or length(btrim(note)) >= 3)
);
create index if not exists client_attendance_reviews_unit_idx on public.client_attendance_reviews(unit_id, period_start, period_end, created_at desc);
create index if not exists client_attendance_reviews_open_idx on public.client_attendance_reviews(created_at) where status = 'query' and closed_at is null;
create table if not exists public.client_portal_views (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.client_portal_users(id) on delete cascade,
  unit_id uuid,
  what text not null check (what in ('site','attendance')),
  period_start date,
  period_end date,
  created_at timestamptz not null default now()
);
create index if not exists client_portal_views_user_idx on public.client_portal_views(user_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['client_portal_users','client_portal_user_units','client_portal_codes','client_portal_sessions',
                           'client_portal_attempts','client_attendance_reviews','client_portal_views'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ───────────────────────── portal side (service key only) ─────────────────────────

-- 5 wrong from one place or 15 from anywhere lock the number for 15 minutes; one address may not try
-- 30 different numbers. An unknown number, a switched-off person and a wrong code all answer the same,
-- and all cost one bcrypt check. The server sends only the hash of the session token it made.
create or replace function public.client_portal_login(_mobile text, _code text, _ip text, _token_hash text)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  _from text := coalesce(nullif(btrim(_ip), ''), 'unknown'); _here int; _all int; _net int;
  _uid uuid; _hash text; _good boolean;
begin
  if coalesce(_mobile, '') !~ '^\d{10}$' or coalesce(_code, '') !~ '^\d{8}$' or coalesce(_token_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'wrong');
  end if;
  perform pg_advisory_xact_lock(725001, hashtext(_from));
  perform pg_advisory_xact_lock(725002, hashtext(_mobile));
  select count(*) filter (where ip = _from), count(*) into _here, _all
    from public.client_portal_attempts
   where mobile = _mobile and not ok and not cleared and created_at > now() - interval '15 minutes';
  select count(distinct mobile) into _net from public.client_portal_attempts
   where ip = _from and not ok and not cleared and created_at > now() - interval '15 minutes';
  if _here >= 5 or _all >= 15 or _net >= 30 then return jsonb_build_object('status', 'locked'); end if;

  select u.id, c.code_hash into _uid, _hash
    from public.client_portal_users u join public.client_portal_codes c on c.user_id = u.id
   where u.mobile = _mobile and u.active;
  if _hash is null then
    perform crypt(_code, gen_salt('bf', 10));  -- same work as a real check
    _good := false;
  else
    _good := _hash = crypt(_code, _hash);
  end if;
  insert into public.client_portal_attempts(mobile, ip, ok) values (_mobile, _from, _good);
  if not _good then return jsonb_build_object('status', 'wrong'); end if;
  update public.client_portal_attempts set cleared = true where mobile = _mobile and ip = _from and not ok and not cleared;
  insert into public.client_portal_sessions(user_id, token_hash, ip) values (_uid, _token_hash, _from);
  return jsonb_build_object('status', 'ok');
end $$;

-- The active person behind a live session, or an error.
create or replace function public._client_portal_user(_token_hash text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare _uid uuid;
begin
  select s.user_id into _uid from public.client_portal_sessions s
    join public.client_portal_users u on u.id = s.user_id and u.active
   where s.token_hash = _token_hash and s.revoked_at is null and s.expires_at > now();
  if _uid is null then raise exception 'CLIENT_SIGNED_OUT' using errcode = '28000'; end if;
  return _uid;
end $$;

-- Same, and the site must be one of theirs (never one of Radiant's own offices).
create or replace function public._client_portal_user_for_unit(_token_hash text, _unit uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare _uid uuid := public._client_portal_user(_token_hash);
begin
  if not exists (select 1 from public.client_portal_user_units x join public.units u on u.id = x.unit_id
                   left join public.customers c on c.id = u.customer_id
                  where x.user_id = _uid and x.unit_id = _unit and not coalesce(c.is_own_company, false)) then
    raise exception 'CLIENT_NO_ACCESS' using errcode = '42501';
  end if;
  return _uid;
end $$;

-- The marks a client may see for a site and period: saved marks only, without Field Officer lines
-- (they are not billed to the client and stay off client musters).
create or replace function public._client_sheet_entries(_unit uuid, _start date, _end date)
returns table (candidate_id uuid, entry_date date, designation_id uuid, designation text, shift_hours int, is_reliever boolean, code text, ot numeric)
language sql stable security definer set search_path = public as $$
  select e.candidate_id, e.entry_date, e.designation_id, coalesce(d.name, ''), coalesce(e.shift_hours, 0)::int,
         coalesce(e.is_reliever, false), coalesce(btrim(e.code), ''), coalesce(e.ot_hours, 0)
    from public.attendance_entries e left join public.designations d on d.id = e.designation_id
   where e.unit_id = _unit and e.entry_date between _start and _end
     and (coalesce(btrim(e.code), '') <> '' or coalesce(e.ot_hours, 0) > 0)
     and coalesce(d.name, '') !~* 'field[\s-]*officer'
$$;

-- Changes whenever any mark on the sheet changes; "Changed since you approved" compares it.
create or replace function public._client_sheet_fingerprint(_unit uuid, _start date, _end date)
returns text language sql stable security definer set search_path = public as $$
  select md5(coalesce(string_agg(concat_ws('|', e.candidate_id, e.entry_date, e.designation_id, e.shift_hours, e.is_reliever, e.code, trim_scale(e.ot)),
           ';' order by e.candidate_id, e.entry_date, e.designation_id, e.shift_hours, e.is_reliever, e.code, e.ot), ''))
    from public._client_sheet_entries(_unit, _start, _end) e
$$;

-- An approved sheet that is not being corrected right now.
create or replace function public._client_sheet_approved(_unit uuid, _start date, _end date)
returns public.attendance_sheets language sql stable security definer set search_path = public as $$
  select s.* from public.attendance_sheets s
   where s.unit_id = _unit and s.period_start = _start and s.period_end = _end
     and s.status = 'approved' and coalesce(s.amendment_status, 'none') in ('none', 'approved', 'processed')
$$;

create or replace function public._client_review_json(_unit uuid, _start date, _end date, _viewer uuid, _print text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', r.status, 'note', r.note, 'at', r.created_at, 'mine', r.portal_user_id = _viewer,
                            'closed', r.closed_at is not null, 'changed', r.fingerprint <> _print)
    from public.client_attendance_reviews r
   where r.unit_id = _unit and r.period_start = _start and r.period_end = _end
   order by r.created_at desc, r.id limit 1
$$;

create or replace function public.client_portal_home(_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _uid uuid := public._client_portal_user(_token_hash);
begin
  return jsonb_build_object(
    'name', (select name from public.client_portal_users where id = _uid),
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'code', u.code,
                  'city', coalesce(nullif(btrim(u.billing_city), ''), u.location, ''),
                  'to_check', (select count(*) from public.attendance_sheets s
                                where s.unit_id = u.id and s.status = 'approved'
                                  and coalesce(s.amendment_status, 'none') in ('none', 'approved', 'processed')
                                  and s.period_end > current_date - 100
                                  and not exists (select 1 from public.client_attendance_reviews r
                                        where r.unit_id = s.unit_id and r.period_start = s.period_start and r.period_end = s.period_end)))
                  order by u.name, u.code)
                from public.client_portal_user_units x join public.units u on u.id = x.unit_id
                left join public.customers c on c.id = u.customer_id
               where x.user_id = _uid and not coalesce(c.is_own_company, false)), '[]'::jsonb));
end $$;

-- One site: approved periods and issued invoices. An invoice that also covers a site this person was not
-- given is listed without amounts, because its amounts belong to all its sites together.
create or replace function public.client_portal_site(_token_hash text, _unit uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare _uid uuid := public._client_portal_user_for_unit(_token_hash, _unit); _out jsonb;
begin
  select jsonb_build_object(
    'site', (select jsonb_build_object('id', u.id, 'name', u.name, 'code', u.code) from public.units u where u.id = _unit),
    'periods', coalesce((select jsonb_agg(jsonb_build_object('start', p.period_start, 'end', p.period_end,
                   'review', public._client_review_json(_unit, p.period_start, p.period_end, _uid,
                               public._client_sheet_fingerprint(_unit, p.period_start, p.period_end))) order by p.period_end desc)
                 from (select s.period_start, s.period_end from public.attendance_sheets s
                        where s.unit_id = _unit and s.status = 'approved'
                          and coalesce(s.amendment_status, 'none') in ('none', 'approved', 'processed')
                        order by s.period_end desc limit 24) p), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(case when i.whole then i.base || jsonb_build_object('taxable', i.taxable_value, 'tax', i.tax_total,
                     'total', i.total_value, 'payments', coalesce((select jsonb_agg(jsonb_build_object('amount', p.amount, 'tds', p.tds,
                         'closes_invoice', p.closes_invoice, 'received_on', p.received_on))
                         from public.invoice_payments p where p.final_invoice_id = i.id), '[]'::jsonb))
                     else i.base end order by i.period_end desc, i.invoice_date desc, i.invoice_no)
                 from (select distinct f.id, f.invoice_no, f.invoice_date, f.period_end, f.taxable_value, f.tax_total, f.total_value,
                         not exists (select 1 from public.final_invoice_units o where o.final_invoice_id = f.id
                            and not exists (select 1 from public.client_portal_user_units m where m.user_id = _uid and m.unit_id = o.unit_id)) whole,
                         jsonb_build_object('no', f.invoice_no, 'date', f.invoice_date, 'start', f.period_start, 'end', f.period_end,
                           'sites', (select count(distinct o.unit_id) from public.final_invoice_units o where o.final_invoice_id = f.id)) base
                         from public.final_invoice_units fu join public.final_invoices f on f.id = fu.final_invoice_id
                        where fu.unit_id = _unit and f.reopened_at is null
                          and f.period_end > current_date - interval '25 months') i), '[]'::jsonb)) into _out;
  insert into public.client_portal_views(user_id, unit_id, what) values (_uid, _unit, 'site');
  return _out;
end $$;

-- One approved period, for the server to total with the shared duty formula. joined / ph settings stay on the server.
create or replace function public.client_portal_attendance(_token_hash text, _unit uuid, _start date, _end date)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare _uid uuid := public._client_portal_user_for_unit(_token_hash, _unit); _s public.attendance_sheets; _print text; _out jsonb;
begin
  _s := public._client_sheet_approved(_unit, _start, _end);
  if _s.id is null then raise exception 'CLIENT_NOT_APPROVED' using errcode = '42501'; end if;
  _print := public._client_sheet_fingerprint(_unit, _start, _end);
  select jsonb_build_object(
    'site', jsonb_build_object('id', u.id, 'name', u.name, 'code', u.code),
    'fingerprint', _print,
    'review', public._client_review_json(_unit, _start, _end, _uid, _print),
    'rules', jsonb_build_object('ph_enabled', coalesce(u.ph_enabled, false), 'ph_multiplier', u.ph_multiplier, 'ph_day_value', u.ph_day_value,
       'ph_off_people', to_jsonb(coalesce(u.ph_excluded_candidate_ids, '{}'::uuid[])), 'ph_off_days', to_jsonb(coalesce(u.ph_excluded_days, '{}'::text[])),
       'wo_as_present', coalesce((select cc.wo_as_present from public.client_contracts cc
            where cc.unit_id = _unit and cc.record_type = 'client' and cc.status = 'active'
              and cc.start_date <= _end and (cc.end_date is null or cc.end_date >= _start)
            order by cc.start_date desc limit 1), false),
       'public_holidays', coalesce((select jsonb_agg(jsonb_build_object('month', h.holiday_month, 'day', h.holiday_day)) from public.public_holidays h where h.enabled), '[]'::jsonb),
       'site_holidays', coalesce((select jsonb_agg(h.holiday_date) from public.client_holidays h
            where h.enabled and _unit = any(h.unit_ids) and h.holiday_date between _start and _end), '[]'::jsonb)),
    'codes', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label, 'day_value', c.day_value,
                 'counts_as_present', c.counts_as_present, 'is_paid', c.is_paid) order by c.sort_order) from public.attendance_codes c), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'employee_id', p.employee_code, 'joined', p.preferred_joining_date))
                 from public.candidates p where p.id in (select e.candidate_id from public._client_sheet_entries(_unit, _start, _end) e)), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_array(e.candidate_id, e.entry_date, e.designation_id, e.designation, e.shift_hours, e.is_reliever, e.code, e.ot))
                 from public._client_sheet_entries(_unit, _start, _end) e), '[]'::jsonb))
    into _out from public.units u where u.id = _unit;
  insert into public.client_portal_views(user_id, unit_id, what, period_start, period_end) values (_uid, _unit, 'attendance', _start, _end);
  return _out;
end $$;

-- Records "approved" or "query". Refused when the sheet changed after the client opened it.
create or replace function public.client_portal_review(_token_hash text, _unit uuid, _start date, _end date, _status text, _note text, _fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  _uid uuid := public._client_portal_user_for_unit(_token_hash, _unit); _s public.attendance_sheets; _print text;
  _text text := btrim(coalesce(_note, '')); _id uuid; _who text; _site text;
begin
  if _status is null or _status not in ('approved', 'query') then raise exception 'CLIENT_BAD_REQUEST'; end if;
  if _status = 'query' and length(_text) < 3 then raise exception 'CLIENT_NOTE_NEEDED'; end if;
  if length(_text) > 1000 then raise exception 'CLIENT_NOTE_LONG'; end if;
  perform pg_advisory_xact_lock(725003, hashtext(_uid::text));
  if (select count(*) from public.client_attendance_reviews where portal_user_id = _uid and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'CLIENT_TOO_MANY';
  end if;
  _s := public._client_sheet_approved(_unit, _start, _end);
  if _s.id is null then raise exception 'CLIENT_NOT_APPROVED' using errcode = '42501'; end if;
  _print := public._client_sheet_fingerprint(_unit, _start, _end);
  if _fingerprint is distinct from _print then raise exception 'CLIENT_SHEET_CHANGED'; end if;
  if _status = 'approved' then
    _text := '';
    update public.client_attendance_reviews set closed_at = now()
     where unit_id = _unit and period_start = _start and period_end = _end and portal_user_id = _uid and status = 'query' and closed_at is null;
  end if;
  insert into public.client_attendance_reviews(unit_id, period_start, period_end, sheet_id, sheet_version, sheet_updated_at, fingerprint, status, note, portal_user_id)
  values (_unit, _start, _end, _s.id, coalesce(_s.current_version, 1), _s.updated_at, _print, _status, _text, _uid) returning id into _id;
  select name into _who from public.client_portal_users where id = _uid;
  select concat_ws(' · ', code, name) into _site from public.units where id = _unit;
  insert into public.system_logs(module, action, entity_type, entity_id, entity_label, status, error_message, details, source, user_phone, user_role, ip_address, user_agent, actor_name)
  values ('Client Logins', 'create', 'client_attendance_reviews', _id::text, coalesce(_site, ''), 'success', '',
    jsonb_build_object('note', case _status when 'approved' then 'Client approved the attendance' else 'Client raised a query' end,
      'period_start', _start, 'period_end', _end), 'database', '', 'client', '', '', coalesce(_who, '') || ' (client)');
  return public._client_review_json(_unit, _start, _end, _uid, _print);
end $$;

create or replace function public.client_portal_logout(_token_hash text)
returns void language sql volatile security definer set search_path = public as $$
  update public.client_portal_sessions set revoked_at = now() where token_hash = _token_hash and revoked_at is null
$$;

-- ───────────────────────── staff side (signed-in staff, own access check) ─────────────────────────

create or replace function public.current_user_can_manage_client_logins()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_current_employee_active(), false)
     and (coalesce(public.current_user_role_key(), '') in ('super_admin', 'leadership')
          or coalesce(public.current_user_explicit_permission('control_center', '', 'edit'), false))
$$;

create or replace function public._client_login_guard()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.current_user_can_manage_client_logins() then
    raise exception 'You do not have access to client logins.' using errcode = '42501';
  end if;
end $$;

create or replace function public._client_login_log(_action text, _id uuid, _details jsonb)
returns void language sql volatile security definer set search_path = public as $$
  insert into public.system_logs(module, action, entity_type, entity_id, entity_label, user_id, status, error_message, details, source, user_phone, user_role, ip_address, user_agent)
  select 'Client Logins', _action, 'client_portal_users', u.id::text, u.name, auth.uid(), 'success', '', _details, 'database', '', '', '', ''
    from public.client_portal_users u where u.id = _id
$$;

create or replace function public.client_login_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._client_login_guard();
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'mobile', u.mobile, 'active', u.active,
        'code_set_at', (select c.set_at from public.client_portal_codes c where c.user_id = u.id),
        'last_login', (select max(s.created_at) from public.client_portal_sessions s where s.user_id = u.id),
        'open_queries', (select count(*) from public.client_attendance_reviews r where r.portal_user_id = u.id and r.status = 'query' and r.closed_at is null),
        'sites', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'code', n.code) order by n.name, n.code)
                    from public.client_portal_user_units x join public.units n on n.id = x.unit_id where x.user_id = u.id), '[]'::jsonb))
        order by u.active desc, u.name, u.id) from public.client_portal_users u), '[]'::jsonb),
    'queries', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'by', u.name, 'unit_id', r.unit_id, 'site', n.name, 'site_code', n.code,
        'start', r.period_start, 'end', r.period_end, 'note', r.note, 'at', r.created_at) order by r.created_at)
        from public.client_attendance_reviews r join public.client_portal_users u on u.id = r.portal_user_id
        join public.units n on n.id = r.unit_id where r.status = 'query' and r.closed_at is null), '[]'::jsonb));
end $$;

create or replace function public.client_login_sites(_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _words text[];
begin
  perform public._client_login_guard();
  _words := array(select replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_')
                    from unnest(regexp_split_to_array(lower(btrim(coalesce(_q, ''))), '\s+')) w where w <> '');
  if cardinality(_words) = 0 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'code', h.code, 'client', h.client, 'live', h.live) order by h.rn)
    from (select u.id, u.name, u.code, c.name client, u.status::text = 'active' live,
                 row_number() over (order by (u.status::text = 'active') desc, (lower(u.code) = _words[1]) desc, (lower(u.name) like _words[1] || '%') desc, u.name, u.code) rn
            from public.units u left join public.customers c on c.id = u.customer_id
           where not coalesce(c.is_own_company, false)
             and not exists (select 1 from unnest(_words) w
                   where lower(concat_ws(' ', u.code, u.name, u.alias_name, c.name, u.billing_city)) not like '%' || w || '%')) h
   where h.rn <= 30), '[]'::jsonb);
end $$;

create or replace function public.client_login_save(_id uuid, _name text, _mobile text, _units uuid[])
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare _old public.client_portal_users; _uid uuid := _id; _n text := btrim(coalesce(_name, '')); _want uuid[]; _added int; _removed int;
begin
  perform public._client_login_guard();
  if length(_n) not between 2 and 120 then raise exception 'Enter the person''s name.'; end if;
  if coalesce(_mobile, '') !~ '^[6-9]\d{9}$' then raise exception 'Enter a 10-digit mobile number.'; end if;
  _want := array(select distinct x from unnest(coalesce(_units, '{}'::uuid[])) x where x is not null);
  if cardinality(_want) = 0 then raise exception 'Choose at least one site.'; end if;
  if (select count(*) from public.units u left join public.customers c on c.id = u.customer_id
       where u.id = any(_want) and not coalesce(c.is_own_company, false)) <> cardinality(_want) then
    raise exception 'One of the sites is not a client site.';
  end if;
  if exists (select 1 from public.client_portal_users where mobile = _mobile and id is distinct from _id) then
    raise exception 'This mobile number already has a client login.';
  end if;
  if _id is null then
    insert into public.client_portal_users(name, mobile, created_by) values (_n, _mobile, public.current_user_candidate_id()) returning id into _uid;
  else
    select * into _old from public.client_portal_users where id = _id for update;
    if _old.id is null then raise exception 'This client login was not found.'; end if;
    update public.client_portal_users set name = _n, mobile = _mobile, updated_at = now() where id = _id;
    if _old.mobile <> _mobile then
      update public.client_portal_sessions set revoked_at = now() where user_id = _id and revoked_at is null;
    end if;
  end if;
  delete from public.client_portal_user_units where user_id = _uid and unit_id <> all(_want);
  get diagnostics _removed = row_count;
  insert into public.client_portal_user_units(user_id, unit_id, added_by)
  select _uid, x, public.current_user_candidate_id() from unnest(_want) x on conflict do nothing;
  get diagnostics _added = row_count;
  perform public._client_login_log(case when _id is null then 'create' else 'update' end, _uid,
    jsonb_build_object('note', case when _id is null then 'Client login added' else 'Client login changed' end,
      'mobile_changed', _id is not null and _old.mobile <> _mobile, 'sites_added', _added, 'sites_removed', _removed,
      'sites', (select jsonb_agg(u.code order by u.code) from public.units u where u.id = any(_want))));
  return _uid;
end $$;

-- A new random 8-digit code, returned once and stored only as a bcrypt hash. Ends every open session.
create or replace function public.client_login_new_code(_id uuid)
returns text language plpgsql volatile security definer set search_path = public, extensions as $$
declare _u public.client_portal_users; _b bytea; _n bigint; _code text;
begin
  perform public._client_login_guard();
  select * into _u from public.client_portal_users where id = _id for update;
  if _u.id is null then raise exception 'This client login was not found.'; end if;
  loop
    _b := gen_random_bytes(4);
    _n := get_byte(_b, 0)::bigint * 16777216 + get_byte(_b, 1) * 65536 + get_byte(_b, 2) * 256 + get_byte(_b, 3);
    continue when _n >= 4200000000;  -- keeps every code equally likely
    _code := lpad((_n % 100000000)::text, 8, '0');
    exit when position(_code in _u.mobile) = 0 and _code !~ '^(\d)\1+$';
  end loop;
  insert into public.client_portal_codes(user_id, code_hash, set_by, set_at)
  values (_id, crypt(_code, gen_salt('bf', 10)), public.current_user_candidate_id(), now())
  on conflict (user_id) do update set code_hash = excluded.code_hash, set_by = excluded.set_by, set_at = excluded.set_at;
  update public.client_portal_sessions set revoked_at = now() where user_id = _id and revoked_at is null;
  update public.client_portal_attempts set cleared = true where mobile = _u.mobile and not ok and not cleared;
  perform public._client_login_log('update', _id, jsonb_build_object('note', 'New client code made'));
  return _code;
end $$;

create or replace function public.client_login_set_active(_id uuid, _active boolean)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  perform public._client_login_guard();
  update public.client_portal_users set active = coalesce(_active, false), updated_at = now() where id = _id;
  if not found then raise exception 'This client login was not found.'; end if;
  if not coalesce(_active, false) then
    update public.client_portal_sessions set revoked_at = now() where user_id = _id and revoked_at is null;
  end if;
  perform public._client_login_log('update', _id, jsonb_build_object('note', case when _active then 'Client login switched on' else 'Client login switched off' end));
end $$;

create or replace function public.client_login_close_query(_id uuid)
returns void language plpgsql volatile security definer set search_path = public as $$
declare _user uuid;
begin
  perform public._client_login_guard();
  update public.client_attendance_reviews set closed_at = now(), closed_by = public.current_user_candidate_id()
   where id = _id and status = 'query' and closed_at is null returning portal_user_id into _user;
  if _user is null then raise exception 'This query is already closed.'; end if;
  perform public._client_login_log('update', _user, jsonb_build_object('note', 'Client query closed', 'review_id', _id));
end $$;

-- The badge on the attendance sheet: anyone who may open that site's attendance.
create or replace function public.client_sheet_review(_unit uuid, _start date, _end date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not coalesce(public.current_user_is_backoffice(), false)
     or not coalesce(public.current_user_module_access('attendance', 'view'), false)
     or not (public.is_admin_user() or coalesce(public.current_user_office_all_sites(), false)
             or _unit = any(coalesce(public.current_user_unit_ids(), '{}'::uuid[]))) then
    return null;
  end if;
  return (select jsonb_build_object('status', r.status, 'note', r.note, 'at', r.created_at, 'by', u.name, 'closed', r.closed_at is not null,
                   'changed', r.fingerprint <> public._client_sheet_fingerprint(_unit, _start, _end))
            from public.client_attendance_reviews r join public.client_portal_users u on u.id = r.portal_user_id
           where r.unit_id = _unit and r.period_start = _start and r.period_end = _end
           order by r.created_at desc, r.id limit 1);
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('client_portal_login','_client_portal_user','_client_portal_user_for_unit','_client_sheet_entries','_client_sheet_fingerprint',
               '_client_sheet_approved','_client_review_json','client_portal_home','client_portal_site','client_portal_attendance','client_portal_review','client_portal_logout',
               'current_user_can_manage_client_logins','_client_login_guard','_client_login_log','client_login_overview','client_login_sites','client_login_save',
               'client_login_new_code','client_login_set_active','client_login_close_query','client_sheet_review') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.client_portal_login(text, text, text, text), public.client_portal_home(text), public.client_portal_site(text, uuid),
  public.client_portal_attendance(text, uuid, date, date), public.client_portal_review(text, uuid, date, date, text, text, text),
  public.client_portal_logout(text) to service_role;
grant execute on function public.current_user_can_manage_client_logins(), public.client_login_overview(), public.client_login_sites(text),
  public.client_login_save(uuid, text, text, uuid[]), public.client_login_new_code(uuid), public.client_login_set_active(uuid, boolean),
  public.client_login_close_query(uuid), public.client_sheet_review(uuid, date, date) to authenticated;
