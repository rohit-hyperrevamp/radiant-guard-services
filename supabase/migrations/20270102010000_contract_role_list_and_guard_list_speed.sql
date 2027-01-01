-- 1. A live contract past its end date stays active until it is renewed or closed (owner, 21-Dec-2026).
--    "Contract role missing" dropped those contracts, so on 1-Jan-2027 it listed about 1,900 people
--    whose role is on the contract.
-- 2. The guard photo and guard talk lists asked the same access questions again for every guard;
--    they now ask once.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.get_missing_contract_designations()'::regprocedure);
  n := regexp_replace(d, '\s+AND COALESCE\(cc\.expiry_date, cc\.end_date, ''infinity''::date\) >= CURRENT_DATE', '');
  if n = d then
    if d ~* 'expiry_date' then raise exception 'get_missing_contract_designations has changed: check it first'; end if;
  else execute n; end if;
end $$;
select nextval('public.rpc_cache_gen_missing_designation');

create or replace function public._guard_check_viewer()
returns table(cid uuid, ids uuid[], units uuid[], writes boolean, sees_all boolean, sees_own boolean)
language sql stable security definer set search_path to 'public' as $f$
  with a as materialized (
    select coalesce(public.is_admin_user(), false) as adm, public.current_user_candidate_id() as cid,
           array(select public.current_user_candidate_ids()) as ids, public.current_user_unit_ids() as units),
  w as materialized (select a.*, (public.current_user_writes_attendance() or public.current_user_can_edit_presence_checks()) as writes from a),
  v as materialized (select w.*, w.adm or (w.writes and (coalesce(public.current_user_module_access('attendance', 'view'), false)
      or coalesce(public.current_user_has_permission('field_sense', 'day_patrol', 'view'), false))) as views from w)
  select v.cid, v.ids, v.units, coalesce(v.writes, false),
         v.adm or (v.views and coalesce(public.current_user_explicit_permission('attendance', 'all_units', 'view'), false)),
         coalesce(v.views, false)
    from v where auth.uid() is not null;
$f$;
revoke all on function public._guard_check_viewer() from public, anon, authenticated;

-- Same answer as guard_check_can_act, for a viewer already worked out.
create or replace function public._guard_check_can_act(_v public.candidates, _unit uuid, _cid uuid, _ids uuid[], _units uuid[], _writes boolean, _all boolean, _own boolean)
returns boolean language sql stable security definer set search_path to 'public' as $f$
  select not (_v.id = any (coalesce(_ids, '{}')))
     and ((_writes and (_all or (_own and (coalesce(_unit = any (_units), false) or coalesce(_v.reports_to::uuid = _cid, false)
            or exists (select 1 from public.candidate_reporting_managers m where m.candidate_id = _v.id and m.manager_id = _cid)))))
       or coalesce(_cid in (select a.candidate_id from public._absence_officers(_v.id, _unit) a), false));
$f$;
revoke all on function public._guard_check_can_act(public.candidates, uuid, uuid, uuid[], uuid[], boolean, boolean, boolean) from public, anon, authenticated;

create or replace function public.guard_photos_to_check()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with me as materialized (select * from public._guard_check_viewer()),
  mine as materialized (
    select pc.id, pc.candidate_id, pc.unit_id, pc.selfie_path, pc.responded_at, pc.status, pc.distance_from_site
      from public.presence_checks pc join public.candidates c on c.id = pc.candidate_id cross join me
     where pc.check_date >= (now() at time zone 'Asia/Kolkata')::date - 3
       and pc.status in ('passed', 'outside') and pc.selfie_path is not null and pc.reviewed_at is null
       and (pc.unit_id = any (me.units) or c.reports_to = me.cid)),
  allowed as materialized (
    select p.candidate_id, p.unit_id from (select distinct m.candidate_id, m.unit_id from mine m) p
      join public.candidates c on c.id = p.candidate_id cross join me
     where public._guard_check_can_act(c, p.unit_id, me.cid, me.ids, me.units, me.writes, me.sees_all, me.sees_own)),
  rows as (
    select m.id, m.candidate_id, c.full_name, c.employee_code, m.unit_id, u.name as unit_name, u.code as unit_code, m.selfie_path, m.responded_at, m.status, m.distance_from_site
      from mine m join allowed a on a.candidate_id = m.candidate_id and a.unit_id is not distinct from m.unit_id
      join public.candidates c on c.id = m.candidate_id left join public.units u on u.id = m.unit_id
     order by m.responded_at desc limit 60)
  select coalesce(jsonb_agg(to_jsonb(rows) order by rows.responded_at desc), '[]'::jsonb) from rows;
$function$;

create or replace function public.guard_talks_for_me()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with me as materialized (select * from public._guard_check_viewer()),
  rows as (
    select t.id, t.kind, t.happened_at, t.detail, t.distance_m, t.status, t.nudged_at, t.done_at, t.check_id, t.candidate_id,
           c.full_name, c.employee_code, c.mobile, t.unit_id, u.name as unit_name, u.code as unit_code, pc.selfie_path
      from public.guard_talks t join public.candidates c on c.id = t.candidate_id left join public.units u on u.id = t.unit_id
      left join public.presence_checks pc on pc.id = t.check_id cross join me
     where t.happened_at > now() - interval '7 days' and t.status = 'open'
       and (t.unit_id = any (me.units) or c.reports_to = me.cid or me.cid in (select a.candidate_id from public._absence_officers(t.candidate_id, t.unit_id) a))
       and public._guard_check_can_act(c, t.unit_id, me.cid, me.ids, me.units, me.writes, me.sees_all, me.sees_own)
     order by t.happened_at desc limit 100)
  select coalesce(jsonb_agg(to_jsonb(rows) order by rows.happened_at desc), '[]'::jsonb) from rows;
$function$;
revoke all on function public.guard_photos_to_check(), public.guard_talks_for_me() from public, anon;
grant execute on function public.guard_photos_to_check(), public.guard_talks_for_me() to authenticated;
notify pgrst, 'reload schema';
