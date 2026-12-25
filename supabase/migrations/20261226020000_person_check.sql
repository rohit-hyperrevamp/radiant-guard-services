-- Aadhaar first: before anyone is added, one server check says whether this person is already in the records.
-- Only people who may add employees can ask; every check is logged (last 4 digits only) and limited to 60 in
-- 10 minutes. The answer never carries an Aadhaar, mobile, PAN or bank value.

create table if not exists public.person_checks (
  id uuid primary key default gen_random_uuid(),
  checked_by uuid,
  checked_by_candidate uuid,
  kind text not null check (kind in ('aadhaar', 'mobile', 'name')),
  last4 text not null default '',
  verdict text not null default '',
  found_candidate_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists person_checks_by_time on public.person_checks (checked_by, created_at desc);
alter table public.person_checks enable row level security;
revoke all on public.person_checks from public, anon, authenticated;
grant select on public.person_checks to authenticated;
drop policy if exists "Super Admin reads person checks" on public.person_checks;
create policy "Super Admin reads person checks" on public.person_checks for select to authenticated
  using ((select public.current_user_is_super_admin()));
drop policy if exists staff_data_gate on public.person_checks;
create policy staff_data_gate on public.person_checks as restrictive for select to authenticated
  using ((select public.current_user_is_backoffice()));
drop trigger if exists zz_audit on public.person_checks;
create trigger zz_audit after insert or update or delete on public.person_checks
  for each row execute function public.audit_row_change('Employees');

-- 0 blacklisted, 1 working, 2 being added, 3 left.
create or replace function public._person_group(_no_hire boolean, _status text, _enabled boolean)
returns int language sql immutable set search_path to 'public' as $$
  select case when _no_hire then 0
              when _status in ('draft', 'pending', 'rejected') then 2
              when _status = 'inactive' or (_status = 'active' and not coalesce(_enabled, true)) then 3
              else 1 end;
$$;
revoke all on function public._person_group(boolean, text, boolean) from public, anon, authenticated;

-- Who this number belongs to. Several old records of one person give ONE answer:
-- blacklisted anywhere > working now > being added > left > new.
create or replace function public.person_check(_aadhaar text default null, _mobile text default null, _exclude uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  a text := regexp_replace(coalesce(_aadhaar, ''), '\D', '', 'g');
  m text := right(regexp_replace(coalesce(_mobile, ''), '\D', '', 'g'), 10);
  k text; v text := 'new'; p record; pid uuid; n int := 0; hits uuid[]; recs jsonb := '[]'::jsonb; req record; res jsonb;
begin
  if auth.uid() is null or not public.current_user_can_submit_onboarding() then
    raise exception 'You do not have permission to add employees' using errcode = '42501';
  end if;
  if a <> '' then
    if length(a) <> 12 then raise exception 'Aadhaar number must be 12 digits'; end if;
    k := 'aadhaar';
  else
    if length(m) <> 10 then raise exception 'Mobile number must be 10 digits'; end if;
    k := 'mobile';
  end if;
  if (select count(*) from public.person_checks c where c.checked_by = auth.uid() and c.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Too many checks in a short time. Please wait 10 minutes and try again.';
  end if;

  select coalesce(array_agg(c.id), '{}') into hits from public.candidates c
   where c.id is distinct from _exclude
     and ((k = 'aadhaar' and c.aadhaar_number in (a, substr(a, 1, 4) || ' ' || substr(a, 5, 4) || ' ' || substr(a, 9, 4)))
       or (k = 'mobile' and c.mobile = m));
  n := cardinality(hits);

  if n > 0 then
    select c.id, c.full_name, c.employee_code, c.candidate_code, c.status, c.unit_id, c.offboarded_at, c.created_by,
           u.name as site, u.code as site_code, public._person_group(c.no_hire, c.status, c.is_enabled) as grp,
           (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
              then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
             where d.value ->> 'key' = 'resignation_letter' and coalesce(d.value ->> 'file_url', '') <> '' limit 1) as resignation_url,
           (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
              then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
             where d.value ->> 'key' = 'id_card_photo' and coalesce(d.value ->> 'file_url', '') <> '' limit 1) as id_card_url
      into p
      from public.candidates c left join public.units u on u.id = c.unit_id
     where c.id = any (hits)
     order by grp, coalesce(c.offboarded_at, c.updated_at, c.created_at) desc nulls last, c.created_at desc limit 1;
    pid := p.id;
    v := (array['blocked', 'active', 'in_progress', 'left'])[p.grp + 1];
    select coalesce(jsonb_agg(x order by x.at desc nulls last), '[]'::jsonb) into recs from (
      select c.employee_code, c.status, u.name as last_site, c.offboarded_at as left_on, coalesce(c.offboarded_at, c.updated_at, c.created_at) as at
        from public.candidates c left join public.units u on u.id = c.unit_id
       where c.id = any (hits) and c.id <> p.id order by 5 desc nulls last limit 5) x;
    select r.id, r.request_number into req from public.rehire_requests r
     where r.status in ('pending', 'approved') and (r.previous_candidate_id = any (hits)
        or (k = 'aadhaar' and r.aadhaar_number = a))
     order by r.created_at desc limit 1;
  end if;

  insert into public.person_checks (checked_by, checked_by_candidate, kind, last4, verdict, found_candidate_id)
  values (auth.uid(), public.current_user_candidate_id(), k, right(case when k = 'aadhaar' then a else m end, 4), v,
          pid);

  res := jsonb_build_object('verdict', v, 'by', k);
  if n > 0 then
    res := res || jsonb_build_object(
      'person', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'employee_code', p.employee_code,
        'candidate_code', p.candidate_code, 'status', p.status, 'unit_id', p.unit_id, 'last_site', p.site,
        'site_code', p.site_code, 'left_on', p.offboarded_at, 'mine', coalesce(p.created_by = auth.uid(), false),
        'temporary', p.employee_code ~ '^TEMP[0-9]+$',
        'resignation_url', case when v = 'left' then p.resignation_url end,
        'id_card_url', case when v = 'left' then p.id_card_url end),
      'other_records', recs,
      'block_reason', case when v = 'blocked' then public.rehire_block_reason(p.id) end,
      'open_rehire', case when req.id is not null then jsonb_build_object('id', req.id, 'request_number', req.request_number) end);
  end if;
  return res;
end $$;
revoke all on function public.person_check(text, text, uuid) from public, anon;
grant execute on function public.person_check(text, text, uuid) to authenticated;

-- Neither number at hand (a name on an attendance sheet): people with exactly this name, so the same person is not
-- added twice. Name, ID, site and status only.
create or replace function public.person_same_name(_full_name text)
returns table(id uuid, full_name text, employee_code text, last_site text, working boolean, blocked boolean)
language plpgsql security definer set search_path to 'public' as $$
declare nm text := lower(regexp_replace(btrim(coalesce(_full_name, '')), '\s+', ' ', 'g'));
begin
  if auth.uid() is null or not public.current_user_can_submit_onboarding() then
    raise exception 'You do not have permission to add employees' using errcode = '42501';
  end if;
  if length(nm) < 3 then return; end if;
  if (select count(*) from public.person_checks c where c.checked_by = auth.uid() and c.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Too many checks in a short time. Please wait 10 minutes and try again.';
  end if;
  insert into public.person_checks (checked_by, checked_by_candidate, kind) values (auth.uid(), public.current_user_candidate_id(), 'name');
  return query
    select c.id, c.full_name, c.employee_code, u.name, public._person_group(false, c.status, c.is_enabled) = 1, coalesce(c.no_hire, false)
      from public.candidates c left join public.units u on u.id = c.unit_id
     where lower(regexp_replace(btrim(c.full_name), '\s+', ' ', 'g')) = nm and c.status not in ('draft', 'pending', 'rejected')
     order by public._person_group(false, c.status, c.is_enabled), c.created_at desc limit 6;
end $$;
revoke all on function public.person_same_name(text) from public, anon;
grant execute on function public.person_same_name(text) to authenticated;

-- The older lookup answered any signed-in user, and gave the newest record even when an older one is still working.
-- Same shape, now only for people who add or approve employees, and the working record comes first.
create or replace function public.find_rehire_candidate_by_aadhaar(_aadhaar text)
returns table(id uuid, full_name text, employee_code text, candidate_code text, mobile text, status text, aadhaar_number text, unit_id uuid, resignation_url text, id_card_url text)
language sql stable security definer set search_path to 'public' as $$
  select c.id, c.full_name, c.employee_code, c.candidate_code, c.mobile, c.status, c.aadhaar_number, c.unit_id,
    (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
        then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
      where d.value ->> 'key' = 'resignation_letter' and coalesce(d.value ->> 'file_url', '') <> '' limit 1),
    (select d.value ->> 'file_url' from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details -> 'exit_documents') = 'array'
        then c.offboarding_details -> 'exit_documents' else '[]'::jsonb end) d
      where d.value ->> 'key' = 'id_card_photo' and coalesce(d.value ->> 'file_url', '') <> '' limit 1)
  from public.candidates c, (select regexp_replace(coalesce(_aadhaar, ''), '\D', '', 'g') as a) q
  where length(q.a) = 12
    and c.aadhaar_number in (q.a, substr(q.a, 1, 4) || ' ' || substr(q.a, 5, 4) || ' ' || substr(q.a, 9, 4))
    and (public.current_user_can_submit_onboarding() or public.current_user_can_approve_onboarding()
         or public.current_user_can_recruit() or public.current_user_module_access('employees', 'edit'))
  order by c.no_hire desc, (c.status in ('active', 'approved') and coalesce(c.is_enabled, true)) desc, c.created_at desc
  limit 1;
$$;
revoke all on function public.find_rehire_candidate_by_aadhaar(text) from public, anon;
grant execute on function public.find_rehire_candidate_by_aadhaar(text) to authenticated;

-- A rehire started from the mobile number carries the person's own saved Aadhaar and mobile, filled here so
-- the screen never has to see them. One open request per person.
create or replace function public.rehire_requests_fill_person()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare c record;
begin
  if new.previous_candidate_id is null then return new; end if;
  select aadhaar_number, mobile, full_name into c from public.candidates where id = new.previous_candidate_id;
  if coalesce(new.aadhaar_number, '') = '' then new.aadhaar_number := coalesce(regexp_replace(c.aadhaar_number, '\D', '', 'g'), ''); end if;
  if coalesce(new.mobile, '') = '' then new.mobile := coalesce(c.mobile, ''); end if;
  if coalesce(new.full_name, '') = '' then new.full_name := coalesce(c.full_name, ''); end if;
  if exists (select 1 from public.rehire_requests r where r.previous_candidate_id = new.previous_candidate_id
              and r.status in ('pending', 'approved') and r.id is distinct from new.id) then
    raise exception 'A rehire request for this person is already waiting for approval.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.rehire_requests_fill_person() from public, anon, authenticated;
drop trigger if exists a1_rehire_requests_fill_person on public.rehire_requests;
create trigger a1_rehire_requests_fill_person before insert on public.rehire_requests
  for each row execute function public.rehire_requests_fill_person();
