-- Recruitment onboarding fixes:
--  * fallback unit is the real office unit (code NOMANS); the old fixed id no longer exists
--  * a returning person gets a clear message: blacklisted / use Rehire / already working
--  * optional text details are saved blank, not NULL (NOT NULL columns such as religion made every onboarding fail)
--  * the new employee gets the candidate_units site mapping and the reporting-manager line
BEGIN;
create or replace function public.rec_onboard_candidate(_request_id uuid)
 returns text language plpgsql security definer set search_path to 'public'
as $function$
declare r record; c record; prev record; o jsonb; d jsonb; _new uuid; _code text; _doj date; _live boolean;
begin
  if not public.current_user_can_onboard_recruit() then raise exception 'Not allowed'; end if;
  select * into r from public.rec_onboarding_requests where id = _request_id for update;
  if not found or r.status <> 'pending' then raise exception 'Request is not pending'; end if;
  select * into c from public.rec_candidates where id = r.candidate_id for update;
  o := r.offer; d := coalesce(c.employee_details, '{}'::jsonb);
  select x.full_name, x.employee_code, x.status, x.no_hire into prev from public.candidates x
   where (coalesce(c.mobile, '') <> '' and x.mobile = c.mobile)
      or (coalesce(d->>'aadhaar_number','') <> '' and x.aadhaar_number = d->>'aadhaar_number')
   order by x.created_at desc limit 1;
  if found then
    if prev.no_hire then
      raise exception '% (employee %) is blacklisted (Do not rehire) and cannot be onboarded again.', prev.full_name, coalesce(prev.employee_code, '-');
    elsif prev.status = 'inactive' then
      raise exception '% is a former employee (%). Bring them back through Rehire instead of onboarding a new ID.', prev.full_name, coalesce(prev.employee_code, '-');
    else
      raise exception 'An employee with this mobile or Aadhaar already exists: % (%).', prev.full_name, coalesce(prev.employee_code, '-');
    end if;
  end if;
  _doj := nullif(o->>'joining_date','')::date;
  _live := _doj is null or _doj <= (now() at time zone 'Asia/Kolkata')::date;
  insert into public.candidates(full_name, mobile, email, designation_id, department_id, unit_id, reports_to,
      preferred_joining_date, non_billable, status, role_key, is_enabled, onboarding_details,
      date_of_birth, gender, marital_status, religion, caste_category, alt_mobile,
      aadhaar_number, pan_number,
      permanent_address1, permanent_address2, permanent_landmark, permanent_city, permanent_district, permanent_state, permanent_pincode, permanent_country,
      same_as_permanent, present_address1, present_address2, present_landmark, present_city, present_district, present_state, present_pincode, present_country,
      bank_account_holder, bank_account_number, bank_ifsc, bank_name, bank_branch, bank_account_type,
      emergency_contact_name, emergency_contact_relation, emergency_contact_mobile,
      compliance, physical_health, other_info)
  values (c.full_name, coalesce(c.mobile, ''), coalesce(c.email, ''),
      nullif(o->>'designation_id','')::uuid, nullif(o->>'department_id','')::uuid,
      coalesce(nullif(o->>'unit_id','')::uuid, (select u.id from public.units u where upper(u.code) = 'NOMANS' limit 1)),
      nullif(o->>'reports_to','')::uuid, _doj,
      true, 'approved', coalesce(o->>'role_key',''), _live,
      jsonb_build_object('recruitment', jsonb_build_object('rec_candidate_id', c.id, 'code', c.code, 'offer', o,
        'activation', case when _live then 'done' else 'scheduled' end)),
      nullif(d->>'date_of_birth','')::date, coalesce(d->>'gender',''), coalesce(d->>'marital_status',''), coalesce(d->>'religion',''), coalesce(d->>'caste_category',''), coalesce(d->>'alt_mobile',''),
      nullif(d->>'aadhaar_number',''), upper(nullif(d->>'pan_number','')),
      coalesce(d->>'permanent_address1',''), coalesce(d->>'permanent_address2',''), coalesce(d->>'permanent_landmark',''), coalesce(d->>'permanent_city',''), coalesce(d->>'permanent_district',''), coalesce(d->>'permanent_state',''), coalesce(d->>'permanent_pincode',''), coalesce(coalesce(d->>'permanent_country',''), 'India'),
      coalesce((d->>'same_as_permanent')::boolean, true),
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address1','') else coalesce(d->>'present_address1','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address2','') else coalesce(d->>'present_address2','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_landmark','') else coalesce(d->>'present_landmark','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_city','') else coalesce(d->>'present_city','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_district','') else coalesce(d->>'present_district','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_state','') else coalesce(d->>'present_state','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_pincode','') else coalesce(d->>'present_pincode','') end,
      'India',
      coalesce(coalesce(d->>'bank_account_holder',''), c.full_name), coalesce(d->>'bank_account_number',''), upper(coalesce(d->>'bank_ifsc','')), coalesce(d->>'bank_name',''), coalesce(d->>'bank_branch',''), coalesce(coalesce(d->>'bank_account_type',''), 'Savings'),
      coalesce(d->>'emergency_contact_name',''), coalesce(d->>'emergency_contact_relation',''), coalesce(d->>'emergency_contact_mobile',''),
      jsonb_strip_nulls(jsonb_build_object('uan', nullif(d->>'uan',''), 'esic_number', nullif(d->>'esic_number',''))),
      jsonb_strip_nulls(jsonb_build_object('blood_group', nullif(d->>'blood_group',''))),
      jsonb_strip_nulls(jsonb_build_object('father_name', nullif(d->>'father_name',''), 'mother_name', nullif(d->>'mother_name',''), 'spouse_name', nullif(d->>'spouse_name',''))))
  returning id, employee_code into _new, _code;
  -- Site mapping and reporting-manager line, as the employee form and rehire save them.
  insert into public.candidate_units(candidate_id, unit_id, is_primary)
  select _new, x.unit_id, true from public.candidates x
   where x.id = _new and x.unit_id is not null
     and not exists (select 1 from public.candidate_units cu where cu.candidate_id = _new and cu.unit_id = x.unit_id);
  if nullif(o->>'reports_to','') is not null then
    insert into public.candidate_reporting_managers(candidate_id, manager_id, unit_id, is_primary, source)
    select _new, (o->>'reports_to')::uuid, x.unit_id, true, 'recruitment' from public.candidates x where x.id = _new
    on conflict (candidate_id, manager_id) do update set is_primary = true, source = 'recruitment';
  end if;
  update public.rec_onboarding_requests set status = 'onboarded', decided_by = auth.uid(), decided_at = now(), employee_candidate_id = _new where id = r.id;
  update public.rec_candidates set stage = 'onboarded', employee_candidate_id = _new, onboarded_at = now() where id = c.id;
  insert into public.rec_events(candidate_id, event, details)
  values (c.id, 'onboarded', 'Employee ID ' || _code || case when _live then ' · live now' else ' · goes live on ' || to_char(_doj, 'DD Mon YYYY') end);
  return _code;
end; $function$;
COMMIT;
