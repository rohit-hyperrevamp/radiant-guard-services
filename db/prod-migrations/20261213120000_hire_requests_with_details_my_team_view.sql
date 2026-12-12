-- Managers' hiring requests can carry the person's basic details (a driver the Transport Manager already found).
-- Recruitment accepts → opening + a prefilled applicant (rec_candidates) → interviews / "Fill employee details" →
-- offer approval (Workflow Manager: recruitment_onboarding) → employee created → phone login works. Managers never
-- onboard anyone themselves. My Team (department heads) also lists the transport drivers a manager leads and opens a
-- read-only person card.

alter table public.rec_hire_requests
  add column if not exists candidate_details jsonb not null default '{}'::jsonb,
  add column if not exists rec_candidate_id uuid references public.rec_candidates(id);

-- Only these keys are kept from the manager's form (no Aadhaar / PAN / bank: those are filled by Recruitment).
create or replace function public._hire_request_clean_details(_d jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(k, to_jsonb(left(trim(v), 300))), '{}'::jsonb)
  from jsonb_each_text(coalesce(_d, '{}'::jsonb)) e(k, v)
  where k in ('full_name','mobile','email','date_of_birth','gender','father_name','present_address1','present_city',
              'experience_years','licence_number','licence_type','expected_salary','languages','notes')
    and coalesce(trim(v), '') <> '';
$$;

drop function if exists public.rec_request_hire(text, uuid, integer, text, text, date, uuid, uuid);
create or replace function public.rec_request_hire(_kind text, _designation uuid, _positions integer, _reason text,
  _notes text default '', _needed_by date default null, _branch uuid default null, _rehire_candidate uuid default null,
  _details jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me record; newid uuid; u uuid; dname text; label text; former record; former_label text := '';
  det jsonb := public._hire_request_clean_details(_details); m text; who text;
begin
  if not public.is_current_employee_active() or not (public.is_admin_user() or public.current_user_is_backoffice()) then
    raise exception 'Hiring requests are raised by staff managers' using errcode = '42501';
  end if;
  if _kind not in ('new','rehire') then raise exception 'Choose new hire or rehire' using errcode = '22023'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Say why the person is needed' using errcode = '22023'; end if;
  select c.id, c.full_name, c.employee_code, c.department_id into me from candidates c where c.id = public.current_user_candidate_id();
  if me.id is null then raise exception 'Your employee record was not found' using errcode = '42501'; end if;
  if _kind = 'rehire' then
    det := '{}'::jsonb;
    if _rehire_candidate is null then raise exception 'Choose the former employee to rehire' using errcode = '22023'; end if;
    select c.id, c.full_name, c.employee_code, c.designation_id, c.no_hire, c.is_enabled, c.status into former from candidates c where c.id = _rehire_candidate;
    if former.id is null then raise exception 'Former employee not found' using errcode = '22023'; end if;
    if coalesce(former.no_hire, false) then raise exception '% is marked do-not-rehire', former.full_name using errcode = '22023'; end if;
    if former.is_enabled and former.status in ('active','approved') then raise exception '% is still working — no rehire needed', former.full_name using errcode = '22023'; end if;
    former_label := former.full_name || coalesce(' (' || former.employee_code || ')', '');
    _designation := coalesce(_designation, former.designation_id);
    _positions := 1;
  elsif det <> '{}'::jsonb then
    -- A named person: name + 10-digit mobile required, one position, not already working or in the pipeline.
    m := right(regexp_replace(coalesce(det->>'mobile', ''), '\D', '', 'g'), 10);
    if coalesce(det->>'full_name', '') = '' or length(m) < 10 then
      raise exception 'Give the person''s name and 10-digit mobile' using errcode = '22023';
    end if;
    det := det || jsonb_build_object('mobile', m);
    if exists (select 1 from candidates c where right(regexp_replace(coalesce(c.mobile,''), '\D', '', 'g'), 10) = m and c.is_enabled and c.status in ('active','approved')) then
      raise exception 'This mobile already belongs to a working employee' using errcode = '22023';
    end if;
    if exists (select 1 from candidates c where right(regexp_replace(coalesce(c.mobile,''), '\D', '', 'g'), 10) = m and c.employee_code is not null) then
      raise exception 'This person worked here before — use Request rehire instead' using errcode = '22023';
    end if;
    if exists (select 1 from rec_candidates r where r.mobile = m and r.stage not in ('rejected','withdrawn')) then
      raise exception 'This person is already with Recruitment' using errcode = '22023';
    end if;
    if exists (select 1 from rec_hire_requests h where h.status = 'requested' and h.candidate_details->>'mobile' = m) then
      raise exception 'A request for this person is already waiting' using errcode = '22023';
    end if;
    _positions := 1;
  end if;
  if _designation is null then raise exception 'Choose the designation' using errcode = '22023'; end if;
  select name into dname from designations where id = _designation;
  insert into rec_hire_requests(request_no, kind, requested_by, designation_id, department_id, branch_id, positions,
    rehire_candidate_id, needed_by, reason, notes, candidate_details)
  values ('HR-' || nextval('rec_hire_request_no_seq'), _kind, me.id, _designation, me.department_id, _branch,
    greatest(1, coalesce(_positions, 1)), _rehire_candidate, _needed_by, trim(_reason), coalesce(trim(_notes), ''), det)
  returning id into newid;
  who := det->>'full_name';
  label := case when _kind = 'rehire' then 'Rehire ' || former_label || ' as ' || coalesce(dname, 'staff')
                when who is not null then coalesce(dname, 'staff') || ' · ' || who
                else greatest(1, coalesce(_positions,1)) || ' × ' || coalesce(dname, 'staff') end;
  for u in select user_id from public.user_ids_with_module_access('recruitment', 'edit') loop
    perform public.rec_notify(u, 'recruitment', 'Hiring request · ' || label,
      me.full_name || ' asked for ' || label || case when who is not null then ' (details filled in)' else '' end
        || '. Reason: ' || left(trim(_reason), 140),
      '/admin/hr/recruitment/openings?requests=1', newid);
  end loop;
  return newid;
end $$;

create or replace function public.rec_hire_request_decide(_id uuid, _accept boolean, _note text default '',
  _billing_class text default 'non_billable', _workforce_class text default 'white_collar', _title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r rec_hire_requests; op uuid; dname text; req_user uuid; former_name text; me record; rc uuid; d jsonb; who text;
begin
  if not (public.current_user_is_super_admin() or public.current_user_module_access('recruitment', 'edit')) then
    raise exception 'Only Recruitment can decide hiring requests' using errcode = '42501';
  end if;
  select * into r from rec_hire_requests where id = _id for update;
  if r.id is null or r.status <> 'requested' then raise exception 'This request is no longer waiting' using errcode = '22023'; end if;
  if not _accept and coalesce(trim(_note), '') = '' then raise exception 'Give a reason the manager will see' using errcode = '22023'; end if;
  select name into dname from designations where id = r.designation_id;
  select full_name into former_name from candidates where id = r.rehire_candidate_id;
  d := coalesce(r.candidate_details, '{}'::jsonb); who := d->>'full_name';
  if _accept and r.kind = 'new' then
    insert into rec_openings(title, designation_id, department_id, branch_id, positions, description, status, created_by, billing_class, workforce_class)
    values (coalesce(nullif(trim(_title), ''), dname, 'New position'), r.designation_id, r.department_id, r.branch_id, r.positions,
      'From hiring request ' || r.request_no || ': ' || r.reason || case when r.notes <> '' then E'\n' || r.notes else '' end,
      'open', auth.uid(), _billing_class, _workforce_class)
    returning id into op;
    if who is not null then
      if exists (select 1 from rec_candidates x where x.mobile = d->>'mobile' and x.stage not in ('rejected','withdrawn')) then
        raise exception 'This person is already with Recruitment' using errcode = '22023';
      end if;
      select c.full_name, c.employee_code into me from candidates c where c.id = r.requested_by;
      insert into rec_candidates(full_name, mobile, email, current_location, experience_years, source, referred_by, opening_id, notes, stage, created_by, employee_details)
      values (who, d->>'mobile', coalesce(d->>'email', ''), coalesce(d->>'present_city', ''),
        coalesce(case when d->>'experience_years' ~ '^\d+(\.\d+)?$' then (d->>'experience_years')::numeric end, 0),
        'Manager request', me.full_name || coalesce(' (' || me.employee_code || ')', ''), op,
        concat_ws(E'\n', 'Hiring request ' || r.request_no || ': ' || r.reason,
          case when d ? 'licence_number' or d ? 'licence_type' then 'Driving licence: ' || concat_ws(' · ', d->>'licence_type', d->>'licence_number') end,
          case when d ? 'expected_salary' then 'Expected salary: ' || (d->>'expected_salary') end,
          case when d ? 'languages' then 'Languages: ' || (d->>'languages') end,
          nullif(d->>'notes', ''), nullif(r.notes, '')),
        'new', auth.uid(),
        (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(d) e(k, v)
          where k in ('date_of_birth','gender','father_name','present_address1','present_city')))
      returning id into rc;
      insert into rec_events(candidate_id, event, details) values (rc, 'referred', 'From hiring request ' || r.request_no || ' by ' || me.full_name);
    end if;
  end if;
  update rec_hire_requests set status = case when _accept then 'accepted' else 'declined' end, decided_by = auth.uid(), decided_at = now(),
    decision_note = coalesce(trim(_note), ''), opening_id = op, rec_candidate_id = rc, updated_at = now() where id = _id;
  req_user := r.requested_by_user;
  perform public.rec_notify(req_user, 'recruitment',
    'Hiring request ' || r.request_no || case when _accept then ' accepted' else ' declined' end,
    case when not _accept then 'Reason: ' || trim(_note)
         when r.kind = 'rehire' then 'HR will start the rehire of ' || coalesce(former_name, 'the person') || '.' || coalesce(' ' || nullif(trim(_note), ''), '')
         when who is not null then who || ' is now with Recruitment. After the offer is approved they become an employee and can log in.' || coalesce(' ' || nullif(trim(_note), ''), '')
         else 'An opening for ' || coalesce(dname, 'the position') || ' is now open.' || coalesce(' ' || nullif(trim(_note), ''), '') end,
    '/admin/dashboard', _id);
  return coalesce(rc, op, _id);
end $$;

-- Progress of my own requests (the requester cannot read rec_candidates): where the named person is in hiring.
create or replace function public.rec_my_hire_request_progress()
returns table(request_id uuid, stage text, employee_code text)
language sql stable security definer set search_path = public as $$
  select h.id, rc.stage, e.employee_code
  from rec_hire_requests h
  join rec_candidates rc on rc.id = h.rec_candidate_id
  left join candidates e on e.id = rc.employee_candidate_id
  where h.requested_by = public.current_user_candidate_id() or public.current_user_can_recruit();
$$;

-- My Team: department heads see their department; a transport manager also sees the drivers they lead.
create or replace function public.dashboard_department_team(_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date, _search text DEFAULT ''::text, _filter text DEFAULT 'all'::text, _page integer DEFAULT 0)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH me AS MATERIALIZED (
 SELECT (select auth.uid()) uid,(select current_user_candidate_id()) cid,
 (select guard_absence_access_allowed()) active,
 (select current_user_explicit_permission('dashboard','w_my_team','view')) widget
), departments_owned AS MATERIALIZED (
 SELECT d.id,d.name FROM departments d JOIN candidates h ON h.id=d.head_candidate_id CROSS JOIN me
 WHERE me.uid IS NOT NULL AND me.active AND me.widget IS DISTINCT FROM false
 AND d.enabled AND h.id=me.cid AND h.is_enabled AND h.status IN ('active','approved')
), team AS MATERIALIZED (
 SELECT t.driver_id id FROM transport_team_members t CROSS JOIN me
 WHERE me.uid IS NOT NULL AND me.active AND me.widget IS DISTINCT FROM false AND t.manager_id=me.cid
), roster AS MATERIALIZED (
 SELECT c.id,c.full_name,c.employee_code,coalesce(dp.name,'') department,g.name designation
 FROM candidates c LEFT JOIN departments dp ON dp.id=c.department_id
 LEFT JOIN designations g ON g.id=c.designation_id
 WHERE c.is_enabled AND c.status IN ('active','approved') AND c.id<>(SELECT cid FROM me)
 AND (c.department_id IN (SELECT id FROM departments_owned) OR c.id IN (SELECT id FROM team))
), marks AS (
 SELECT e.candidate_id,bool_or(coalesce(ac.counts_as_present,false) OR e.ot_hours>0 OR e.code IN ('ED','OT')) present
 FROM attendance_entries e JOIN roster r ON r.id=e.candidate_id LEFT JOIN attendance_codes ac ON ac.code=e.code
 WHERE e.entry_date=_date GROUP BY e.candidate_id
), people AS MATERIALIZED (
 SELECT r.*,p.check_in_at,p.check_out_at,(p.check_in_at IS NOT NULL OR coalesce(m.present,false)) present
 FROM roster r LEFT JOIN marks m ON m.candidate_id=r.id
 LEFT JOIN self_attendance_punches p ON p.candidate_id=r.id AND p.punch_date=_date
), filtered AS MATERIALIZED (
 SELECT * FROM people WHERE CASE _filter WHEN 'present' THEN present WHEN 'absent' THEN NOT present ELSE true END
 AND NOT EXISTS(SELECT 1 FROM regexp_split_to_table(trim(_search),'\s+') w WHERE w<>'' AND concat_ws(' ',full_name,employee_code,designation,department) NOT ILIKE '%'||w||'%')
), page_rows AS (SELECT * FROM filtered ORDER BY full_name,id LIMIT 25 OFFSET greatest(0,least(_page,10000))*25)
SELECT jsonb_build_object('isHead',EXISTS(SELECT 1 FROM departments_owned) OR EXISTS(SELECT 1 FROM team),
 'departments',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM (SELECT name FROM departments_owned UNION SELECT 'My drivers' WHERE EXISTS(SELECT 1 FROM team)) x),'[]'::jsonb),
 'total',(SELECT count(*) FROM people),'present',(SELECT count(*) FROM people WHERE present),'absent',(SELECT count(*) FROM people WHERE NOT present),
 'filteredTotal',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY full_name,id) FROM page_rows p),'[]'::jsonb));
$function$;

-- Read-only card for one My Team person (same reach as the list above; no hidden details).
create or replace function public.my_team_person(_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.current_user_candidate_id(); r jsonb; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null or me is null or not public.guard_absence_access_allowed()
     or public.current_user_explicit_permission('dashboard','w_my_team','view') is not distinct from false then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not (exists (select 1 from candidates c join departments d on d.id = c.department_id and d.enabled and d.head_candidate_id = me where c.id = _id)
          or exists (select 1 from transport_team_members t where t.manager_id = me and t.driver_id = _id)) then
    raise exception 'This person is not in your team' using errcode = '42501';
  end if;
  select jsonb_build_object('id', c.id, 'full_name', c.full_name, 'employee_code', c.employee_code, 'mobile', c.mobile,
    'designation', g.name, 'department', dp.name, 'photo_thumb_url', c.photo_thumb_url, 'status', c.status,
    'unit', u.name, 'reports_to', rt.full_name,
    'check_in_at', p.check_in_at, 'check_out_at', p.check_out_at,
    'managers', (select coalesce(jsonb_agg(m.full_name order by m.full_name), '[]'::jsonb) from transport_team_members t join candidates m on m.id = t.manager_id where t.driver_id = c.id))
  into r
  from candidates c
  left join designations g on g.id = c.designation_id
  left join departments dp on dp.id = c.department_id
  left join units u on u.id = c.unit_id
  left join candidates rt on rt.id = c.reports_to
  left join self_attendance_punches p on p.candidate_id = c.id and p.punch_date = today
  where c.id = _id and c.is_enabled and c.status in ('active','approved');
  return r;
end $$;

revoke all on function public._hire_request_clean_details(jsonb) from public, anon;
revoke all on function public.rec_request_hire(text, uuid, integer, text, text, date, uuid, uuid, jsonb) from public, anon;
revoke all on function public.rec_my_hire_request_progress() from public, anon;
revoke all on function public.my_team_person(uuid) from public, anon;
grant execute on function public.rec_request_hire(text, uuid, integer, text, text, date, uuid, uuid, jsonb) to authenticated;
grant execute on function public.rec_my_hire_request_progress() to authenticated;
grant execute on function public.my_team_person(uuid) to authenticated;
