-- Faults found in the 2-Jan review of hiring, exits, uniform collection and payments.
do $do$
declare p record; d text;
begin
  for p in select * from (values
    -- 1. An offer cannot change while it waits: the approver decides exactly what was shown.
    ('public.rec_send_to_hr_head(uuid,jsonb)',
     $a$  update public.rec_candidates set offer = _offer, stage = 'pending_onboarding' where id = c.id;
  select id into _req$a$,
     $b$  select r.id, r.offer into prev from public.rec_onboarding_requests r where r.candidate_id = c.id and r.status = 'pending' limit 1;
  if found then
    if prev.offer = _offer then return prev.id; end if;
    raise exception 'This offer is already waiting for approval, so it cannot be changed now. Ask the approver to send it back first.';
  end if;
  update public.rec_candidates set offer = _offer, stage = 'pending_onboarding' where id = c.id;
  select id into _req$b$),
    -- 2. Department and billable / non-billable follow the new job, never the old one.
    ('public.rehire_enable(uuid,text)',
     $a$'role_key', 'unit_id', 'designation_id', 'reports_to', 'is_disabled', 'no_hire', 'created_by', 'application_date'];$a$,
     $b$'role_key', 'unit_id', 'designation_id', 'reports_to', 'is_disabled', 'no_hire', 'created_by', 'application_date', 'department_id', 'non_billable'];$b$),
    ('public.rehire_enable(uuid,text)',
     $a$'application_date', (r.created_at at time zone 'Asia/Kolkata')::date, 'preferred_joining_date', joined,$a$,
     $b$'department_id', case when coalesce(nullif(r.role_key, ''), 'guard') not in ('guard', 'security_guard') and r.role_key = o.role_key then o.department_id end,
         'non_billable', coalesce((select not u.is_billable from public.units u where u.id = r.unit_id), coalesce(nullif(r.role_key, ''), 'guard') not in ('guard', 'security_guard')),
         'application_date', (r.created_at at time zone 'Asia/Kolkata')::date, 'preferred_joining_date', joined,$b$),
    -- 7. The old mobile number now belongs to someone else: say so in plain words.
    ('public.rehire_enable(uuid,text)',
     $a$  joined := coalesce(r.joining_date,$a$,
     $b$  perform public._rehire_mobile_free(o.id);
  joined := coalesce(r.joining_date,$b$),
    ('public.rehire_requests_fill_person()',
     $a$  return new;
end$a$,
     $b$  if tg_op = 'INSERT' then perform public._rehire_mobile_free(new.previous_candidate_id); end if;
  return new;
end$b$),
    -- 4. A request sent without a joining date gets its date at the last step.
    ('public.rehire_requests_locked_after_send()',
     $a$'updated_at'] LOOP o := o - k; n := n - k; END LOOP;$a$,
     $b$'updated_at'] LOOP o := o - k; n := n - k; END LOOP;
  IF OLD.joining_date IS NULL THEN o := o - 'joining_date'; n := n - 'joining_date'; END IF;$b$),
    -- 10. The same uniform collected from two screens is counted once.
    ('public.inv_collect_from_person(jsonb)',
     $a$    sort := sort + 1;$a$,
     $b$    IF qty > coalesce((SELECT sum(b.qty) FROM public.inv_stock_balances b WHERE b.location_type = ptype AND b.location_id = person
                         AND b.item_id = (l->>'item_id')::uuid AND b.size_value = coalesce(l->>'size_value', '')), 0)
       AND EXISTS (SELECT 1 FROM public.inv_issuance_lines x JOIN public.inv_issuances i ON i.id = x.issuance_id
                    WHERE i.kind = 'collection' AND i.source_id = person AND i.id <> iss AND i.status = 'completed' AND i.issued_at > now() - interval '7 days'
                      AND x.item_id = (l->>'item_id')::uuid AND x.size_value = coalesce(l->>'size_value', '')) THEN
      RAISE EXCEPTION 'This uniform was already collected from this person. Refresh the page to see what is left.' USING ERRCODE = 'check_violation';
    END IF;
    sort := sort + 1;$b$),
    -- 9. Someone who never joined has no employee ID: not a former employee.
    ('public.rec_request_hire',
     $a$c.employee_code is not null)$a$,
     $b$coalesce(c.employee_code, '') <> '' and c.status = 'inactive')$b$),
    ('public.rec_request_hire',
     $a$is still working — no rehire needed', former.full_name using errcode = '22023'; end if;$a$,
     $b$is still working — no rehire needed', former.full_name using errcode = '22023'; end if;
    if former.status <> 'inactive' or coalesce(former.employee_code, '') = '' then
      raise exception '% never joined, so this is not a rehire. Send a new hiring request with their details.', former.full_name using errcode = '22023'; end if;$b$),
    -- Two people recording the same money: above the invoice only with the reason written.
    ('public.invoice_payment_not_already_paid()',
     $a$  RETURN NEW;
END$a$,
     $b$  IF coalesce(total, 0) > 0 AND got + NEW.amount + coalesce(NEW.tds, 0) > total + 1 AND coalesce(trim(NEW.note), '') = '' THEN
    RAISE EXCEPTION 'This is more than what is still due on the invoice (% left). Refresh to see the payments already recorded, or write why in the note.', round(total - got, 2) USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END$b$)
  ) as v(fn, a, b) loop
    if p.fn like '%(%' then d := pg_get_functiondef(p.fn::regprocedure);
    else select pg_get_functiondef(x.oid) into strict d from pg_proc x where x.pronamespace = 'public'::regnamespace and x.proname = replace(p.fn, 'public.', ''); end if;
    if position(p.b in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, p.a, ''))) / length(p.a) <> 1 then raise exception 'Unexpected text in %: %', p.fn, left(p.a, 60); end if;
    execute replace(d, p.a, p.b);
  end loop;
end $do$;

create or replace function public._rehire_mobile_free(_old uuid)
returns void language plpgsql stable security definer set search_path to 'public' as $$
declare x text;
begin
  select n.full_name into x from public.candidates o join public.candidates n on n.mobile = o.mobile and n.id <> o.id and n.status <> 'inactive'
   where o.id = _old and coalesce(o.mobile, '') <> '' limit 1;
  if x is not null then
    raise exception 'This person''s old mobile number is now used by %. Ask HR to write the new number on the old employee record first, then send or finish the rehire.', x using errcode = 'check_violation';
  end if;
end $$;
revoke all on function public._rehire_mobile_free(uuid) from public, anon, authenticated;

-- 5. HR cancelled the exit: the manager's request closes too, and a new one can be sent later.
create or replace function public.team_exit_follow() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; st text;
begin
  st := case when not coalesce(new.is_enabled, true) or new.status = 'inactive' then 'done'
             when new.offboarding_details ->> 'collection_status' = 'pending' then 'started'
             when old.offboarding_details ->> 'collection_status' = 'pending' and new.offboarding_details ? 'last_cancelled_exit' then 'declined' end;
  if st is null then return null; end if;
  for r in update team_exit_requests x set status = st, updated_at = now(), decided_by = coalesce(x.decided_by, public.current_user_candidate_id()), decided_at = coalesce(x.decided_at, now()),
           decision_note = case when st = 'declined' then coalesce(nullif(new.offboarding_details #>> '{last_cancelled_exit,note}', ''), 'The exit was cancelled. The person is staying.') else x.decision_note end
     where x.candidate_id = new.id and x.status in ('requested','started') and x.status <> st and (st <> 'declined' or x.status = 'started') returning x.* loop
    perform public.rec_notify(r.requested_by_user, 'own_exit_request',
      case st when 'done' then 'Exit complete: ' when 'declined' then 'Exit cancelled: ' else 'Exit started: ' end || new.full_name,
      case st when 'done' then new.full_name || ' is offboarded.' when 'declined' then new.full_name || ' is staying. Send a new request if this changes.'
        else 'Recruitment has started the exit. Uniform and things are being collected.' end,
      '/admin/dashboard', r.id);
  end loop;
  return null;
end $$;
revoke all on function public.team_exit_follow() from public, anon;
notify pgrst, 'reload schema';
