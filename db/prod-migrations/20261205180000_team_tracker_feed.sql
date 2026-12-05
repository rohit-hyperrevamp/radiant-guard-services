-- Team tracker feed: one row per client site for a month (the sites the attendance register lists: a client contract covers
-- the site's payroll period). System columns only; the Google Sheet keeps the team's own columns. Service role only.
create table if not exists public.team_tracker_config (
  id boolean primary key default true check (id),
  feed_key text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.team_tracker_config enable row level security;
revoke all on public.team_tracker_config from anon, authenticated;

create or replace function public.team_tracker_rows(p_month date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with m as (select date_trunc('month', p_month)::date ms, (date_trunc('month', p_month) + interval '1 month - 1 day')::date me),
k as (
  select distinct on (c.unit_id) c.unit_id, c.contract_code, c.status, c.start_date, c.end_date,
         coalesce(pw.window_start_day, 1) sd
    from client_contracts c left join payroll_windows pw on pw.id = c.payroll_window_id, m
   where c.record_type = 'client' and c.status in ('active','expired') and coalesce(c.is_internal,false) = false
     and c.start_date <= m.me and coalesce(c.end_date, '2999-12-31') >= (m.ms - interval '15 day')
   order by c.unit_id, (c.status = 'active') desc, c.start_date desc
),
p as (
  select k.*, coalesce(s.period_start, case when k.sd <= 1 then m.ms else (m.ms - interval '1 month' + make_interval(days => k.sd - 1))::date end) ps,
         coalesce(s.period_end, case when k.sd <= 1 then m.me else (m.ms + make_interval(days => k.sd - 2))::date end) pe,
         s.status sheet_status
    from k cross join m
    left join lateral (select x.period_start, x.period_end, x.status from attendance_sheets x
                        where x.unit_id = k.unit_id and date_trunc('month', x.period_end) = m.ms order by x.period_start limit 1) s on true
),
cov as (select p.* from p where exists (select 1 from client_contracts c where c.unit_id = p.unit_id and c.record_type='client'
          and c.status in ('active','expired') and c.start_date <= p.pe and coalesce(c.end_date,'2999-12-31') >= p.ps))
select coalesce(jsonb_agg(row order by row->>'cli'), '[]'::jsonb) from (
 select jsonb_build_object(
  'cli', u.code, 'client', u.name, 'organization', cu.name,
  'state', coalesce(nullif(u.client_state,''), nullif(u.billing_state,''), ''),
  'period_start', cov.ps, 'period_end', cov.pe, 'contract', cov.contract_code,
  'attendance_status', case coalesce(cov.sheet_status,'none') when 'approved' then 'Approved' when 'submitted' then 'Submitted'
       when 'rejected' then 'Rejected' else case when a.duties > 0 then 'In progress' else 'Not filled' end end,
  'people', coalesce(a.people,0), 'present_days', coalesce(a.p,0), 'absent_days', coalesce(a.ab,0), 'extra_duty', coalesce(a.ed,0),
  'duties', coalesce(a.duties,0),
  'card', case when cd.n > 0 then 'Yes' else 'No' end,
  'payroll_status', case when pr.payroll_status in ('processed','approved','ready') then initcap(pr.payroll_status) else coalesce(initcap(pr.status), 'Not started') end,
  'invoice_status', case when fi.nos is not null then 'Finalised' else coalesce(initcap(pr.invoice_status), 'Open') end,
  'invoice_no', coalesce(fi.nos, '')
 ) row
 from cov
 join units u on u.id = cov.unit_id
 left join customers cu on cu.id = u.customer_id
 left join lateral (select count(distinct e.candidate_id) filter (where e.code in ('P','HD') or e.ot_hours > 0)::int people,
        coalesce(sum(case when e.code='P' then 1 when e.code='HD' then 0.5 else 0 end),0)::float p,
        count(*) filter (where e.code='A')::int ab, coalesce(sum(e.ot_hours),0)::float ed,
        coalesce(sum(case when e.code='P' then 1 when e.code='HD' then 0.5 else 0 end + coalesce(e.ot_hours,0)),0)::float duties
      from attendance_entries e where e.unit_id = cov.unit_id and e.entry_date between cov.ps and cov.pe) a on true
 left join lateral (select count(*)::int n from attendance_card_copies c where c.unit_id = cov.unit_id and c.period_end >= cov.ps and c.period_start <= cov.pe) cd on true
 left join lateral (select r.status, r.payroll_status, r.invoice_status from payroll_runs r where r.unit_id = cov.unit_id and r.period_start = cov.ps and r.period_end = cov.pe order by r.created_at desc limit 1) pr on true
 left join lateral (select string_agg(f.invoice_no, ', ' order by f.invoice_no) nos from final_invoice_units fu join final_invoices f on f.id = fu.final_invoice_id
        where fu.unit_id = cov.unit_id and fu.period_start = cov.ps and fu.period_end = cov.pe) fi on true
 where u.status = 'active' or cov.sheet_status is not null
) t;
$$;
revoke all on function public.team_tracker_rows(date) from public, anon, authenticated;
grant execute on function public.team_tracker_rows(date) to service_role;
