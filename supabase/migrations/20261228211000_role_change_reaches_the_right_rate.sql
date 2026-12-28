-- Owner 28-Dec (answer 14): a change on a contract role must reach the rate that is billing now, and when bills are
-- already made the person chooses: from the next invoice, or the existing bills too.

create or replace function public._rate_lines_same(_a jsonb, _b jsonb) returns boolean
language sql immutable set search_path to 'public' as $$
  select (select coalesce(array_agg(x order by x), '{}') from (select lower(trim(e->>'name')) || '|' || round(coalesce(nullif(e->>'amount','')::numeric, 0), 2) x from jsonb_array_elements(case when jsonb_typeof(_a) = 'array' then _a else '[]' end) e) q)
       = (select coalesce(array_agg(x order by x), '{}') from (select lower(trim(e->>'name')) || '|' || round(coalesce(nullif(e->>'amount','')::numeric, 0), 2) x from jsonb_array_elements(case when jsonb_typeof(_b) = 'array' then _b else '[]' end) e) q)
$$;

create or replace function public._role_rate_in_force(_resource uuid) returns contract_rate_revisions
language sql stable security definer set search_path to 'public' as $$
  select v from contract_rate_revisions v where v.resource_id = _resource and v.status in ('approved', 'expired') and v.effective_from is not null
     and v.effective_from <= (now() at time zone 'Asia/Kolkata')::date and (v.effective_to is null or v.effective_to >= (now() at time zone 'Asia/Kolkata')::date)
   order by v.effective_from desc limit 1
$$;

/** What a change on each role of a contract would touch: the dated rate in force, and the bills / payrolls already made with it. */
create or replace function public.contract_role_change_effect(_contract uuid)
returns table(resource_id uuid, rate_from date, same_as_rate boolean, closed boolean, first_open date, invoices jsonb, next_rate date, draft_open boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare r contract_resources; v contract_rate_revisions; k client_contracts; info jsonb; since date;
begin
  if not (current_user_module_access('contracts', 'view') or current_user_has_contract_edit_grant(_contract)) then
    raise exception 'You cannot open this contract' using errcode = '42501'; end if;
  select * into k from client_contracts where id = _contract;
  for r in select * from contract_resources x where x.contract_id = _contract loop
    v := _role_rate_in_force(r.id);
    since := coalesce(v.effective_from, k.start_date, date '2000-01-01');
    info := rate_change_closed_info(r.id, since, null);
    resource_id := r.id; rate_from := v.effective_from;
    same_as_rate := v.id is null or (_rate_lines_same(r.components, v.components) and _rate_lines_same(r.benefits, v.benefits)
      and _rate_lines_same(r.deductions, v.deductions) and _rate_lines_same(r.employer_contributions, v.employer_contributions));
    closed := (info->>'closed')::boolean; first_open := (info->>'first_open')::date;
    select coalesce(jsonb_agg(jsonb_build_object('start', f.period_start, 'end', f.period_end) order by f.period_start), '[]') into invoices
      from (select distinct period_start, period_end from final_invoice_units where unit_id = k.unit_id and period_end >= since) f;
    select min(effective_from) into next_rate from contract_rate_revisions n where n.resource_id = r.id and n.status = 'approved' and n.effective_from > (now() at time zone 'Asia/Kolkata')::date;
    draft_open := exists (select 1 from contract_rate_revisions n where n.resource_id = r.id and n.status = 'new_rate');
    return next;
  end loop;
end $$;

/**
 * _mode 'current': the change also goes into the dated rate that bills now (from that rate's own start).
 * _mode 'next':    the role keeps its rate; the change starts on the first day not yet billed or paid.
 * _patch holds only the changed parts of the rate, in contract_rate_revisions' own column names.
 */
create or replace function public.contract_role_change_apply(_resource uuid, _mode text, _patch jsonb) returns text
language plpgsql security definer set search_path to 'public' as $$
declare r contract_resources; v contract_rate_revisions; n contract_rate_revisions; info jsonb; new_id uuid; k client_contracts;
  allowed text[] := array['gross','components','benefits','deductions','employer_contributions','salary_structure','payroll_day_base_id','billing_day_base_id','shift_hours',
                          'ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi','round_off_final'];
begin
  if exists (select 1 from jsonb_object_keys(_patch) x where x <> all(allowed)) then raise exception 'Unknown rate field'; end if;
  select * into r from contract_resources where id = _resource for update;
  if r.id is null then raise exception 'Contract role not found'; end if;
  select * into k from client_contracts where id = r.contract_id;
  if not (current_user_can_edit_contract_rates() or (_mode = 'current' and (current_user_has_permission('contracts', 'resources', 'edit')
       or current_user_has_permission('contracts', 'edit_existing_rates', 'edit') or current_user_has_contract_edit_grant(r.contract_id)))) then
    raise exception 'You do not have permission to change this rate' using errcode = '42501'; end if;
  v := _role_rate_in_force(r.id);

  if _mode = 'current' then
    if v.id is null then return 'role'; end if;
    -- OT not dated on the rate is read from the role itself.
    if v.ot_basis is null then _patch := _patch - array['ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi']; end if;
    n := jsonb_populate_record(v, _patch);
    update contract_rate_revisions set gross = n.gross, components = n.components, benefits = n.benefits, deductions = n.deductions, employer_contributions = n.employer_contributions,
      salary_structure = n.salary_structure, payroll_day_base_id = n.payroll_day_base_id, billing_day_base_id = n.billing_day_base_id, shift_hours = n.shift_hours,
      ot_basis = n.ot_basis, ot_multiplier = n.ot_multiplier, ot_formula = n.ot_formula, ot_hourly_rate = n.ot_hourly_rate, ot_hourly_esic = n.ot_hourly_esic, ot_esi = n.ot_esi,
      round_off_final = n.round_off_final, updated_at = now() where id = v.id;
    return to_char(v.effective_from, 'DD Mon YYYY');
  elsif _mode = 'next' then
    if exists (select 1 from contract_rate_revisions x where x.resource_id = r.id and x.status = 'new_rate') then
      raise exception 'A revised rate is already being prepared for this designation. Finish or discard it first.'; end if;
    info := rate_change_closed_info(r.id, coalesce(v.effective_from, k.start_date, date '2000-01-01'), null);
    -- Earlier months keep the OT and rounding they were billed with.
    update contract_rate_revisions x set ot_basis = r.ot_basis, ot_multiplier = r.ot_multiplier, ot_formula = r.ot_formula, ot_hourly_rate = r.ot_hourly_rate, ot_hourly_esic = r.ot_hourly_esic, ot_esi = r.ot_esi
     where _patch ? 'ot_basis' and x.resource_id = r.id and x.status in ('approved', 'expired') and x.ot_basis is null;
    update contract_rate_revisions x set round_off_final = r.round_off_final
     where _patch ? 'round_off_final' and x.resource_id = r.id and x.status in ('approved', 'expired') and x.round_off_final is null;
    n := jsonb_populate_record(null::contract_rate_revisions, (to_jsonb(r) - array['ot_basis','ot_multiplier','ot_formula','ot_hourly_rate','ot_hourly_esic','ot_esi','round_off_final']) || _patch);
    insert into contract_rate_revisions(contract_id, resource_id, status, gross, components, benefits, deductions, employer_contributions, salary_structure, payroll_day_base_id, billing_day_base_id, shift_hours,
        ot_basis, ot_multiplier, ot_formula, ot_hourly_rate, ot_hourly_esic, ot_esi, round_off_final, created_by)
      values (r.contract_id, r.id, 'new_rate', n.gross, n.components, n.benefits, n.deductions, n.employer_contributions, n.salary_structure, n.payroll_day_base_id, n.billing_day_base_id, n.shift_hours,
        n.ot_basis, n.ot_multiplier, n.ot_formula, n.ot_hourly_rate, n.ot_hourly_esic, n.ot_esi, n.round_off_final, auth.uid()) returning id into new_id;
    perform approve_contract_rate_revision(new_id, (info->>'first_open')::date, null);
    return to_char((info->>'first_open')::date, 'DD Mon YYYY');
  end if;
  raise exception 'Choose when the change starts';
end $$;
revoke all on function public._rate_lines_same(jsonb, jsonb), public._role_rate_in_force(uuid), public.contract_role_change_effect(uuid), public.contract_role_change_apply(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.contract_role_change_effect(uuid), public.contract_role_change_apply(uuid, text, jsonb) to authenticated;
