-- Onboarding follow-ups (owner 31-Dec): Aadhaar not verified (with a reason) and a rehired person's closed bank account
-- both go to the existing pending-documents list as purpose 'recheck', due after its own number of days (default 7,
-- changed under Requirements). They clear themselves once the Aadhaar is verified / the new account is in.
CREATE TABLE IF NOT EXISTS public.employee_rechecks (
  candidate_id uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('aadhaar','bank')),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  old_mark text, -- bank: fingerprint of the closed account, never the number
  asked_on date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  asked_by uuid DEFAULT auth.uid(), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, kind));
ALTER TABLE public.employee_rechecks ENABLE ROW LEVEL SECURITY; -- read and written only by the functions below
REVOKE ALL ON public.employee_rechecks FROM PUBLIC, anon, authenticated;

ALTER TABLE public.employee_document_policies DROP CONSTRAINT IF EXISTS employee_document_policies_purpose_check;
ALTER TABLE public.employee_document_policies ADD CONSTRAINT employee_document_policies_purpose_check
  CHECK (purpose = ANY (ARRAY['onboarding','temporary','rehire','offboarding','recheck']));
INSERT INTO public.employee_document_policies(purpose, required_keys, required_details, deadline_days)
VALUES ('recheck', '{}', '{}', 7) ON CONFLICT (purpose) DO NOTHING;

ALTER TABLE public.rehire_requests
  ADD COLUMN IF NOT EXISTS bank_choice text CHECK (bank_choice IN ('same','new','later')),
  ADD COLUMN IF NOT EXISTS bank_account_number text, ADD COLUMN IF NOT EXISTS bank_ifsc text,
  ADD COLUMN IF NOT EXISTS bank_account_holder text, ADD COLUMN IF NOT EXISTS bank_name text,
  ADD COLUMN IF NOT EXISTS bank_proof_url text, ADD COLUMN IF NOT EXISTS bank_reason text;

-- The onboarding form saves why the Aadhaar is not verified in other_info.aadhaar_unverified.
CREATE OR REPLACE FUNCTION public.employee_recheck_aadhaar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _why text := nullif(btrim(coalesce(NEW.other_info::jsonb #>> '{aadhaar_unverified,reason}', '')), '');
BEGIN
  IF _why IS NULL OR coalesce(NEW.other_info::jsonb ->> 'digilocker_verified', '') = 'true' THEN
    DELETE FROM public.employee_rechecks WHERE candidate_id = NEW.id AND kind = 'aadhaar';
  ELSE
    INSERT INTO public.employee_rechecks(candidate_id, kind, reason) VALUES (NEW.id, 'aadhaar', left(_why, 300))
    ON CONFLICT (candidate_id, kind) DO UPDATE SET reason = excluded.reason;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_employee_recheck_aadhaar_ins ON public.candidates;
CREATE TRIGGER zz_employee_recheck_aadhaar_ins AFTER INSERT ON public.candidates FOR EACH ROW
  WHEN (NEW.other_info::jsonb ? 'aadhaar_unverified') EXECUTE FUNCTION public.employee_recheck_aadhaar();
DROP TRIGGER IF EXISTS zz_employee_recheck_aadhaar_upd ON public.candidates;
CREATE TRIGGER zz_employee_recheck_aadhaar_upd AFTER UPDATE OF other_info ON public.candidates FOR EACH ROW
  WHEN (NEW.other_info IS DISTINCT FROM OLD.other_info) EXECUTE FUNCTION public.employee_recheck_aadhaar();

-- What a rehire form may show of the old record: site and a masked account.
CREATE OR REPLACE FUNCTION public.rehire_old_details(_candidate uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.guard_absence_access_allowed() OR NOT (public.current_user_can_submit_onboarding() OR public.current_user_can_approve_onboarding()
     OR public.current_user_can_recruit() OR public.current_user_module_access('employees','edit')) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('unit_id', u.id, 'site', nullif(concat_ws(' — ', cu.name, u.name), ''), 'site_active', coalesce(u.status = 'active', false),
      'bank_last4', nullif(right(regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g'), 4), ''), 'bank_name', nullif(c.bank_name, '')) INTO r
    FROM public.candidates c LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.customers cu ON cu.id = u.customer_id
   WHERE c.id = _candidate AND c.status = 'inactive';
  RETURN coalesce(r, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.rehire_bank_rules() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  NEW.bank_account_number := nullif(regexp_replace(coalesce(NEW.bank_account_number, ''), '\s', '', 'g'), '');
  NEW.bank_ifsc := nullif(upper(btrim(coalesce(NEW.bank_ifsc, ''))), '');
  IF NEW.bank_choice = 'new' THEN
    IF coalesce(NEW.bank_account_number, '') !~ '^\d{6,20}$' THEN RAISE EXCEPTION 'Enter the new bank account number' USING ERRCODE = '23514'; END IF;
    IF coalesce(NEW.bank_ifsc, '') !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'Enter a valid IFSC' USING ERRCODE = '23514'; END IF;
    IF nullif(btrim(coalesce(NEW.bank_account_holder, '')), '') IS NULL THEN RAISE EXCEPTION 'Enter the account holder''s name' USING ERRCODE = '23514'; END IF;
    IF nullif(NEW.bank_proof_url, '') IS NULL THEN RAISE EXCEPTION 'Attach the passbook or cheque photo' USING ERRCODE = '23514'; END IF;
  ELSE
    NEW.bank_account_number := NULL; NEW.bank_ifsc := NULL; NEW.bank_account_holder := NULL; NEW.bank_name := NULL; NEW.bank_proof_url := NULL;
    IF NEW.bank_choice = 'later' AND nullif(btrim(coalesce(NEW.bank_reason, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Say why there is no new account yet' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a1_rehire_requests_bank ON public.rehire_requests;
CREATE TRIGGER a1_rehire_requests_bank BEFORE INSERT OR UPDATE OF bank_choice, bank_account_number, bank_ifsc, bank_account_holder, bank_proof_url, bank_reason
  ON public.rehire_requests FOR EACH ROW EXECUTE FUNCTION public.rehire_bank_rules();

-- After the last approval the bank answer reaches the employee's record.
CREATE OR REPLACE FUNCTION public.rehire_bank_apply() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _who uuid := coalesce(NEW.new_candidate_id, NEW.previous_candidate_id); _was text := coalesce(current_setting('app.approved_change', true), '');
BEGIN
  IF _who IS NULL THEN RETURN NULL; END IF;
  IF NEW.bank_choice = 'later' THEN
    INSERT INTO public.employee_rechecks(candidate_id, kind, reason, old_mark, asked_by)
    SELECT c.id, 'bank', left(btrim(NEW.bank_reason), 300), md5(regexp_replace(coalesce(c.bank_account_number, ''), '\s', '', 'g')), NEW.requested_by FROM public.candidates c WHERE c.id = _who
    ON CONFLICT (candidate_id, kind) DO UPDATE SET reason = excluded.reason, old_mark = excluded.old_mark, asked_on = excluded.asked_on, asked_by = excluded.asked_by, created_at = now();
  ELSE
    DELETE FROM public.employee_rechecks WHERE candidate_id = _who AND kind = 'bank';
    IF NEW.bank_choice = 'new' THEN
      PERFORM set_config('app.approved_change', 'on', true);
      UPDATE public.candidates SET bank_account_number = NEW.bank_account_number, bank_ifsc = NEW.bank_ifsc, bank_account_holder = NEW.bank_account_holder,
        bank_name = coalesce(nullif(NEW.bank_name, ''), ''), bank_branch = '' WHERE id = _who;
      PERFORM set_config('app.approved_change', _was, true);
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_rehire_bank_apply ON public.rehire_requests;
CREATE TRIGGER zz_rehire_bank_apply AFTER UPDATE OF status ON public.rehire_requests FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.bank_choice IS NOT NULL) EXECUTE FUNCTION public.rehire_bank_apply();

-- Why something is asked again. Recruiters: everyone; field officers and site people: their sites; everyone: themselves.
CREATE OR REPLACE FUNCTION public.employee_recheck_list(_candidate uuid DEFAULT NULL)
RETURNS TABLE(candidate_id uuid, full_name text, code text, site text, kind text, reason text, due date, overdue boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _me uuid := public.current_user_candidate_id(); _hr boolean; _side text; _all boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.guard_absence_access_allowed() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  _hr := coalesce(public.current_user_can_recruit(), false); _side := public.current_user_hiring_side();
  RETURN QUERY SELECT c.id, c.full_name, coalesce(nullif(c.employee_code, ''), c.candidate_code, ''), nullif(concat_ws(' — ', cu.name, u.name), ''), r.kind, r.reason, p.due, p.overdue
    FROM public.employee_rechecks r JOIN public.candidates c ON c.id = r.candidate_id LEFT JOIN public.units u ON u.id = c.unit_id LEFT JOIN public.customers cu ON cu.id = u.customer_id
    CROSS JOIN LATERAL (SELECT x.due, x.overdue FROM public._document_followup_pending_rows(c.id) x WHERE x.purpose = 'recheck'
      AND (r.kind = 'aadhaar') = ('aadhaar_verification' = ANY (x.missing_details)) LIMIT 1) p
   WHERE (_candidate IS NULL OR c.id = _candidate) AND (c.id = _me
      OR (_hr AND (_side IS NULL OR _side = CASE WHEN c.non_billable THEN 'non_billable' ELSE 'billable' END))
      OR EXISTS (SELECT 1 FROM public.field_officer_scope f WHERE f.candidate_id = _me AND f.unit_id = c.unit_id)
      OR EXISTS (SELECT 1 FROM public.units s WHERE s.id = c.unit_id AND _me IN (s.operations_manager_id, s.hr_executive_id)))
   ORDER BY p.due, c.full_name LIMIT 200;
END $$;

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
    select e.id, rl.id rec_id, e.full_name, e.code, case when e.code ~ '^TEMP[0-9]+$' then 'temporary' else 'onboarding' end::text purpose, coalesce(e.start_date, rl.onboarded_at::text) st,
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
      -- a request from HR gives a fresh week; it never shortens the normal date. A temporary guard's app closes on the last day.
      least(case when p.purpose='temporary' then ta.ends_on end, greatest(case when p.st ~ '^\d{4}-\d{2}-\d{2}' then left(p.st,10)::date + pol.deadline_days end,
        case when p.purpose <> 'offboarding' then dr.due_on end)) dd
    from people p join pol on pol.purpose=p.purpose left join public.document_requests dr on dr.candidate_id=p.id
      left join public.temporary_access ta on ta.candidate_id=p.id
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
  -- Aadhaar not verified yet / old bank account closed (20261231242000): asked again after its own number of days.
  return query
  select c.id, null::uuid, c.full_name, coalesce(nullif(c.employee_code,''),c.candidate_code,''), 'recheck'::text, r.asked_on::text,
    case when r.kind='bank' and not exists(select 1 from employee_document_receipts d where d.candidate_id=c.id and d.document_key='bank' and d.review_status<>'rejected' and d.created_at>=r.created_at)
      then array['bank'] else '{}'::text[] end,
    case r.kind when 'aadhaar' then array['aadhaar_verification'] else
      case when md5(regexp_replace(coalesce(c.bank_account_number,''),'\s','','g'))=r.old_mark then array['bank_account','bank_ifsc'] else '{}'::text[] end end,
    r.asked_on+coalesce(pol.deadline_days,7), r.asked_on+coalesce(pol.deadline_days,7) < (now() at time zone 'Asia/Kolkata')::date,
    c.status is distinct from 'inactive' and c.is_enabled is distinct from false
  from employee_rechecks r join candidates c on c.id=r.candidate_id left join employee_document_policies pol on pol.purpose='recheck'
  where (p_candidate is null or c.id=p_candidate) and coalesce(c.status,'') not in ('inactive','rejected','draft')
    and (r.kind='aadhaar' or md5(regexp_replace(coalesce(c.bank_account_number,''),'\s','','g'))=r.old_mark
      or not exists(select 1 from employee_document_receipts d where d.candidate_id=c.id and d.document_key='bank' and d.review_status<>'rejected' and d.created_at>=r.created_at));
end $function$;

REVOKE ALL ON FUNCTION public.employee_recheck_aadhaar(), public.rehire_bank_rules(), public.rehire_bank_apply(), public.rehire_old_details(uuid), public.employee_recheck_list(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rehire_old_details(uuid), public.employee_recheck_list(uuid) TO authenticated;
DROP TRIGGER IF EXISTS zz_rpc_cache_document_followup ON public.employee_rechecks;
CREATE TRIGGER zz_rpc_cache_document_followup AFTER INSERT OR UPDATE OR DELETE ON public.employee_rechecks FOR EACH STATEMENT EXECUTE FUNCTION public.rpc_cache_bump('public.rpc_cache_gen_document_followup');
NOTIFY pgrst, 'reload schema';
