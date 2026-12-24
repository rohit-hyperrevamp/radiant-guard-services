-- Dashboard "Birthdays / Work anniversaries": today = the India date, soonest first (was sorted as text: 10 before 2),
-- and anniversaries count from the joining date (was the day the record was typed in).
CREATE OR REPLACE FUNCTION public.people_insights(p_unit_ids uuid[] DEFAULT NULL::uuid[], p_days integer DEFAULT 45, p_sixty boolean DEFAULT false, p_limit integer DEFAULT 100, p_role_keys text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with base as (
  select c.id,
         c.full_name,
         c.photo_url,
         c.mobile,
         c.date_of_birth,
         c.preferred_joining_date as started_at,
         c.unit_id,
         c.designation_id,
         coalesce(nullif(u.name,''), u.code) as unit_name,
         d.name as designation_name
    from candidates c
    left join units u on u.id = c.unit_id
    left join designations d on d.id = c.designation_id
   where c.status in ('approved','active')
     and c.date_of_birth is not null
     and (p_unit_ids is null or c.unit_id = any(p_unit_ids))
    -- '__office' = office staff only (non-billable designation, not guards / field officers), owner 16-Dec.
    and (p_role_keys is null
         or c.role_key = any(p_role_keys)
         or ('__office' = any(p_role_keys) and d.billable is false and coalesce(c.role_key,'') not in ('guard','field_officer')))
), dated as (
  select b.*,
         (date_trunc('day', (now() at time zone 'Asia/Kolkata')::date))::date as today,
         make_date(
           extract(year from (now() at time zone 'Asia/Kolkata')::date)::int,
           extract(month from b.date_of_birth)::int,
           case when extract(month from b.date_of_birth)::int = 2
                 and extract(day from b.date_of_birth)::int = 29
                then 28 else extract(day from b.date_of_birth)::int end
         ) as bd_this_year,
         case when b.started_at is null then null else
           make_date(
             extract(year from (now() at time zone 'Asia/Kolkata')::date)::int,
             extract(month from b.started_at)::int,
             case when extract(month from b.started_at)::int = 2
                   and extract(day from b.started_at)::int = 29
                  then 28 else extract(day from b.started_at)::int end
           ) end as ann_this_year
    from base b
), calc as (
  select d.*,
         case when d.bd_this_year < (now() at time zone 'Asia/Kolkata')::date then d.bd_this_year + interval '1 year' else d.bd_this_year end::date as next_bd,
         case when d.ann_this_year is null then null
              when d.ann_this_year < (now() at time zone 'Asia/Kolkata')::date then (d.ann_this_year + interval '1 year')::date
              else d.ann_this_year end as next_ann
    from dated d
), final as (
  select c.*,
         (c.next_bd - (now() at time zone 'Asia/Kolkata')::date) as bd_days,
         case when c.next_ann is null then null else (c.next_ann - (now() at time zone 'Asia/Kolkata')::date) end as ann_days,
         extract(year from age((now() at time zone 'Asia/Kolkata')::date, c.date_of_birth))::int as age,
         extract(year from age(c.next_bd, c.date_of_birth))::int as turning_age,
         case when c.started_at is null then null else extract(year from age(c.next_ann, c.started_at))::int end as years
    from calc c
)
select jsonb_build_object(
  'birthdays', coalesce((
     select jsonb_agg(x order by (x->>'daysUntil')::int, x->>'full_name')
       from (
         select jsonb_build_object(
                  'id', id, 'full_name', full_name, 'photo_url', photo_url, 'mobile', mobile,
                  'date_of_birth', date_of_birth, 'unit_id', unit_id, 'designation_id', designation_id,
                  'unit_name', coalesce(unit_name,''), 'designation_name', coalesce(designation_name,''),
                  'daysUntil', bd_days, 'nextDate', next_bd, 'turningAge', turning_age) as x
           from final
          where bd_days <= p_days
          order by bd_days, full_name
          limit p_limit
       ) s), '[]'::jsonb),
  'anniversaries', coalesce((
     select jsonb_agg(x)
       from (
         select jsonb_build_object(
                  'id', id, 'full_name', full_name, 'photo_url', photo_url, 'mobile', mobile,
                  'date_of_birth', date_of_birth, 'unit_id', unit_id, 'designation_id', designation_id,
                  'unit_name', coalesce(unit_name,''), 'designation_name', coalesce(designation_name,''),
                  'daysUntil', ann_days, 'nextDate', next_ann, 'years', years) as x
           from final
          where ann_days is not null and ann_days <= p_days and years >= 1
          order by ann_days, years desc
          limit p_limit
       ) s), '[]'::jsonb),
  'sixtyPlus', case when not p_sixty then '[]'::jsonb else coalesce((
     select jsonb_agg(x)
       from (
         select jsonb_build_object(
                  'id', id, 'full_name', full_name, 'photo_url', photo_url, 'mobile', mobile,
                  'date_of_birth', date_of_birth, 'unit_id', unit_id, 'designation_id', designation_id,
                  'unit_name', coalesce(unit_name,''), 'designation_name', coalesce(designation_name,''),
                  'age', age) as x
           from final
          where age >= 60
          order by age desc, full_name
          limit p_limit
       ) s), '[]'::jsonb) end
);
$function$;

-- Client Contracts card: the same rule as the Clients & Contracts page (active client sites, not Radiant's own
-- offices, plus drafts waiting for approval), counted in the database under the caller's own row security.
create or replace function public.contract_portfolio_counts()
returns jsonb language sql stable security invoker set search_path = public as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date d),
  c as (
    select cc.unit_id, cc.record_type, cc.end_date,
      case when cc.prospect_stage = 'lost' then 'lost'
           when cc.record_type <> 'client' and coalesce(cc.approval_status, 'pending') = 'pending' then 'pending_approval'
           when cc.record_type <> 'client' and cc.approval_status = 'rejected' then 'inactive'
           when cc.status in ('expired', 'active') then cc.status else 'inactive' end st
      from client_contracts cc join units u on u.id = cc.unit_id left join customers o on o.id = u.customer_id
     where not coalesce(o.is_own_company, false)
       and (u.status = 'active' or (cc.record_type <> 'client' and coalesce(cc.approval_status, 'pending') = 'pending'))
  )
  select jsonb_build_object(
    'active', count(*) filter (where st = 'active'), 'inactive', count(*) filter (where st = 'inactive'),
    'expired', count(*) filter (where st = 'expired'), 'pending_approval', count(*) filter (where st = 'pending_approval'),
    'renewals', count(*) filter (where c.record_type = 'client' and st = 'active'
        and coalesce(d.due_date, case when d.no_expiry then null else c.end_date end) between t.d and (t.d + interval '6 months')::date))
  from c cross join today t left join public.contract_due_dates() d on d.unit_id = c.unit_id
$$;
revoke all on function public.contract_portfolio_counts() from public, anon;
grant execute on function public.contract_portfolio_counts() to authenticated;
