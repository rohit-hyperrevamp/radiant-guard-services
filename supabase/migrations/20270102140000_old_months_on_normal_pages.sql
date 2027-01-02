-- Old months (Pages Payroll) on the normal Attendance, Payroll and Invoice pages (owner 2-Jan-2027: no separate tab).
-- Everything is read only; who sees what follows Access Control and the person's own sites.
create index if not exists pages_attendance_archive_client on public.pages_attendance_archive (client_code, period_year, period_month);
create index if not exists pages_payslip_archive_client on public.pages_payslip_archive (client_code, period_year, period_month);

create or replace function public._old_month_access(_what text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and coalesce(public.current_user_is_backoffice(), false)
     and _what in ('attendance', 'payroll', 'invoice') and coalesce(public.current_user_module_access(_what, 'view'), false);
$$;

-- NULL = every site, else only these sites.
create or replace function public._old_month_reach() returns uuid[]
language sql stable security definer set search_path to 'public' as $$
  select case
    when public.is_admin_user() or public.current_user_office_all_sites() then null
    when coalesce(public.current_user_role_key(), '') = 'field_officer' then coalesce(public.current_user_officer_unit_ids(), '{}'::uuid[])
    when coalesce(public.current_user_role_key(), '') in ('', 'hr_executive', 'accounts') or public.current_user_has_branch_scope()
      then coalesce(public.current_user_unit_ids(), '{}'::uuid[]) || coalesce(public.current_user_branch_unit_ids(), '{}'::uuid[])
    else null end;
$$;

-- The client's code for a site id (or for a code), only when the caller may see it.
create or replace function public._old_month_client(_client text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare _reach uuid[] := public._old_month_reach(); _u record;
begin
  select u.id, u.code into _u from public.units u where u.id::text = _client or u.code = _client limit 1;
  if _u.id is null then return case when _reach is null then _client end; end if;
  return case when _reach is null or _u.id = any(_reach) then _u.code end;
end $$;

-- Months this client has in the old records. own = Radiant has its own filled sheet for that month, which is shown instead.
create or replace function public.old_client_months(_client text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _code text; _unit uuid;
begin
  if not (public._old_month_access('attendance') or public._old_month_access('payroll') or public._old_month_access('invoice')) then return '[]'::jsonb; end if;
  _code := public._old_month_client(_client);
  if _code is null then return '[]'::jsonb; end if;
  select id into _unit from public.units where code = _code;
  return coalesce((
    with p as (select period_year y, period_month m, min(period_start) s, max(period_end) e from public.pages_payslip_archive where client_code = _code group by 1, 2),
    a as (select distinct period_year::int y, period_month::int m from public.pages_attendance_archive where client_code = _code and total > 0),
    k as (
      select y, m, s, e from p
      -- attendance without a payslip: its days sit in no other period of this client
      union all select a.y, a.m, make_date(a.y, a.m, 1), (make_date(a.y, a.m, 1) + interval '1 month - 1 day')::date from a
        where not exists (select 1 from p where p.y = a.y and p.m = a.m)
          and not exists (select 1 from p where p.s <= (make_date(a.y, a.m, 1) + interval '1 month - 1 day')::date and p.e >= make_date(a.y, a.m, 1))
    )
    select jsonb_agg(jsonb_build_object('y', y, 'm', m, 'start', s, 'end', e, 'own', exists (
      select 1 from public.attendance_sheets sh where sh.unit_id = _unit and sh.period_end between make_date(y, m, 1) and (make_date(y, m, 1) + interval '1 month - 1 day')::date
        and exists (select 1 from public.attendance_entries t where t.unit_id = _unit and t.entry_date between sh.period_start and sh.period_end))) order by y, m) from k), '[]'::jsonb);
end $$;

-- The clients of one old month for the lists, with people, duties and (by access) money.
create or replace function public.old_month_sites(_year int, _month int, _what text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _reach uuid[]; _from date := make_date(_year, _month, 1); _to date := (make_date(_year, _month, 1) + interval '1 month - 1 day')::date;
begin
  if not public._old_month_access(_what) then raise exception 'Not allowed' using errcode = '42501'; end if;
  _reach := public._old_month_reach();
  return coalesce((
    with p as (
      select p.client_code c, max(p.client_name) n, min(p.period_start) s, max(p.period_end) e, count(distinct p.employee_code) people, sum(p.duty + p.ot) duties,
        case when _what = 'payroll' then sum(p.gross) end gross, case when _what = 'payroll' then sum(p.net_pay) end net,
        case when _what = 'invoice' then sum(b.grand_total) end bill
      from public.pages_payslip_archive p left join public.pages_payslip_bills b on _what = 'invoice' and b.payslip_id = p.id
      where p.period_year = _year and p.period_month = _month group by 1
    ), own as (
      select distinct on (sh.unit_id) sh.unit_id, sh.period_start s, sh.period_end e from public.attendance_sheets sh
      where sh.period_end between _from and _to and exists (select 1 from public.attendance_entries t where t.unit_id = sh.unit_id and t.entry_date between sh.period_start and sh.period_end)
      order by sh.unit_id, sh.period_end desc
    ), r as (
      select u.id, p.c code, coalesce(u.name, p.n) name, u.alias_name, p.s, p.e, p.people, p.duties, p.gross, p.net, p.bill, (o.unit_id is not null) own from p
        left join public.units u on u.code = p.c left join own o on o.unit_id = u.id
      union all
      select u.id, u.code, u.name, u.alias_name, o.s, o.e, null, null, null, null, null, true from own o join public.units u on u.id = o.unit_id
        where not exists (select 1 from p where p.c = u.code)
    )
    select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'alias', r.alias_name, 'org', cu.name, 'state', coalesce(nullif(u.client_state, ''), u.billing_state),
      'start', r.s, 'end', r.e, 'people', r.people, 'duties', r.duties, 'gross', r.gross, 'net', r.net, 'bill', r.bill, 'own', r.own) order by r.name)
    from r left join public.units u on u.id = r.id left join public.customers cu on cu.id = u.customer_id
    where _reach is null or r.id = any(_reach)), '[]'::jsonb);
end $$;

-- One client's attendance lines that touch the dates, as they are in Pages (the page lays the days on the muster).
create or replace function public.old_month_lines(_client text, _start date, _end date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _code text;
begin
  if not public._old_month_access('attendance') then raise exception 'Not allowed' using errcode = '42501'; end if;
  _code := public._old_month_client(_client);
  if _code is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if _end - _start > 62 then raise exception 'Choose one month'; end if;
  return jsonb_build_object(
    'client', (select jsonb_build_object('code', _code, 'name', coalesce(u.name, (select max(client_name) from public.pages_payslip_archive where client_code = _code)), 'org', c.name,
        'address', concat_ws(', ', nullif(coalesce(u.shipping_address1, u.billing_address1, u.location), ''), nullif(coalesce(u.shipping_address2, u.billing_address2), ''), nullif(coalesce(u.shipping_city, u.billing_city), ''), nullif(coalesce(u.shipping_state, u.billing_state), ''), nullif(coalesce(u.shipping_pincode, u.billing_pincode), '')))
      from (select 1) x left join public.units u on u.code = _code left join public.customers c on c.id = u.customer_id),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'y', a.period_year, 'm', a.period_month, 'code', a.employee_code, 'name', a.employee_name, 'post', a.designation_name,
        'shift', a.shift_name, 'days', a.days, 'duty', a.duty, 'ot', a.ot, 'doj', (select min(k.preferred_joining_date) from public.candidates k where k.employee_code = a.employee_code)) order by a.id)
      from public.pages_attendance_archive a
      where a.client_code = _code and make_date(a.period_year, a.period_month, 1) between date_trunc('month', _start)::date and date_trunc('month', _end)::date), '[]'::jsonb));
end $$;

-- One client's payslips of one old month; the bill amounts only for people who may open Invoice.
create or replace function public.old_month_payslips(_client text, _year int, _month int, _what text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare _code text; _bill boolean := public._old_month_access('invoice'); _pay boolean := public._old_month_access('payroll');
begin
  if _what not in ('payroll', 'invoice') or not public._old_month_access(_what) then raise exception 'Not allowed' using errcode = '42501'; end if;
  _code := public._old_month_client(_client);
  if _code is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'client', (select jsonb_build_object('code', _code, 'name', coalesce(u.name, (select max(client_name) from public.pages_payslip_archive where client_code = _code)), 'org', c.name)
      from (select 1) x left join public.units u on u.code = _code left join public.customers c on c.id = u.customer_id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.employee_code, 'name', p.employee_name, 'post', p.designation_name, 'start', p.period_start, 'end', p.period_end, 'duty', p.duty, 'ot', p.ot)
        || case when _pay then jsonb_build_object('gross', p.gross, 'ded', p.total_deductions, 'net', p.net_pay, 'earnings', p.earnings, 'deductions', p.deductions, 'rates', p.rates) else '{}'::jsonb end
        || case when _bill then jsonb_build_object('ctc', b.ctc, 'fee', b.service_charge, 'gst', b.gst, 'bill', b.grand_total) else '{}'::jsonb end order by p.employee_name, p.source_paysheet_id)
      from public.pages_payslip_archive p left join public.pages_payslip_bills b on b.payslip_id = p.id
      where p.client_code = _code and p.period_year = _year and p.period_month = _month), '[]'::jsonb));
end $$;

revoke all on function public._old_month_access(text), public._old_month_reach(), public._old_month_client(text), public.old_client_months(text), public.old_month_sites(int, int, text), public.old_month_lines(text, date, date), public.old_month_payslips(text, int, int, text) from public, anon, authenticated;
grant execute on function public.old_client_months(text), public.old_month_sites(int, int, text), public.old_month_lines(text, date, date), public.old_month_payslips(text, int, int, text) to authenticated;
notify pgrst, 'reload schema';
