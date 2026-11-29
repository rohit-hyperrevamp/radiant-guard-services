-- Rate-card review tracker: every contract that governs a payroll period is
-- checked against its signed rate card (contract view, edit and payroll) and
-- marked reviewed only once confirmed. Seeded with the September 2026 payroll
-- contracts, all unreviewed.
begin;

create table if not exists public.contract_reviews (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.client_contracts(id) on delete cascade,
  review_period text not null check (review_period ~ '^\d{4}-\d{2}$'),
  status text not null default 'unreviewed' check (status in ('unreviewed', 'reviewed')),
  sites text[] not null default '{}',
  reviewed_at timestamptz,
  reviewed_by text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (contract_id, review_period),
  check (status = 'unreviewed' or reviewed_at is not null)
);

alter table public.contract_reviews enable row level security;
drop policy if exists contract_reviews_admin on public.contract_reviews;
create policy contract_reviews_admin on public.contract_reviews
  for all to authenticated
  using (public.is_admin_user() or coalesce(public.current_user_role_key(), '') in ('super_admin', 'admin'))
  with check (public.is_admin_user() or coalesce(public.current_user_role_key(), '') in ('super_admin', 'admin'));

drop trigger if exists contract_reviews_updated_at on public.contract_reviews;
create trigger contract_reviews_updated_at before update on public.contract_reviews
  for each row execute function public.set_updated_at();
drop trigger if exists zz_audit on public.contract_reviews;
create trigger zz_audit after insert or update or delete on public.contract_reviews
  for each row execute function public.audit_row_change('contracts');

-- September 2026: the contract governing each site's saved September window
-- (same rule as fetchPeriodContract: overlapping active/expired, latest start,
-- active first, newest created).
with sep as (
  select unit_id, period_start, period_end from public.payroll_runs
  where period_end between '2026-09-01' and '2026-09-30'
  union
  select unit_id, period_start, period_end from public.attendance_sheets
  where period_end between '2026-09-01' and '2026-09-30'
), pc as (
  select distinct on (s.unit_id, s.period_start, s.period_end) cc.id contract_id, u.code site
  from sep s
  join public.client_contracts cc on cc.unit_id = s.unit_id and cc.record_type = 'client'
   and cc.status in ('active', 'expired')
   and cc.start_date <= s.period_end and coalesce(cc.end_date, '9999-12-31') >= s.period_start
  join public.units u on u.id = s.unit_id
  order by s.unit_id, s.period_start, s.period_end, cc.start_date desc, cc.status asc, cc.created_at desc
)
insert into public.contract_reviews (contract_id, review_period, sites)
select contract_id, '2026-09', array_agg(distinct site order by site) from pc group by contract_id
on conflict (contract_id, review_period) do nothing;

commit;
