-- Duties across sites (owner 25-Dec): a contract may count a guard's regular duties over ALL the sites he
-- worked in the month (16 + 10 + 5 = 26 regular + 5 OT) instead of regular only at his main site, and may
-- bill "days x deployment first, rest OT" on any billing days choice. Both are dated; NULL = off / as before.
alter table public.client_contracts
  add column if not exists salary_guard_count_from date,
  add column if not exists salary_guard_second_duty text not null default 'ot',
  add column if not exists salary_duty_limit text not null default 'designation',
  add column if not exists invoice_main_fills_from date,
  add column if not exists invoice_duty_limit text not null default 'designation';
do $$ begin
  if not exists (select 1 from pg_constraint where conname='client_contracts_duty_limit_chk') then
    alter table public.client_contracts add constraint client_contracts_duty_limit_chk
      check (salary_duty_limit ~ '^(designation|month|month-([1-9]|1[0-9])|[1-9]|[1-5][0-9]|6[0-2])$' and invoice_duty_limit ~ '^(designation|month|month-([1-9]|1[0-9])|[1-9]|[1-5][0-9]|6[0-2])$');
  end if;
  if not exists (select 1 from pg_constraint where conname='client_contracts_guard_second_duty_chk') then
    alter table public.client_contracts add constraint client_contracts_guard_second_duty_chk check (salary_guard_second_duty in ('ot','regular'));
  end if;
end $$;
comment on column public.client_contracts.salary_guard_count_from is 'Salary periods starting on/after this date count a guard''s regular duties over all his sites that have this on. NULL = each site on its own.';
comment on column public.client_contracts.salary_guard_second_duty is 'With salary_guard_count_from: a second duty on the same date is ot (default) or counts as regular.';
comment on column public.client_contracts.salary_duty_limit is 'Regular duties per guard per month: designation (its payroll days), month, month-4, or a number such as 26.';
comment on column public.client_contracts.invoice_duty_limit is 'Regular duties per deployed person on the invoice: designation (its billing days), month, month-4, or a number.';
comment on column public.client_contracts.invoice_main_fills_from is 'invoice_main_fills_posts works on every billing days choice for periods starting on/after this date. NULL = only on the 5th Sunday days choice.';

-- One read for payroll, the employee duty sheet and the counter on the attendance sheet: every duty row of
-- these people in each site's own salary period ending in the month. Never returns pay or hidden details.
create or replace function public.guard_month_duties(_cands uuid[], _month date)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $fn$
declare
  m date := date_trunc('month', _month)::date;
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_all boolean;
  v_me uuid;
  v_units uuid[];
  v_ids uuid[];
begin
  if _cands is null or cardinality(_cands) = 0 or m is null then return '[]'::jsonb; end if;
  if cardinality(_cands) > 6000 then raise exception 'Too many people in one request.'; end if;
  if not v_service then
    if auth.uid() is null then raise exception 'Not allowed'; end if;
    v_all := coalesce(public.is_admin_user(), false)
      or coalesce(public.current_user_office_all_sites(), false)
      or coalesce(public.current_user_can_process_payroll(), false)
      or (coalesce(public.current_user_is_backoffice(), false) and coalesce(public.current_user_role_key(), '') <> 'field_officer'
          and (coalesce(public.current_user_module_access('payroll', 'view'), false) or coalesce(public.current_user_module_access('invoice', 'view'), false)));
  end if;
  if v_service or v_all then
    v_ids := _cands;
  else
    v_me := public.current_user_candidate_id();
    v_units := coalesce(public.current_user_unit_ids(), '{}'::uuid[]);
    if coalesce(public.current_user_role_key(), '') = 'field_officer' then
      v_units := v_units || coalesce(public.current_user_manage_attendance_unit_ids(), '{}'::uuid[]);
    end if;
    if not coalesce(public.current_user_is_backoffice(), false) then v_units := '{}'::uuid[]; end if;
    select coalesce(array_agg(c), '{}'::uuid[]) into v_ids from unnest(_cands) c
     where c = v_me
        or exists (select 1 from attendance_entries a where a.candidate_id = c and a.unit_id = any (v_units) and a.entry_date between m - 45 and m + 31)
        or exists (select 1 from candidate_units cu where cu.candidate_id = c and cu.unit_id = any (v_units));
    if cardinality(v_ids) = 0 then raise exception 'Not allowed'; end if;
  end if;

  return (
    with e as (
      select a.* from attendance_entries a where a.candidate_id = any (v_ids) and a.entry_date between m - 45 and m + 31
    ),
    us as (select distinct unit_id from e),
    pc as (
      select us.unit_id, k.*
      from us left join lateral (
        select cc.id contract_id, cc.is_internal, cc.salary_guard_count_from gf, cc.salary_guard_second_duty sd, cc.salary_duty_limit lim, b.ps, b.pe
        from client_contracts cc
        left join payroll_windows w on w.id = cc.payroll_window_id
        cross join lateral attendance_period_bounds(w.window_start_day, w.window_end_day, m) b
        where cc.unit_id = us.unit_id and cc.record_type = 'client' and cc.status in ('active', 'expired')
        order by (cc.start_date <= b.pe and (cc.end_date is null or cc.end_date >= b.ps)) desc,
                 case when cc.start_date <= b.pe and (cc.end_date is null or cc.end_date >= b.ps) then null else cc.status end asc nulls first,
                 cc.start_date desc nulls last, cc.status, cc.created_at desc
        limit 1) k on true
    ),
    p as (
      select unit_id, contract_id, coalesce(ps, m) ps, coalesce(pe, (m + interval '1 month - 1 day')::date) pe,
             (gf is not null and coalesce(ps, m) >= gf and not coalesce(is_internal, false)) on_, coalesce(sd, 'ot') sd, coalesce(lim, 'designation') lim
      from pc
    ),
    d as (
      select e.*, p.contract_id, p.ps, p.pe, p.on_, p.sd from e join p on p.unit_id = e.unit_id
      join candidates c on c.id = e.candidate_id
      where e.entry_date between p.ps and p.pe
        and (coalesce(e.code, '') <> '' or coalesce(e.ot_hours, 0) > 0)
        -- the same leaving day payroll uses
        and (c.offboarded_at is null or (c.status = 'active' and c.is_enabled) or e.entry_date <= (c.offboarded_at at time zone 'Asia/Kolkata')::date)
    ),
    lines as (select distinct unit_id, contract_id, designation_id, ps, pe from d),
    base as (
      select l.unit_id, l.designation_id, x.name days_name, coalesce(b.weekly_off_top_up and b.method = 'actual_minus_days', false) sun,
        case when b.weekly_off_top_up and b.method = 'actual_minus_days' then greatest((l.pe - l.ps + 1) - coalesce(b.fixed_days, 0), 0)
             when b.weekly_off_top_up then b.fixed_days
             else public.present_cap_for_period(b.id, l.ps, l.pe) end base
      from lines l
      left join lateral (
        select coalesce(rr.payroll_day_base_id, r.payroll_day_base_id) bid from contract_resources r
        left join lateral (select v.payroll_day_base_id from contract_rate_revisions v
          where v.resource_id = r.id and v.status in ('approved', 'expired') and v.effective_from <= l.pe
          order by v.effective_from desc, v.approved_at desc nulls last limit 1) rr on true
        where r.contract_id = l.contract_id
        order by (r.designation_id is not distinct from l.designation_id) desc, r.sort_order, r.created_at limit 1) q on true
      left join payroll_day_bases b on b.id = q.bid
      left join lateral (select b.name) x on true
    )
    select jsonb_build_object(
      'sites', (select coalesce(jsonb_agg(jsonb_build_object('u', p.unit_id, 'code', u.code, 'name', u.name, 's', p.ps, 'e', p.pe, 'on', p.on_, 'sd', p.sd, 'lim', p.lim,
                  'ph', case when u.ph_enabled then u.ph_day_value else 0 end)), '[]'::jsonb)
                from p join units u on u.id = p.unit_id where p.unit_id in (select unit_id from d)),
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('u', b.unit_id, 'd', b.designation_id, 'n', dg.name, 'base', b.base, 'days', b.days_name, 'sun', b.sun)), '[]'::jsonb)
                from base b left join designations dg on dg.id = b.designation_id),
      'rows', (select coalesce(jsonb_agg(jsonb_build_array(
                 d.candidate_id, d.unit_id, d.entry_date, d.designation_id, d.shift_hours, coalesce(d.code, ''), coalesce(d.ot_hours, 0),
                 case when d.is_reliever then 1 else 0 end,
                 case when d.rule_applied then coalesce(d.rule_orig_code, '') end,
                 case when d.rule_applied then coalesce(d.rule_orig_ot, 0) end,
                 case when exists (select 1 from attendance_role_choices rc where rc.candidate_id = d.candidate_id and rc.unit_id = d.unit_id and rc.month = m and rc.is_reliever) then 1 else 0 end
               ) order by d.entry_date, d.id), '[]'::jsonb) from d),
      -- payslips already processed for the same period: what they paid as OT, and whether they took PT / LWF
      'paid', (select coalesce(jsonb_agg(jsonb_build_array(z.candidate_id, z.unit_id, z.ed_days, case when z.monthly then 1 else 0 end, case when z.amending then 1 else 0 end)), '[]'::jsonb)
               from (select distinct on (pr.id, sn.candidate_id) sn.candidate_id, pr.unit_id, sn.ed_days,
                       exists (select 1 from attendance_sheets ash where ash.unit_id = p.unit_id and ash.period_start = p.ps and ash.period_end = p.pe and ash.amendment_status in ('open', 'submitted', 'approved')) amending,
                       exists (select 1 from jsonb_array_elements(sn.deductions) x where x->>'name' ~* 'professional\s*tax|\mpt\M|\mlwf\M|labou?r\s*welfare' and coalesce((x->>'amount')::numeric, 0) > 0) monthly
                     from p join payroll_runs pr on pr.unit_id = p.unit_id and pr.period_start = p.ps and pr.period_end = p.pe and pr.payroll_status = 'processed'
                     join payroll_run_snapshots sn on sn.payroll_run_id = pr.id and sn.candidate_id = any (v_ids)
                     where p.on_ order by pr.id, sn.candidate_id, sn.version desc) z))
  );
end $fn$;
revoke all on function public.guard_month_duties(uuid[], date) from public, anon;
grant execute on function public.guard_month_duties(uuid[], date) to authenticated, service_role;

-- The bulk invoice / payroll read carries the new settings.
do $$ declare f text; g text; begin
  f := pg_get_functiondef('public.invoice_period_entries(jsonb)'::regprocedure);
  if position('salary_guard_count_from' in f) = 0 then
    g := replace(f, $a$'invoice_main_fills_posts', c.invoice_main_fills_posts)$a$, $a$'invoice_main_fills_posts', c.invoice_main_fills_posts,
      'invoice_main_fills_from', c.invoice_main_fills_from, 'invoice_duty_limit', c.invoice_duty_limit,
      'salary_guard_count_from', c.salary_guard_count_from)$a$);
    if g = f then raise exception 'invoice_period_entries not as expected'; end if;
    execute g;
  end if;
end $$;

-- A guard's salary at one site now depends on his duties at the others: when they change, the saved
-- finance totals of those other sites are worked out again. Quiet while no contract has the option on.
create index if not exists client_contracts_guard_count_idx on public.client_contracts (unit_id) where salary_guard_count_from is not null;
create or replace function public.dirty_guard_count_totals()
returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if not exists (select 1 from client_contracts where salary_guard_count_from is not null) then return null; end if;
  with changed as (select distinct candidate_id, unit_id, entry_date from changed_rows),
  hit as (
    select distinct t.unit_id, t.period_start, t.period_end
    from changed c
    join client_contracts k on k.unit_id = c.unit_id and k.salary_guard_count_from is not null
    join attendance_entries a on a.candidate_id = c.candidate_id and a.unit_id <> c.unit_id and a.entry_date between c.entry_date - 31 and c.entry_date + 31
    join client_contracts o on o.unit_id = a.unit_id and o.salary_guard_count_from is not null
    join finance_period_totals t on t.unit_id = a.unit_id and c.entry_date between t.period_start and t.period_end
  )
  update finance_period_totals t set generation = generation + 1, retry_after = null
    from hit where hit.unit_id = t.unit_id and hit.period_start = t.period_start and hit.period_end = t.period_end;
  return null;
end $fn$;
revoke all on function public.dirty_guard_count_totals() from public, anon, authenticated;
drop trigger if exists zy_guard_count_ins on public.attendance_entries;
drop trigger if exists zy_guard_count_upd on public.attendance_entries;
drop trigger if exists zy_guard_count_del on public.attendance_entries;
create trigger zy_guard_count_ins after insert on public.attendance_entries referencing new table as changed_rows for each statement execute function public.dirty_guard_count_totals();
create trigger zy_guard_count_upd after update on public.attendance_entries referencing new table as changed_rows for each statement execute function public.dirty_guard_count_totals();
create trigger zy_guard_count_del after delete on public.attendance_entries referencing old table as changed_rows for each statement execute function public.dirty_guard_count_totals();

-- Closed months never change: the start date can only sit after the last invoiced month (invoice option)
-- and the last approved payroll (salary option), and an option that already covers one cannot be moved.
-- When a site joins or leaves the count, the other sites of its guards are worked out again too.
create or replace function public.client_contract_duty_count_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_closed date; v_edge date;
begin
  if new.salary_guard_count_from is distinct from old.salary_guard_count_from
     or ((new.salary_guard_second_duty, new.salary_duty_limit) is distinct from (old.salary_guard_second_duty, old.salary_duty_limit) and new.salary_guard_count_from is not null) then
    v_edge := least(new.salary_guard_count_from, old.salary_guard_count_from);
    select max(period_end) into v_closed from payroll_runs where unit_id = new.unit_id and status = 'approved' and period_start >= v_edge;
    if v_closed is not null then
      raise exception 'Payroll up to % is already processed at this site. Start the guard''s duty count from a later salary period.', to_char(v_closed, 'DD-Mon-YYYY');
    end if;
    update finance_period_totals t set generation = generation + 1, retry_after = null
      from (select distinct a2.unit_id from (select distinct candidate_id from attendance_entries where unit_id = new.unit_id and entry_date >= v_edge) c
            join attendance_entries a2 on a2.candidate_id = c.candidate_id and a2.entry_date >= v_edge
            join client_contracts o on o.unit_id = a2.unit_id and o.salary_guard_count_from is not null) s
      where s.unit_id = t.unit_id and t.period_end >= v_edge;
  end if;
  if new.invoice_main_fills_from is distinct from old.invoice_main_fills_from
     or ((new.invoice_main_fills_posts, new.invoice_duty_limit) is distinct from (old.invoice_main_fills_posts, old.invoice_duty_limit) and coalesce(new.invoice_main_fills_from, old.invoice_main_fills_from) is not null) then
    v_edge := least(new.invoice_main_fills_from, old.invoice_main_fills_from);
    select max(f.period_end) into v_closed from final_invoice_units f where f.unit_id = new.unit_id and f.period_start >= v_edge;
    if v_closed is not null then
      raise exception 'The invoice up to % is already generated at this site. Start "deployment first" from a later invoice period.', to_char(v_closed, 'DD-Mon-YYYY');
    end if;
  end if;
  return new;
end $fn$;
revoke all on function public.client_contract_duty_count_guard() from public, anon, authenticated;
drop trigger if exists b0_duty_count_guard on public.client_contracts;
create trigger b0_duty_count_guard before update of salary_guard_count_from, salary_guard_second_duty, salary_duty_limit, invoice_duty_limit, invoice_main_fills_from, invoice_main_fills_posts on public.client_contracts
  for each row execute function public.client_contract_duty_count_guard();
