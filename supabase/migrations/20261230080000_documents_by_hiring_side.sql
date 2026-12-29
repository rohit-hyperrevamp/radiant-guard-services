-- Pending documents follow the recruitment sides: guards (billable) go to the person who hires for clients,
-- office staff (non-billable) to the person who hires staff. Nobody with one side ticked sees or is told about the other.
-- HR, leadership and the Super Admin without a side keep seeing everyone. Employees' own lists are unchanged.
SET LOCAL lock_timeout = '5s';

-- The one side this person hires for; NULL = both (or no side set).
CREATE OR REPLACE FUNCTION public.current_user_hiring_side()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.is_admin_user() THEN NULL WHEN cardinality(x.s) = 1 THEN x.s[1] END
  FROM (SELECT public.candidate_hiring_sides(public.current_user_candidate_id()) AS s) x;
$function$;
REVOKE ALL ON FUNCTION public.current_user_hiring_side() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_hiring_side() TO authenticated, service_role;

-- Who is told that this employee sent something: the reviewers of the employee's side; all reviewers when that side has none.
CREATE OR REPLACE FUNCTION public.document_reviewer_user_ids_for(_candidate uuid)
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH r AS MATERIALIZED (SELECT x.uid FROM public.document_reviewer_user_ids() x(uid)),
  -- One employee per reviewer, found by the mobile in the sign-in address (indexed), before any access check runs.
  who AS MATERIALIZED (
    SELECT r.uid, (SELECT c.id FROM public.candidates c
      WHERE c.mobile = substring(u.email::text from '^phone-(\d+)@') AND c.status IN ('active', 'approved') AND coalesce(c.is_enabled, true)
      ORDER BY c.created_at DESC LIMIT 1) AS cid
    FROM r JOIN auth.users u ON u.id = r.uid),
  side AS MATERIALIZED (SELECT public.hiring_side_of(_candidate) AS s),
  mine AS (SELECT who.uid FROM who, side WHERE who.cid IS NOT NULL AND coalesce(public.candidate_is_asked_for_hiring(who.cid, side.s), false))
  SELECT uid FROM mine UNION SELECT uid FROM r WHERE NOT EXISTS (SELECT 1 FROM mine);
$function$;
REVOKE ALL ON FUNCTION public.document_reviewer_user_ids_for(uuid) FROM PUBLIC, anon, authenticated;


CREATE OR REPLACE FUNCTION public.document_followup_pending_for(p_candidate uuid)
 RETURNS TABLE(id uuid, rec_id uuid, full_name text, code text, purpose text, start_date text, missing text[], missing_details text[], due date, overdue boolean, active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_side text;
begin
  if auth.uid() is null or not (public.current_user_can_recruit() or (p_candidate is not null and p_candidate=public.current_user_candidate_id())) then raise exception 'Not allowed' using errcode='42501'; end if;
  if p_candidate is null then v_side := public.current_user_hiring_side(); end if;
  if v_side is null then return query select * from public._document_followup_pending_rows(p_candidate); return; end if;
  return query select r.* from public._document_followup_pending_rows(null) r
    left join public.candidates c on c.id = r.id
    where coalesce(case when c.id is not null then case when c.non_billable then 'non_billable' else 'billable' end
      else public.rec_applicant_side(r.rec_id) end, v_side) = v_side;
end $function$
;

CREATE OR REPLACE FUNCTION public.document_followup_summary(p_status text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_gen bigint;
  k text;
  hit jsonb;
BEGIN
  -- Same permission gate as document_followup_pending_for, checked BEFORE the
  -- cache so a user without Recruitment access never receives cached counts.
  IF auth.uid() IS NULL OR NOT public.current_user_can_recruit() THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT last_value INTO v_gen FROM public.rpc_cache_gen_document_followup;
  k := 'document_followup_summary|' || coalesce(p_status, '') || '|' || coalesce(p_from::text, '') || '|' || coalesce(p_to::text, '') || '|g' || v_gen::text || coalesce('|' || public.current_user_hiring_side(), '');
  SELECT payload INTO hit FROM public.rpc_cache WHERE key = k AND computed_at > now() - interval '10 minutes';
  IF hit IS NOT NULL THEN RETURN hit; END IF;
  hit := public._document_followup_summary_compute(p_status, p_from, p_to);
  INSERT INTO public.rpc_cache(key, payload, computed_at) VALUES (k, hit, now())
  ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;
  RETURN hit;
END $function$
;

CREATE OR REPLACE FUNCTION public.document_followup_summary_refresh()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_gen bigint;
  v_today text := (now() AT TIME ZONE 'Asia/Kolkata')::date::text;
  v_base text;
  n integer;
BEGIN
  -- Read the generation BEFORE computing: a write during the computation bumps
  -- it, so these rows are simply never read and the next call recomputes.
  SELECT last_value INTO v_gen FROM public.rpc_cache_gen_document_followup;
  v_base := 'document_followup_full|sides|' || v_today || '|g' || v_gen::text;
  IF EXISTS (SELECT 1 FROM public.rpc_cache WHERE key = v_base AND computed_at > now() - interval '55 minutes') THEN
    UPDATE public.rpc_cache SET computed_at = now()
     WHERE key = ANY (ARRAY(SELECT 'document_followup_summary|' || s || '|||g' || v_gen::text || sd FROM unnest(ARRAY['active', 'all', 'inactive']) s, unnest(ARRAY['', '|billable', '|non_billable']) sd));
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 9 THEN RETURN n; END IF;
  END IF;
  WITH base AS MATERIALIZED (
    SELECT x.*, CASE WHEN c.id IS NOT NULL THEN CASE WHEN c.non_billable THEN '|non_billable' ELSE '|billable' END
      ELSE '|' || public.rec_applicant_side(x.rec_id) END AS side
    FROM public._document_followup_pending_all() x LEFT JOIN public.candidates c ON c.id = x.id),
  sd(d) AS (VALUES (''::text), ('|billable'), ('|non_billable')),
  dated AS MATERIALIZED (SELECT sd.d, b.* FROM sd JOIN base b ON sd.d = '' OR coalesce(b.side, sd.d) = sd.d),
  st(s) AS (VALUES ('active'::text), ('all'), ('inactive')),
  p AS MATERIALIZED (
    SELECT st.s, x.* FROM st JOIN dated x
      ON (st.s = 'all' OR (st.s IN ('active', 'inactive') AND (st.s = 'active') = x.active))
  ),
  payloads AS (
    SELECT 'document_followup_summary|' || st.s || '|||g' || v_gen::text || sd.d AS k,
      jsonb_build_object(
        'exits', (SELECT count(DISTINCT id) FROM dated WHERE dated.d = sd.d AND purpose = 'offboarding'),
        'exit_overdue', (SELECT count(*) FROM dated WHERE dated.d = sd.d AND purpose = 'offboarding' AND overdue),
        'people', (SELECT count(DISTINCT coalesce(p.rec_id, p.id)) FROM p WHERE p.d = sd.d AND p.s = st.s),
        'overdue', (SELECT count(*) FROM p WHERE p.d = sd.d AND p.s = st.s AND p.overdue),
        'types', coalesce((SELECT jsonb_object_agg(t.k, t.n) FROM (SELECT k, count(*) n FROM p, unnest(p.missing) k WHERE p.d = sd.d AND p.s = st.s GROUP BY k) t), '{}'::jsonb),
        'details', coalesce((SELECT jsonb_object_agg(t.k, t.n) FROM (SELECT k, count(*) n FROM p, unnest(p.missing_details) k WHERE p.d = sd.d AND p.s = st.s GROUP BY k) t), '{}'::jsonb)
      ) AS payload
    FROM st CROSS JOIN sd
  )
  INSERT INTO public.rpc_cache(key, payload, computed_at)
  SELECT k, payload, now() FROM payloads
  ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.rpc_cache(key, payload, computed_at) VALUES (v_base, '{}'::jsonb, now())
  ON CONFLICT (key) DO UPDATE SET computed_at = EXCLUDED.computed_at;
  -- Drop stale generations, old date ranges and pre-generation keys.
  DELETE FROM public.rpc_cache
   WHERE (key LIKE 'document_followup_summary|%' OR (key LIKE 'document_followup_full|%' AND key <> v_base)) AND computed_at < now() - interval '1 hour';
  RETURN n;
END $function$
;

CREATE OR REPLACE FUNCTION public.document_review_items()
 RETURNS TABLE(kind text, id uuid, candidate_id uuid, full_name text, code text, item_key text, value text, file_path text, file_name text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT * FROM (
    SELECT 'file'::text, r.id, r.candidate_id AS candidate_id, c.full_name, c.employee_code, r.document_key, NULL::text, r.file_path, r.file_name, r.created_at
    FROM public.employee_document_receipts r JOIN public.candidates c ON c.id = r.candidate_id
    WHERE r.review_status = 'submitted'
    UNION ALL
    SELECT 'detail', s.id, s.candidate_id, c.full_name, c.employee_code, s.field_key, s.value, NULL, NULL, s.created_at
    FROM public.employee_detail_submissions s JOIN public.candidates c ON c.id = s.candidate_id
    WHERE s.status = 'submitted') q
  WHERE public.current_user_can_review_documents()
    AND coalesce(public.hiring_side_of(q.candidate_id) = (SELECT public.current_user_hiring_side()), true)
  ORDER BY 10 ASC;
$function$
;

CREATE OR REPLACE FUNCTION public.doc_review(_kind text, _id uuid, _accept boolean, _note text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); r public.employee_document_receipts; s public.employee_detail_submissions;
        who uuid; label text; col text; msg text;
BEGIN
  IF NOT public.current_user_can_review_documents() THEN RAISE EXCEPTION 'You cannot verify documents (Access Control → Employees → Verify documents)'; END IF;
  IF NOT _accept AND coalesce(trim(_note),'') = '' THEN RAISE EXCEPTION 'Write what is wrong so the employee can fix it'; END IF;
  IF _kind = 'file' THEN
    SELECT * INTO r FROM public.employee_document_receipts WHERE id = _id FOR UPDATE;
    IF r.id IS NULL OR r.review_status <> 'submitted' THEN RAISE EXCEPTION 'Already reviewed'; END IF;
    IF NOT public.current_user_hires(public.hiring_side_of(r.candidate_id)) THEN RAISE EXCEPTION 'The other recruitment side verifies this person''s documents'; END IF;
    IF r.candidate_id = me THEN RAISE EXCEPTION 'Someone else has to verify your own documents'; END IF;
    UPDATE public.employee_document_receipts SET review_status = CASE WHEN _accept THEN 'verified' ELSE 'rejected' END,
      review_note = nullif(trim(_note),''), reviewed_by = me, reviewed_at = now() WHERE id = _id;
    who := r.candidate_id; label := r.document_key;
  ELSIF _kind = 'detail' THEN
    SELECT * INTO s FROM public.employee_detail_submissions WHERE id = _id FOR UPDATE;
    IF s.id IS NULL OR s.status <> 'submitted' THEN RAISE EXCEPTION 'Already reviewed'; END IF;
    IF NOT public.current_user_hires(public.hiring_side_of(s.candidate_id)) THEN RAISE EXCEPTION 'The other recruitment side verifies this person''s documents'; END IF;
    IF s.candidate_id = me THEN RAISE EXCEPTION 'Someone else has to verify your own details'; END IF;
    IF _accept THEN
      col := CASE s.field_key WHEN 'aadhaar_number' THEN 'aadhaar_number' WHEN 'pan_number' THEN 'pan_number'
        WHEN 'bank_account' THEN 'bank_account_number' WHEN 'bank_ifsc' THEN 'bank_ifsc' WHEN 'bank_name' THEN 'bank_name'
        WHEN 'date_of_birth' THEN 'date_of_birth' WHEN 'present_address' THEN 'present_address1'
        WHEN 'permanent_address' THEN 'permanent_address1' WHEN 'emergency_contact' THEN 'emergency_contact_mobile' END;
      BEGIN
        IF col = 'date_of_birth' THEN
          UPDATE public.candidates SET date_of_birth = s.value::date WHERE id = s.candidate_id;
        ELSE
          EXECUTE format('UPDATE public.candidates SET %I = $1 WHERE id = $2', col) USING s.value, s.candidate_id;
        END IF;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'This % is already on another employee''s record — reject it with a note', replace(s.field_key, '_', ' ');
      END;
    END IF;
    UPDATE public.employee_detail_submissions SET status = CASE WHEN _accept THEN 'verified' ELSE 'rejected' END,
      review_note = nullif(trim(_note),''), reviewed_by = me, reviewed_at = now() WHERE id = _id;
    who := s.candidate_id; label := s.field_key;
  ELSE RAISE EXCEPTION 'Unknown item';
  END IF;
  label := initcap(replace(replace(label, 'signed_', 'signed '), '_', ' '));
  msg := CASE WHEN _accept THEN label || ' is verified.' ELSE label || ' needs to be sent again: ' || trim(_note) END;
  PERFORM public.rec_notify(public.get_user_id_by_candidate_id(who), 'own_document',
    CASE WHEN _accept THEN 'Verified · ' ELSE 'Please re-send · ' END || label, msg, '/admin/profile', who);
  RETURN CASE WHEN _accept THEN 'verified' ELSE 'rejected' END;
END $function$
;

CREATE OR REPLACE FUNCTION public.doc_submit_detail(_field text, _value text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); v text := trim(coalesce(_value,'')); d date; id_ uuid; u uuid; nm text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in again to send your details'; END IF;
  CASE _field
    WHEN 'aadhaar_number' THEN v := regexp_replace(v,'\D','','g'); IF v !~ '^[2-9][0-9]{11}$' THEN RAISE EXCEPTION 'Aadhaar number must be 12 digits'; END IF;
    WHEN 'pan_number' THEN v := upper(replace(v,' ','')); IF v !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN RAISE EXCEPTION 'PAN looks like ABCDE1234F'; END IF;
    WHEN 'bank_account' THEN v := regexp_replace(v,'\s','','g'); IF v !~ '^[0-9]{6,18}$' THEN RAISE EXCEPTION 'Bank account number must be 6–18 digits'; END IF;
    WHEN 'bank_ifsc' THEN v := upper(replace(v,' ','')); IF v !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'IFSC looks like SBIN0001234'; END IF;
    WHEN 'emergency_contact' THEN v := right(regexp_replace(v,'\D','','g'), 10); IF v !~ '^[6-9][0-9]{9}$' THEN RAISE EXCEPTION 'Give a 10-digit mobile number'; END IF;
    WHEN 'date_of_birth' THEN
      BEGIN d := v::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Give the date of birth'; END;
      IF d > (current_date - interval '18 years')::date OR d < (current_date - interval '75 years')::date THEN RAISE EXCEPTION 'Check the date of birth'; END IF;
      v := d::text;
    WHEN 'bank_name' THEN IF length(v) < 3 THEN RAISE EXCEPTION 'Give the bank name'; END IF;
    WHEN 'present_address', 'permanent_address' THEN IF length(v) < 10 THEN RAISE EXCEPTION 'Give the full address with city and PIN code'; END IF;
    ELSE RAISE EXCEPTION 'This detail cannot be sent from here';
  END CASE;
  UPDATE public.employee_detail_submissions SET status = 'replaced' WHERE candidate_id = me AND field_key = _field AND status = 'submitted';
  INSERT INTO public.employee_detail_submissions(candidate_id, field_key, value) VALUES (me, _field, v) RETURNING id INTO id_;
  SELECT full_name INTO nm FROM public.candidates WHERE id = me;
  FOR u IN SELECT public.document_reviewer_user_ids_for(me) LOOP
    IF u IS DISTINCT FROM auth.uid() AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u
         AND n.type = 'document_submitted' AND n.entity_id = me::text AND n.read_at IS NULL) THEN
      PERFORM public.rec_notify(u, 'document_submitted', 'Documents to verify · ' || coalesce(nm, 'employee'),
        coalesce(nm, 'An employee') || ' sent documents or details for verification.', '/admin/hr/recruitment/documents', me);
    END IF;
  END LOOP;
  RETURN id_;
END $function$
;

CREATE OR REPLACE FUNCTION public.document_receipts_review_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := public.current_user_candidate_id(); u uuid; nm text;
BEGIN
  IF NEW.candidate_id IS NOT NULL AND NEW.candidate_id = me THEN
    NEW.review_status := 'submitted'; NEW.review_note := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL;
    SELECT full_name INTO nm FROM public.candidates WHERE id = me;
    FOR u IN SELECT public.document_reviewer_user_ids_for(me) LOOP
      IF u IS DISTINCT FROM auth.uid() AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u
           AND n.type = 'document_submitted' AND n.entity_id = me::text AND n.read_at IS NULL) THEN
        PERFORM public.rec_notify(u, 'document_submitted', 'Documents to verify · ' || coalesce(nm, 'employee'),
          coalesce(nm, 'An employee') || ' sent documents or details for verification.', '/admin/hr/recruitment/documents', me);
      END IF;
    END LOOP;
  ELSE
    NEW.review_status := 'verified'; NEW.reviewed_by := me; NEW.reviewed_at := now();
  END IF;
  RETURN NEW;
END $function$
;

-- A guard hired through a job opening goes to the client site chosen in the offer, on that role, as a guard.
-- Until now every offer was posted at the Pune office.
CREATE OR REPLACE FUNCTION public.rec_send_to_hr_head(_candidate_id uuid, _offer jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c record; _req uuid; d jsonb; _missing text[] := '{}'; k text;
begin
  if not public.current_user_can_recruit() then raise exception 'You do not have Recruitment access'; end if;
  select * into c from public.rec_candidates where id = _candidate_id for update;
  if not found then raise exception 'Candidate not found'; end if;
  if c.stage not in ('hr_approved', 'pending_onboarding') then
    raise exception 'Candidate must clear all rounds before the offer is sent (current stage: %)', c.stage;
  end if;
  if coalesce((_offer->>'monthly_ctc')::numeric, 0) <= 0 then raise exception 'Enter the offered monthly CTC'; end if;
  if coalesce(_offer->>'joining_date', '') = '' then raise exception 'Enter the date of joining'; end if;
  if coalesce(_offer->>'designation_id', '') = '' or coalesce(_offer->>'department_id', '') = '' then
    raise exception 'Pick designation and department';
  end if;
  if public.rec_applicant_side(c.id) = 'billable' and not coalesce(public.is_active_client_site(nullif(_offer->>'unit_id', '')::uuid), false) then
    raise exception 'Choose the client site this person will work at';
  end if;
  d := coalesce(c.employee_details, '{}'::jsonb);
  foreach k in array array['date_of_birth','gender','aadhaar_number','pan_number','permanent_address1','permanent_city','permanent_state','permanent_pincode','bank_account_number','bank_ifsc','emergency_contact_name','emergency_contact_mobile'] loop
    if coalesce(trim(d->>k), '') = '' then _missing := _missing || k; end if;
  end loop;
  if array_length(_missing, 1) > 0 then
    raise exception 'Complete the employee details first (missing: %)', array_to_string(_missing, ', ');
  end if;

  update public.rec_candidates set offer = _offer, stage = 'pending_onboarding' where id = c.id;
  select id into _req from public.rec_onboarding_requests where candidate_id = c.id and status = 'pending' limit 1;
  if _req is null then
    insert into public.rec_onboarding_requests(candidate_id, offer, requested_by) values (c.id, _offer, auth.uid()) returning id into _req;
  else
    update public.rec_onboarding_requests set offer = _offer where id = _req;
  end if;
  insert into public.rec_events(candidate_id, event, details)
  values (c.id, 'sent_to_hr_head', 'Offer ₹' || (_offer->>'monthly_ctc') || ' / month, joining ' || (_offer->>'joining_date'));
  return _req;
end; $function$
;
CREATE OR REPLACE FUNCTION public.rec_onboard_do(_request_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; c record; prev record; o jsonb; d jsonb; _new uuid; _code text; _doj date; _live boolean; _nb boolean; mgr uuid; who text;
begin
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
  select coalesce(op.billing_class, 'non_billable') <> 'billable' into _nb from public.rec_openings op where op.id = c.opening_id;
  _nb := coalesce(_nb, true);
  -- Someone who works at a client is never posted at Radiant's own office.
  if not _nb and not coalesce(public.is_active_client_site(nullif(o->>'unit_id', '')::uuid), false) then
    raise exception 'Choose the client site for % in the offer first (send the offer back to Recruitment).', c.full_name;
  end if;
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
      _nb, 'approved', coalesce(nullif(o->>'role_key',''), case when _nb then '' else 'guard' end), _live,
      jsonb_build_object('recruitment', jsonb_build_object('rec_candidate_id', c.id, 'code', c.code, 'offer', o,
        'activation', case when _live then 'done' else 'scheduled' end)),
      nullif(d->>'date_of_birth','')::date, coalesce(d->>'gender',''), coalesce(d->>'marital_status',''), coalesce(d->>'religion',''), coalesce(d->>'caste_category',''), coalesce(d->>'alt_mobile',''),
      nullif(d->>'aadhaar_number',''), upper(nullif(d->>'pan_number','')),
      coalesce(d->>'permanent_address1',''), coalesce(d->>'permanent_address2',''), coalesce(d->>'permanent_landmark',''), coalesce(d->>'permanent_city',''), coalesce(d->>'permanent_district',''), coalesce(d->>'permanent_state',''), coalesce(d->>'permanent_pincode',''), coalesce(nullif(d->>'permanent_country',''), 'India'),
      coalesce((d->>'same_as_permanent')::boolean, true),
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address1','') else coalesce(d->>'present_address1','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_address2','') else coalesce(d->>'present_address2','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_landmark','') else coalesce(d->>'present_landmark','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_city','') else coalesce(d->>'present_city','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_district','') else coalesce(d->>'present_district','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_state','') else coalesce(d->>'present_state','') end,
      case when coalesce((d->>'same_as_permanent')::boolean, true) then coalesce(d->>'permanent_pincode','') else coalesce(d->>'present_pincode','') end,
      'India',
      coalesce(nullif(d->>'bank_account_holder',''), c.full_name), coalesce(d->>'bank_account_number',''), upper(coalesce(d->>'bank_ifsc','')), coalesce(d->>'bank_name',''), coalesce(d->>'bank_branch',''), coalesce(nullif(d->>'bank_account_type',''), 'Savings'),
      coalesce(d->>'emergency_contact_name',''), coalesce(d->>'emergency_contact_relation',''), coalesce(d->>'emergency_contact_mobile',''),
      jsonb_strip_nulls(jsonb_build_object('uan', nullif(d->>'uan',''), 'esic_number', nullif(d->>'esic_number',''))),
      jsonb_strip_nulls(jsonb_build_object('blood_group', nullif(d->>'blood_group',''))),
      jsonb_strip_nulls(jsonb_build_object('father_name', nullif(d->>'father_name',''), 'mother_name', nullif(d->>'mother_name',''), 'spouse_name', nullif(d->>'spouse_name',''))))
  returning id, employee_code into _new, _code;
  insert into public.candidate_units(candidate_id, unit_id, is_primary, designation_id)
  select _new, x.unit_id, true, case when _nb then null else x.designation_id end from public.candidates x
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
  -- New team member: the person's reporting managers and the recruiter who sent the offer.
  who := c.full_name || ' (employee ' || _code || ') ' || case when _live then 'has joined' else 'joins on ' || to_char(_doj, 'DD Mon YYYY') end;
  for mgr in select distinct x from (
      select nullif(o->>'reports_to','')::uuid x where nullif(o->>'reports_to','') is not null
      union select crm.manager_id from public.candidate_reporting_managers crm where crm.candidate_id = _new) m loop
    perform public.rec_notify(public.get_user_id_by_candidate_id(mgr), 'new_team_member', 'New team member · ' || c.full_name,
      who || '.', '/admin/candidates/' || _new || '/details', _new);
  end loop;
  perform public.rec_notify(r.requested_by, 'recruitment', 'Onboarded · ' || c.full_name,
    who || '. Set up the salary next.', '/admin/employees?tab=employee&edit=' || _new, _new);
  return _code;
end; $function$
;

-- The next cron run fills the side counts.
DELETE FROM public.rpc_cache WHERE key LIKE 'document_followup_%';
NOTIFY pgrst, 'reload schema';
