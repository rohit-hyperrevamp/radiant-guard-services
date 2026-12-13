-- Speed (13-Dec, part 2): the one-person path still built the employee evidence list for the whole company.
-- document_followup_employees_for(p) = document_followup_employees() limited to one person (null = everyone,
-- identical rows); the old function stays for its other callers.
CREATE OR REPLACE FUNCTION public.document_followup_employees_for(p_candidate uuid)
 RETURNS TABLE(id uuid, full_name text, code text, active boolean, start_date text, exit_date text, exit_pending boolean, evidence text[])
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select c.id, c.full_name, coalesce(nullif(c.employee_code,''), c.candidate_code, ''),
    (c.status is distinct from 'inactive' and c.is_enabled is distinct from false),
    c.preferred_joining_date::text,
    coalesce(c.offboarding_details->>'date_of_offboarding', c.offboarded_at::text, c.offboarding_details->>'collection_requested_at'),
    (c.status = 'inactive' or c.is_enabled = false or c.offboarding_details->>'collection_status'='pending'),
    array_remove(array[
      case when c.photo_url is not null and c.photo_url<>'' then 'photo' end,
      case when (c.aadhaar_image_url is not null and c.aadhaar_image_url<>'') or (c.other_info->>'digilocker_verified')::boolean is true or (c.other_info->>'digilocker_verified_aadhaar')::boolean is true then 'aadhaar_front' end,
      case when (c.aadhaar_back_image_url is not null and c.aadhaar_back_image_url<>'') or (c.other_info->>'digilocker_verified')::boolean is true or (c.other_info->>'digilocker_verified_aadhaar')::boolean is true then 'aadhaar_back' end,
      case when c.pan_image_url is not null and c.pan_image_url<>'' then 'pan' end,
      case when c.signature_url is not null and c.signature_url<>'' then 'signature' end
    ]::text[], null)
    || coalesce((select array_agg(distinct coalesce(d->>'document_key', d->>'category')) from jsonb_array_elements(case when jsonb_typeof(c.documents)='array' then c.documents else '[]'::jsonb end) d
        where coalesce(d->>'file_url', d->>'url', d->>'file_path') is not null and coalesce(d->>'document_key', d->>'category') is not null), '{}')
    || coalesce((select array_agg(case d->>'key' when 'resignation_letter' then 'resignation' else 'id_card' end) from jsonb_array_elements(case when jsonb_typeof(c.offboarding_details->'exit_documents')='array' then c.offboarding_details->'exit_documents' else '[]'::jsonb end) d
        where d->>'file_url' is not null and d->>'file_url'<>'' and (d->>'collected') is distinct from 'false' and d->>'key' in ('resignation_letter','id_card_photo')), '{}')
  from candidates c
  where (p_candidate is null or c.id = p_candidate) and (c.status = 'inactive' or c.is_enabled = false
     or (c.status is distinct from 'inactive' and c.is_enabled is distinct from false)
     or c.offboarding_details->>'date_of_offboarding' is not null or c.offboarded_at is not null or c.offboarding_details->>'collection_status'='pending'
     or exists (select 1 from rehire_requests r where r.previous_candidate_id=c.id or r.new_candidate_id=c.id));
$function$;

CREATE OR REPLACE FUNCTION public._document_followup_pending_rows(p_candidate uuid)
 RETURNS TABLE(id uuid, rec_id uuid, full_name text, code text, purpose text, start_date text, missing text[], missing_details text[], due date, overdue boolean, active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with pol as (select p.purpose, p.required_keys, p.required_details, p.deadline_days from employee_document_policies p),
  today as (select (now() at time zone 'Asia/Kolkata')::date d),
  emp as (select * from public.document_followup_employees_for(p_candidate) e),
  rec_link as (
    select distinct on (r.employee_candidate_id) r.employee_candidate_id, r.id, r.onboarded_at
    from rec_candidates r where r.employee_candidate_id is not null and (p_candidate is null or r.employee_candidate_id=p_candidate) order by r.employee_candidate_id, r.created_at desc),
  rec_ev as (
    select x.rid, array_agg(x.k) ks from (
      select rc.rec_candidate_id rid, rc.document_key k from employee_document_receipts rc where rc.rec_candidate_id is not null and rc.review_status <> 'rejected'
        and (p_candidate is null or rc.rec_candidate_id in (select rl0.id from rec_link rl0))
      union all
      select d.candidate_id, case d.category when '10th_certificate' then 'tenth' when '12th_certificate' then 'twelfth'
        when 'graduation_certificate' then 'graduation' when 'salary_slip' then 'salary_slip' when 'resignation_letter' then 'resignation'
        when 'relieving_letter' then 'relieving' when 'experience_letter' then 'experience' end
      from rec_candidate_documents d where d.file_path is not null and d.file_path<>''
        and (p_candidate is null or d.candidate_id in (select rl1.id from rec_link rl1))
    ) x where x.k is not null group by x.rid),
  emp_ev as (select rc.candidate_id cid, array_agg(rc.document_key) || case when bool_or(rc.document_key='signed_resignation') then array['resignation'] else '{}'::text[] end ks from employee_document_receipts rc where rc.candidate_id is not null and rc.review_status <> 'rejected' and (p_candidate is null or rc.candidate_id=p_candidate) group by rc.candidate_id),
  emp_det as (
    select c.id cid, array_remove(array[
      case when coalesce(c.aadhaar_number,'')<>'' then 'aadhaar_number' end,
      case when coalesce(c.pan_number,'')<>'' then 'pan_number' end,
      case when coalesce(c.bank_account_number,'')<>'' then 'bank_account' end,
      case when coalesce(c.bank_ifsc,'')<>'' then 'bank_ifsc' end,
      case when coalesce(c.bank_name,'')<>'' then 'bank_name' end,
      case when c.date_of_birth is not null then 'date_of_birth' end,
      case when coalesce(c.mobile,'')<>'' then 'mobile' end,
      case when coalesce(c.present_address1,'')<>'' then 'present_address' end,
      case when coalesce(c.permanent_address1,'')<>'' then 'permanent_address' end,
      case when coalesce(c.emergency_contact_mobile,'')<>'' then 'emergency_contact' end,
      case when coalesce(c.offboarding_details->>'date_of_last_working','')<>'' then 'last_working_date' end,
      case when coalesce(c.offboarding_details->>'reason_text','')<>'' then 'exit_reason' end
    ]::text[], null) ks
    from candidates c where c.id in (select e.id from emp e)),
  rh as (
    select distinct on (pid) pid, r.status, r.new_candidate_id, r.previous_candidate_id, r.created_at, r.resignation_url, r.id_card_url
    from rehire_requests r, lateral (values (r.previous_candidate_id),(r.new_candidate_id)) v(pid)
    where pid is not null and (p_candidate is null or pid=p_candidate) order by pid, r.created_at desc),
  people as (
    select e.id, rl.id rec_id, e.full_name, e.code, 'onboarding'::text purpose, coalesce(e.start_date, rl.onboarded_at::text) st,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}') ev, coalesce(dt.ks,'{}') det, e.active act
    from emp e left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where e.active
    union all
    select e.id, null, e.full_name, e.code, 'offboarding', e.exit_date,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}'), coalesce(dt.ks,'{}'), e.active
    from emp e left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where e.exit_pending
    union all
    select e.id, null, e.full_name, e.code, 'rehire', h.created_at::text,
      coalesce(e.evidence,'{}') || coalesce(ee.ks,'{}') || coalesce(re.ks,'{}')
        || case when coalesce(h.resignation_url,'')<>'' then array['resignation'] else '{}'::text[] end
        || case when coalesce(h.id_card_url,'')<>'' then array['id_card'] else '{}'::text[] end, coalesce(dt.ks,'{}'), e.active
    from emp e join rh h on h.pid=e.id left join rec_link rl on rl.employee_candidate_id=e.id left join emp_ev ee on ee.cid=e.id left join rec_ev re on re.rid=rl.id left join emp_det dt on dt.cid=e.id
    where coalesce(h.status,'') not in ('rejected','cancelled') and e.id = coalesce(h.new_candidate_id, h.previous_candidate_id)
    union all
    select r.id, r.id, r.full_name, coalesce(r.code,''), 'onboarding', nullif(r.offer->>'joining_date',''), coalesce(re.ks,'{}'),
      case when coalesce(r.mobile,'')<>'' then array['mobile'] else '{}'::text[] end, true
    from rec_candidates r left join rec_ev re on re.rid=r.id
    where p_candidate is null and r.employee_candidate_id is null and coalesce(r.stage,'') not in ('rejected','withdrawn')
  ),
  scored as (
    select p.*, array(select k from unnest(pol.required_keys) k where not (k = any(p.ev))) miss,
      array(select k from unnest(pol.required_details) k where not (k = any(p.det))
        and (p.rec_id is distinct from p.id or k='mobile')) mdet,
      case when p.st ~ '^\d{4}-\d{2}-\d{2}' then left(p.st,10)::date + pol.deadline_days end dd
    from people p join pol on pol.purpose=p.purpose
  )
  select s.id, s.rec_id, s.full_name, s.code, s.purpose, s.st, s.miss, s.mdet, s.dd, (s.dd is not null and s.dd < (select d from today)), s.act
  from scored s where cardinality(s.miss) > 0 or cardinality(s.mdet) > 0;
  return query
  select c.id, null::uuid, c.full_name, coalesce(c.employee_code,c.candidate_code,''),
    case when d.rendered_body::jsonb->>'kind' in ('resignation','termination','experience','relieving') then 'offboarding' else 'onboarding' end,
    d.issued_at::text, array['signed_'||(d.rendered_body::jsonb->>'kind')], '{}'::text[],
    (d.issued_at at time zone 'Asia/Kolkata')::date + coalesce(pol.deadline_days,10),
    (d.issued_at at time zone 'Asia/Kolkata')::date + coalesce(pol.deadline_days,10) < (now() at time zone 'Asia/Kolkata')::date,
    c.status is distinct from 'inactive' and c.is_enabled is distinct from false
  from employee_signed_documents d join candidates c on c.id=d.candidate_id
  left join employee_document_policies pol on pol.purpose=case when d.rendered_body::jsonb->>'kind' in ('resignation','termination','experience','relieving') then 'offboarding' else 'onboarding' end
  where d.issued_at is not null and (p_candidate is null or c.id=p_candidate)
    and not exists(select 1 from employee_document_receipts r where r.letter_copy_id=d.id and r.candidate_id=c.id and r.review_status <> 'rejected');
end $function$;

revoke all on function public.document_followup_employees_for(uuid) from public, anon;
