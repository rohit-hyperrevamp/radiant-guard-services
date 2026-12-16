-- "View as user" (owner 16-Dec: slow to open): the filter counts come from one grouped query
-- instead of the server paging all candidates 1,000 rows at a time. Server key only.
create or replace function public.impersonation_filter_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'roles', coalesce((select jsonb_agg(jsonb_build_object('k', role_key, 'c', n)) from (
      select role_key, count(*) n from candidates where mobile is not null and nullif(trim(role_key),'') is not null group by 1) x), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('k', department_id, 'c', n)) from (
      select department_id, count(*) n from candidates where mobile is not null and department_id is not null group by 1) x), '[]'::jsonb),
    'designations', coalesce((select jsonb_agg(jsonb_build_object('k', designation_id, 'c', n)) from (
      select designation_id, count(*) n from candidates where mobile is not null and designation_id is not null group by 1) x), '[]'::jsonb)
  )
$$;
revoke all on function public.impersonation_filter_counts() from public, anon, authenticated;
grant execute on function public.impersonation_filter_counts() to service_role;

-- The picker lists people by name page by page.
create index if not exists candidates_view_as_name_idx on public.candidates (full_name, id) where mobile is not null;
