-- Attendance Compliance tile: just the two figures it shows (everyone with a duty in the
-- month / people above the duty limit) in one pass. The tile previously downloaded every
-- employee of the month (~4,700 rows) through attendance_compliance_people in 1,000-row
-- pages, re-running the whole month's aggregation once per page; the full list is now read
-- only when the Compliance dialog opens. Invoker rights, so scoped users count only the
-- sites RLS lets them see — same numbers as the list.
create or replace function public.attendance_compliance_counts(
  _month date,
  _window text default 'all',
  _limit numeric default 31
)
returns table (total integer, non_compliant integer)
language sql
stable
set search_path = public
as $$
  select count(*)::int,
         count(*) filter (where p.duties > coalesce(_limit, 31))::int
  from public.attendance_compliance_people(_month, coalesce(_window, 'all'), 0) p;
$$;

revoke all on function public.attendance_compliance_counts(date, text, numeric) from public, anon;
grant execute on function public.attendance_compliance_counts(date, text, numeric) to authenticated;
