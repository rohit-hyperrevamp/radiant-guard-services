-- Invoice "Processed" means the site's main invoice is generated. A split
-- invoice with only a secondary part generated is not complete, so the RPC now
-- returns one row per site: finalised = main part generated,
-- part_finalised = any part generated.
drop function if exists public.batch_period_statuses(jsonb);

create function public.batch_period_statuses(p_periods jsonb)
returns table(unit_id uuid, attendance_status text, tally_invoice_path text, run_id uuid, run_status text,
              payroll_status text, invoice_status text, finalised boolean, part_finalised boolean)
language sql
stable
set search_path to 'public'
as $$
  with requested as (
    select distinct p.unit_id, p.period_start, p.period_end
    from jsonb_to_recordset(coalesce(p_periods, '[]'::jsonb))
      as p(unit_id uuid, period_start date, period_end date)
    where p.unit_id is not null
      and p.period_start is not null
      and p.period_end is not null
  )
  select
    r.unit_id,
    s.status as attendance_status,
    s.tally_invoice_path,
    pr.id as run_id,
    pr.status as run_status,
    pr.payroll_status,
    pr.invoice_status,
    exists (select 1 from public.final_invoice_units fi
             where fi.unit_id = r.unit_id and fi.period_start = r.period_start and fi.period_end = r.period_end
               and coalesce(fi.part_key, 'main') = 'main') as finalised,
    exists (select 1 from public.final_invoice_units fi
             where fi.unit_id = r.unit_id and fi.period_start = r.period_start and fi.period_end = r.period_end) as part_finalised
  from requested r
  left join public.attendance_sheets s
    on s.unit_id = r.unit_id
   and s.period_start = r.period_start
   and s.period_end = r.period_end
  left join public.payroll_runs pr
    on pr.unit_id = r.unit_id
   and pr.period_start = r.period_start
   and pr.period_end = r.period_end;
$$;

revoke all on function public.batch_period_statuses(jsonb) from public, anon;
grant execute on function public.batch_period_statuses(jsonb) to authenticated, service_role;
