-- Managers (e.g. the Transport Manager) ask Recruitment for a new hire or a rehire.
-- Recruitment accepts (a new opening is created, or HR starts the rehire) or declines with a note.
create table if not exists public.rec_hire_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text unique,
  kind text not null default 'new' check (kind in ('new','rehire')),
  requested_by uuid not null references public.candidates(id),
  requested_by_user uuid not null default auth.uid(),
  designation_id uuid references public.designations(id),
  department_id uuid references public.departments(id),
  branch_id uuid references public.branches(id),
  positions integer not null default 1 check (positions between 1 and 200),
  rehire_candidate_id uuid references public.candidates(id),
  needed_by date,
  reason text not null default '',
  notes text not null default '',
  status text not null default 'requested' check (status in ('requested','accepted','declined','cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '',
  opening_id uuid references public.rec_openings(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create sequence if not exists public.rec_hire_request_no_seq start 1001;
create index if not exists rec_hire_requests_status_idx on public.rec_hire_requests(status, created_at desc);
create index if not exists rec_hire_requests_by_idx on public.rec_hire_requests(requested_by, created_at desc);

alter table public.rec_hire_requests enable row level security;
revoke insert, update, delete on public.rec_hire_requests from anon, authenticated;
revoke all on public.rec_hire_requests from anon;
grant select on public.rec_hire_requests to authenticated;
drop policy if exists rec_hire_requests_read on public.rec_hire_requests;
create policy rec_hire_requests_read on public.rec_hire_requests for select to authenticated
  using (requested_by = (select public.current_user_candidate_id()) or (select public.current_user_can_recruit()));

drop trigger if exists zz_audit on public.rec_hire_requests;
create trigger zz_audit after insert or update or delete on public.rec_hire_requests
  for each row execute function public.audit_row_change('recruitment');

create or replace function public.rec_request_hire(_kind text, _designation uuid, _positions integer, _reason text,
  _notes text default '', _needed_by date default null, _branch uuid default null, _rehire_candidate uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me record; newid uuid; u uuid; dname text; label text; former record; former_label text := '';
begin
  if not public.is_current_employee_active() or not (public.is_admin_user() or public.current_user_is_backoffice()) then
    raise exception 'Hiring requests are raised by staff managers' using errcode = '42501';
  end if;
  if _kind not in ('new','rehire') then raise exception 'Choose new hire or rehire' using errcode = '22023'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Say why the person is needed' using errcode = '22023'; end if;
  select c.id, c.full_name, c.employee_code, c.department_id into me from candidates c where c.id = public.current_user_candidate_id();
  if me.id is null then raise exception 'Your employee record was not found' using errcode = '42501'; end if;
  if _kind = 'rehire' then
    if _rehire_candidate is null then raise exception 'Choose the former employee to rehire' using errcode = '22023'; end if;
    select c.id, c.full_name, c.employee_code, c.designation_id, c.no_hire, c.is_enabled, c.status into former from candidates c where c.id = _rehire_candidate;
    if former.id is null then raise exception 'Former employee not found' using errcode = '22023'; end if;
    if coalesce(former.no_hire, false) then raise exception '% is marked do-not-rehire', former.full_name using errcode = '22023'; end if;
    if former.is_enabled and former.status in ('active','approved') then raise exception '% is still working — no rehire needed', former.full_name using errcode = '22023'; end if;
    former_label := former.full_name || coalesce(' (' || former.employee_code || ')', '');
    _designation := coalesce(_designation, former.designation_id);
    _positions := 1;
  end if;
  if _designation is null then raise exception 'Choose the designation' using errcode = '22023'; end if;
  select name into dname from designations where id = _designation;
  insert into rec_hire_requests(request_no, kind, requested_by, designation_id, department_id, branch_id, positions,
    rehire_candidate_id, needed_by, reason, notes)
  values ('HR-' || nextval('rec_hire_request_no_seq'), _kind, me.id, _designation, me.department_id, _branch,
    greatest(1, coalesce(_positions, 1)), _rehire_candidate, _needed_by, trim(_reason), coalesce(trim(_notes), ''))
  returning id into newid;
  label := case when _kind = 'rehire' then 'Rehire ' || former_label || ' as ' || coalesce(dname, 'staff')
                else greatest(1, coalesce(_positions,1)) || ' × ' || coalesce(dname, 'staff') end;
  for u in select user_id from public.user_ids_with_module_access('recruitment', 'edit') loop
    perform public.rec_notify(u, 'recruitment', 'Hiring request · ' || label,
      me.full_name || ' asked for ' || label || '. Reason: ' || left(trim(_reason), 140),
      '/admin/hr/recruitment/openings?requests=1', newid);
  end loop;
  return newid;
end $$;

create or replace function public.rec_hire_request_decide(_id uuid, _accept boolean, _note text default '',
  _billing_class text default 'non_billable', _workforce_class text default 'white_collar', _title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r rec_hire_requests; op uuid; dname text; req_user uuid; former_name text;
begin
  if not (public.current_user_is_super_admin() or public.current_user_module_access('recruitment', 'edit')) then
    raise exception 'Only Recruitment can decide hiring requests' using errcode = '42501';
  end if;
  select * into r from rec_hire_requests where id = _id for update;
  if r.id is null or r.status <> 'requested' then raise exception 'This request is no longer waiting' using errcode = '22023'; end if;
  if not _accept and coalesce(trim(_note), '') = '' then raise exception 'Give a reason the manager will see' using errcode = '22023'; end if;
  select name into dname from designations where id = r.designation_id;
  select full_name into former_name from candidates where id = r.rehire_candidate_id;
  if _accept and r.kind = 'new' then
    insert into rec_openings(title, designation_id, department_id, branch_id, positions, description, status, created_by, billing_class, workforce_class)
    values (coalesce(nullif(trim(_title), ''), dname, 'New position'), r.designation_id, r.department_id, r.branch_id, r.positions,
      'From hiring request ' || r.request_no || ': ' || r.reason || case when r.notes <> '' then E'\n' || r.notes else '' end,
      'open', auth.uid(), _billing_class, _workforce_class)
    returning id into op;
  end if;
  update rec_hire_requests set status = case when _accept then 'accepted' else 'declined' end, decided_by = auth.uid(), decided_at = now(),
    decision_note = coalesce(trim(_note), ''), opening_id = op, updated_at = now() where id = _id;
  req_user := r.requested_by_user;
  perform public.rec_notify(req_user, 'recruitment',
    'Hiring request ' || r.request_no || case when _accept then ' accepted' else ' declined' end,
    case when not _accept then 'Reason: ' || trim(_note)
         when r.kind = 'rehire' then 'HR will start the rehire of ' || coalesce(former_name, 'the person') || '.' || coalesce(' ' || nullif(trim(_note), ''), '')
         else 'An opening for ' || coalesce(dname, 'the position') || ' is now open — you can refer people from your dashboard.' || coalesce(' ' || nullif(trim(_note), ''), '') end,
    '/admin/dashboard', _id);
  return coalesce(op, _id);
end $$;

create or replace function public.rec_hire_request_cancel(_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update rec_hire_requests set status = 'cancelled', updated_at = now()
  where id = _id and status = 'requested' and requested_by = public.current_user_candidate_id();
  if not found then raise exception 'Only your own waiting requests can be cancelled' using errcode = '22023'; end if;
end $$;

-- Waiting requests for recruiters, as a "My pending" extension (counted by my_pending_optional_count).
create or replace function public.rec_hire_requests_to_review()
returns integer language sql stable security definer set search_path = public as $$
  select case when public.current_user_is_super_admin() or public.current_user_module_access('recruitment', 'edit')
    then (select count(*)::int from rec_hire_requests where status = 'requested') else 0 end;
$$;

revoke all on function public.rec_request_hire(text, uuid, integer, text, text, date, uuid, uuid) from public, anon;
revoke all on function public.rec_hire_request_decide(uuid, boolean, text, text, text, text) from public, anon;
revoke all on function public.rec_hire_request_cancel(uuid) from public, anon;
revoke all on function public.rec_hire_requests_to_review() from public, anon;
grant execute on function public.rec_request_hire(text, uuid, integer, text, text, date, uuid, uuid) to authenticated;
grant execute on function public.rec_hire_request_decide(uuid, boolean, text, text, text, text) to authenticated;
grant execute on function public.rec_hire_request_cancel(uuid) to authenticated;
grant execute on function public.rec_hire_requests_to_review() to authenticated;
