-- Labour Welfare Fund once per person per month (owner, 1-Jan-2027).
-- Someone who works at several clients pays LWF once, and Radiant pays its share once. For people with duties at
-- two or more clients in the month this names the one client that takes each share: a payslip already processed
-- keeps what it took, then a typed LWF entry, then the client with most duties among those that charge LWF.
create or replace function public.lwf_month_sites(_cands uuid[], _month date)
returns table (candidate_id uuid, ee_unit uuid, er_unit uuid)
language plpgsql stable security definer set search_path to 'public'
as $function$
#variable_conflict use_column
declare m date := date_trunc('month', _month)::date;
begin
  if _cands is null or cardinality(_cands) = 0 or m is null then return; end if;
  if cardinality(_cands) > 6000 then raise exception 'Too many people in one request.'; end if;
  if coalesce(auth.role(), '') <> 'service_role' and not coalesce(public.current_user_is_backoffice(), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
with e as materialized (
  select a.candidate_id, a.unit_id, a.designation_id, a.entry_date, coalesce(a.ot_hours, 0) ot, coalesce(a.code, '') code
  from attendance_entries a where a.candidate_id = any (_cands) and a.entry_date between m - 45 and m + 31
    and (coalesce(a.code, '') not in ('', 'A', 'WO', 'W') or coalesce(a.ot_hours, 0) > 0)
),
multi as materialized (select candidate_id from e group by 1 having count(distinct unit_id) > 1),
em as materialized (select e.* from e join multi using (candidate_id)),
pc as materialized (
  select us.unit_id, k.contract_id, coalesce(k.is_internal, false) is_internal, coalesce(k.ps, m) ps, coalesce(k.pe, (m + interval '1 month - 1 day')::date) pe
  from (select distinct unit_id from em) us left join lateral (
    select cc.id contract_id, cc.is_internal, b.ps, b.pe
    from client_contracts cc
    left join payroll_windows w on w.id = cc.payroll_window_id
    cross join lateral attendance_period_bounds(w.window_start_day, w.window_end_day, m) b
    where cc.unit_id = us.unit_id and cc.record_type = 'client' and cc.status in ('active', 'expired')
    order by (cc.start_date <= b.pe and (cc.end_date is null or cc.end_date >= b.ps)) desc,
             case when cc.start_date <= b.pe and (cc.end_date is null or cc.end_date >= b.ps) then null else cc.status end asc nulls first,
             cc.start_date desc nulls last, cc.status, cc.created_at desc
    limit 1) k on true
),
d as materialized (
  select em.candidate_id, em.unit_id, em.designation_id, p.contract_id, p.pe, sum(coalesce(c.day_value, 0) * (coalesce(c.counts_as_present, false))::int + em.ot) duties
  from em join pc p on p.unit_id = em.unit_id and em.entry_date between p.ps and p.pe
  left join attendance_codes c on c.code = em.code and c.enabled
  group by 1, 2, 3, 4, 5
),
role_line as materialized (
  select r.contract_id, r.unit_id, r.designation_id,
    bool_or(x.side = 'ee') ee, bool_or(x.side = 'er') er
  from (select distinct contract_id, unit_id, designation_id, pe from d) r
  join units u on u.id = r.unit_id
  join contract_resources cr on cr.contract_id = r.contract_id and cr.designation_id = r.designation_id
  left join lateral (select v.salary_structure from contract_rate_revisions v
    where v.resource_id = cr.id and v.status in ('approved', 'expired') and v.effective_from <= r.pe
    order by v.effective_from desc, v.approved_at desc nulls last limit 1) rr on true
  cross join lateral (
    select 'ee' side, l from jsonb_array_elements(coalesce(coalesce(rr.salary_structure, cr.salary_structure) -> 'deductions', '[]')) l
    union all
    select 'er', l from jsonb_array_elements(coalesce(coalesce(rr.salary_structure, cr.salary_structure) -> 'employer_contributions', '[]')) l
  ) x
  where x.l ->> 'name' ~* '\mlwf\M|labou?r\s*welfare'
    -- a line with an amount or its own formula is charged as saved; a blank one follows the state's LWF months
    and (coalesce(nullif(x.l ->> 'formulaExpression', ''), nullif(x.l ->> 'formula_expression', '')) is not null
      or coalesce(x.l ->> 'amount', '0') !~ '^0*\.?0*$'
      or exists (select 1 from labour_welfare_funds f where f.enabled and lower(f.state) = lower(coalesce(nullif(u.pt_state, ''), u.billing_state, ''))
           and (coalesce(cardinality(f.deduction_months), 0) = 0 or extract(month from r.pe)::int = any (f.deduction_months))))
  group by 1, 2, 3
),
site as (
  select d.candidate_id, d.unit_id, max(d.pe) pe, sum(d.duties) duties, coalesce(bool_or(rl.ee), false) ee, coalesce(bool_or(rl.er), false) er
  from d left join role_line rl on rl.contract_id = d.contract_id and rl.designation_id = d.designation_id
  group by 1, 2
),
full_site as (
  select s.candidate_id, s.unit_id, s.duties, s.ee, s.er, coalesce(own.hit, false) typed, coalesce(pd.ee, false) paid_ee, coalesce(pd.er, false) paid_er
  from site s
  -- LWF typed for this person at this site (Deductions page / brought over from the old payroll)
  left join lateral (select true hit from deductions x where x.candidate_id = s.candidate_id and x.unit_id = s.unit_id and x.status = 'active'
      and x.deduction_name ~* '\mlwf\M|labou?r\s*welfare' and x.amount > 0 and x.deduction_date between m and s.pe limit 1) own on true
  -- a payslip already processed this month keeps what it took
  left join lateral (select
      exists (select 1 from jsonb_array_elements(z.deductions) l where l ->> 'name' ~* '\mlwf\M|labou?r\s*welfare' and coalesce((l ->> 'amount')::numeric, 0) > 0) ee,
      exists (select 1 from jsonb_array_elements(z.employer_contributions) l where l ->> 'name' ~* '\mlwf\M|labou?r\s*welfare' and coalesce((l ->> 'amount')::numeric, 0) > 0) er
    from (select sn.deductions, sn.employer_contributions from payroll_runs pr join payroll_run_snapshots sn on sn.payroll_run_id = pr.id and sn.candidate_id = s.candidate_id
      where pr.unit_id = s.unit_id and pr.period_end = s.pe and pr.payroll_status = 'processed' order by sn.version desc limit 1) z) pd on true
)
select f.candidate_id,
  (array_agg(f.unit_id order by f.paid_ee desc, f.typed desc, f.duties desc, f.unit_id) filter (where f.ee or f.typed or f.paid_ee))[1] ee_unit,
  (array_agg(f.unit_id order by f.paid_er desc, f.duties desc, f.unit_id) filter (where f.er or f.paid_er))[1] er_unit
from full_site f group by 1 having count(*) > 1;
end $function$;
revoke all on function public.lwf_month_sites(uuid[], date) from public, anon;
grant execute on function public.lwf_month_sites(uuid[], date) to authenticated, service_role;
