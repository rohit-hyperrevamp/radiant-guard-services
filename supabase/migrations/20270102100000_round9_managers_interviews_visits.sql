-- Round 9 review (2-Jan-2027): one-step reporting managers, interviews of paused or closed candidates,
-- old visits never checked out are not "in meeting", vendor access by Access Control, stock dates in India time.

-- Saves the whole list in one step and always leaves exactly one main manager. Runs with the caller's own rights.
create or replace function public.save_reporting_managers(_candidate uuid, _managers uuid[], _primary uuid default null)
returns void language plpgsql security invoker set search_path to 'public' as $f$
declare want uuid[] := array(select distinct m from unnest(coalesce(_managers, '{}')) m where m is not null); main uuid;
begin
  if _candidate is null then raise exception 'Choose the employee'; end if;
  if _candidate = any(want) then raise exception 'A person cannot report to themselves'; end if;
  delete from candidate_reporting_managers where candidate_id = _candidate and not (manager_id = any(want));
  if exists (select 1 from candidate_reporting_managers where candidate_id = _candidate and not (manager_id = any(want))) then
    raise exception 'You do not have permission to change the reporting managers' using errcode = '42501';
  end if;
  if cardinality(want) = 0 then return; end if;
  select manager_id into main from candidate_reporting_managers where candidate_id = _candidate
   order by (manager_id = _primary) desc nulls last, is_primary desc, created_at, id limit 1;
  if _primary = any(want) then main := _primary; end if;
  main := coalesce(main, (select m from unnest(_managers) with ordinality u(m, n) where m is not null order by n limit 1));
  insert into candidate_reporting_managers (candidate_id, manager_id, source, is_primary)
  select _candidate, m, 'manual', m = main from unnest(want) m
  where not exists (select 1 from candidate_reporting_managers r where r.candidate_id = _candidate and r.manager_id = m);
  update candidate_reporting_managers set is_primary = (manager_id = main)
   where candidate_id = _candidate and is_primary is distinct from (manager_id = main);
  if (select count(*) from candidate_reporting_managers where candidate_id = _candidate and is_primary) <> 1
     or not exists (select 1 from candidate_reporting_managers where candidate_id = _candidate and manager_id = main and is_primary) then
    raise exception 'You do not have permission to change the reporting managers' using errcode = '42501';
  end if;
end $f$;
revoke all on function public.save_reporting_managers(uuid, uuid[], uuid) from public, anon;
grant execute on function public.save_reporting_managers(uuid, uuid[], uuid) to authenticated, service_role;

-- One planned interview per round.
create unique index if not exists rec_interviews_one_planned_per_round on public.rec_interviews (candidate_id, round_no) where status = 'scheduled';


-- A result never reopens a candidate who is paused, closed or already past the interviews.
CREATE OR REPLACE FUNCTION public.rec_submit_interview_result(_interview_id uuid, _decision text, _feedback text, _rating integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; c record; _next text;
begin
  if _decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
  if coalesce(trim(_feedback), '') = '' then raise exception 'Feedback is required'; end if;
  select * into i from public.rec_interviews where id = _interview_id for update;
  if not found then raise exception 'Interview not found'; end if;
  if not (i.interviewer_id = public.current_user_candidate_id() or public.current_user_is_super_admin()) then raise exception 'Only the assigned interviewer can record this result — reassign the round instead';
  end if;
  if i.status <> 'scheduled' then raise exception 'This interview already has a result'; end if;
  select * into c from public.rec_candidates where id = i.candidate_id for update;
  if c.stage = 'on_hold' then raise exception 'Hiring of this candidate is paused. Ask the recruiter to resume it, then record the result'; end if;
  if c.stage in ('rejected','withdrawn','pending_onboarding','onboarded') then raise exception 'This candidate is already closed (%), so no result can be recorded', replace(c.stage, '_', ' '); end if;
  update public.rec_interviews set status = _decision, feedback = _feedback, rating = _rating, decided_at = now() where id = i.id;
  if _decision = 'rejected' then
    _next := 'rejected';
    update public.rec_candidates set stage = 'rejected', lost_reason = 'Rejected in round ' || i.round_no || ': ' || _feedback where id = c.id;
  else
    if i.round_no >= c.total_rounds then _next := 'hr_approved'; else _next := 'round_' || (i.round_no + 1); end if;
    update public.rec_candidates set stage = _next, rounds_cleared = greatest(rounds_cleared, i.round_no) where id = c.id;
  end if;
  insert into public.rec_events(candidate_id, event, details)
    values (c.id, 'interview_' || _decision, 'Round ' || i.round_no || ' (' || i.round_name || '): ' || _feedback);
  return _next;
end; $function$;

CREATE OR REPLACE FUNCTION public.radar_visit_summary(_start date, _end date, _search text DEFAULT ''::text, _page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT guard_absence_access_allowed() OR NOT (is_admin_user() OR current_user_module_access('field_sense','view')) THEN RAISE EXCEPTION 'Radar access required' USING ERRCODE='42501'; END IF;
 IF _start>_end OR _end>(now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Choose a valid historical date range'; END IF;
 RETURN (WITH officers AS MATERIALIZED (
 SELECT c.id,c.full_name,c.employee_code FROM candidates c WHERE (c.role_key='field_officer' AND c.is_enabled AND c.status IN ('active','approved')) OR EXISTS(SELECT 1 FROM field_visits v WHERE v.candidate_id=c.id AND v.visit_date BETWEEN _start AND _end)
 ), counts AS MATERIALIZED (
 SELECT o.*,(SELECT count(DISTINCT v.unit_id) FROM field_visits v WHERE v.candidate_id=o.id AND v.visit_date BETWEEN _start AND _end AND v.check_out_at IS NOT NULL) completed,
 (SELECT count(*) FROM field_visits v WHERE v.candidate_id=o.id AND v.visit_date BETWEEN _start AND _end AND v.check_out_at IS NOT NULL) completed_visits,
 (SELECT count(*) FROM field_visits v WHERE v.candidate_id=o.id AND v.visit_date BETWEEN _start AND _end AND v.check_out_at IS NULL AND v.visit_date=(now() AT TIME ZONE 'Asia/Kolkata')::date) in_meeting,
 (SELECT count(*) FROM field_visit_requests r WHERE r.candidate_id=o.id AND r.status='acknowledged' AND (r.acknowledged_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _start AND _end) travelling,
 coalesce((SELECT count(DISTINCT d.unit_id) FROM radar_day_assignments d WHERE d.candidate_id=o.id AND d.assignment_date BETWEEN _start AND _end HAVING count(*)>0),(SELECT count(DISTINCT f.unit_id) FROM field_officer_scope f JOIN units u ON u.id=f.unit_id AND u.status='active' WHERE f.candidate_id=o.id)) assigned
 FROM officers o
 ), filtered AS MATERIALIZED (
 SELECT * FROM counts WHERE NOT EXISTS(SELECT 1 FROM regexp_split_to_table(trim(_search),'\s+') w WHERE w<>'' AND concat_ws(' ',full_name,employee_code) NOT ILIKE '%'||w||'%')
 ), rows AS (SELECT * FROM filtered ORDER BY in_meeting DESC,completed DESC,full_name,id LIMIT 50 OFFSET greatest(_page,0)*50)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rows r),'[]'::jsonb)));
END $function$;

CREATE OR REPLACE FUNCTION public.inv_tracking(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  f timestamptz := coalesce(nullif(_p->>'from', '')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date - 30)::timestamp AT TIME ZONE 'Asia/Kolkata';
  t timestamptz := (coalesce(nullif(_p->>'to', '')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  ht text := nullif(_p->>'holder_type', ''); hid uuid := nullif(_p->>'holder_id', '')::uuid; item uuid := nullif(_p->>'item_id', '')::uuid;
  lim int := least(greatest(coalesce((_p->>'limit')::int, 100), 1), 500); off int := greatest(coalesce((_p->>'offset')::int, 0), 0);
  me uuid := public.current_user_candidate_id(); all_scope boolean := public.inv_can('stock_ledger', 'view');
  scoped boolean := public.current_user_has_branch_scope(); costs boolean := public.inv_can_view_costs(); out jsonb;
BEGIN
  WITH m AS (
    SELECT m.* FROM public.inv_stock_movements m
     WHERE m.movement_date >= f AND m.movement_date < t
       AND (ht IS NULL OR m.location_type = ht OR (ht <> 'defective' AND m.location_type = 'defective' AND m.location_id = hid))
       AND (hid IS NULL OR m.location_id = hid)
       AND (item IS NULL OR m.item_id = item)
       AND (
         (all_scope AND (NOT scoped OR public.is_inv_location_in_current_user_scope(m.location_type, m.location_id)
                         OR (m.location_type IN ('warehouse','defective','scrap') AND NOT scoped)))
         OR m.location_id = me
         OR (m.location_type = 'guard' AND m.location_id IN (SELECT public.current_user_assigned_guard_ids()))
         OR (m.location_type = 'branch' AND m.location_id IN (SELECT public.inv_my_branch_ids())))
  ), page AS (
    SELECT * FROM m ORDER BY m.movement_date DESC, m.id LIMIT lim OFFSET off
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM m), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'at', p.movement_date, 'type', p.movement_type, 'place_type', p.location_type, 'place_id', p.location_id,
      'place', public.inv_location_label(p.location_type, p.location_id), 'item_id', p.item_id, 'item_name', i.name, 'colour', i.colour,
      'size_value', p.size_value, 'qty', p.qty_change, 'notes', p.notes, 'reference_type', p.reference_type, 'reference_id', p.reference_id,
      'document', CASE p.reference_type
          WHEN 'transfer' THEN (SELECT x.transfer_number FROM public.inv_transfers x WHERE x.id = p.reference_id)
          WHEN 'issuance' THEN (SELECT x.issuance_number FROM public.inv_issuances x WHERE x.id = p.reference_id)
          WHEN 'grn' THEN (SELECT x.grn_number FROM public.inv_goods_receipts x WHERE x.id = p.reference_id)
          WHEN 'vendor_return' THEN (SELECT x.return_number FROM public.inv_vendor_returns x WHERE x.id = p.reference_id)
          ELSE '' END,
      'value', CASE WHEN costs THEN round(abs(p.qty_change) * coalesce(c.standard_cost, 0), 2) END
    ) ORDER BY p.movement_date DESC, p.id), '[]'::jsonb))
    INTO out
    FROM page p JOIN public.inv_items i ON i.id = p.item_id LEFT JOIN public.inv_item_costs c ON c.item_id = p.item_id;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.inv_holder_summary(_type text, _from date, _to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE costs boolean := public.inv_can_view_costs(); scoped boolean := public.current_user_has_branch_scope(); out jsonb;
BEGIN
  IF NOT public.inv_can('stock_ledger', 'view') THEN RAISE EXCEPTION 'You do not have permission to see stock tracking'; END IF;
  WITH mv AS (
    SELECT m.location_id, sum(greatest(m.qty_change, 0)) qin, sum(greatest(-m.qty_change, 0)) qout,
           sum(greatest(m.qty_change, 0) * coalesce(c.standard_cost, 0)) vin, max(m.movement_date) last_at
      FROM public.inv_stock_movements m LEFT JOIN public.inv_item_costs c ON c.item_id = m.item_id
     WHERE m.location_type = _type AND m.movement_date >= _from::timestamp AT TIME ZONE 'Asia/Kolkata' AND m.movement_date < (_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
     GROUP BY m.location_id
  ), held AS (
    SELECT b.location_id, sum(b.qty) qty, sum(b.qty * coalesce(c.standard_cost, 0)) val
      FROM public.inv_stock_balances b LEFT JOIN public.inv_item_costs c ON c.item_id = b.item_id
     WHERE b.location_type = _type AND b.qty <> 0 GROUP BY b.location_id
  ), ids AS (SELECT location_id FROM mv UNION SELECT location_id FROM held)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', ids.location_id, 'name', public.inv_location_label(_type, ids.location_id),
      'received', coalesce(mv.qin, 0), 'sent', coalesce(mv.qout, 0), 'on_hand', coalesce(held.qty, 0), 'last_at', mv.last_at,
      'value_received', CASE WHEN costs THEN round(coalesce(mv.vin, 0), 2) END,
      'value_on_hand', CASE WHEN costs THEN round(coalesce(held.val, 0), 2) END)
      ORDER BY mv.last_at DESC NULLS LAST), '[]'::jsonb)
    INTO out
    FROM ids LEFT JOIN mv ON mv.location_id = ids.location_id LEFT JOIN held ON held.location_id = ids.location_id
   WHERE NOT scoped OR public.is_inv_location_in_current_user_scope(_type, ids.location_id);
  RETURN out;
END $function$;

-- The Vendors page follows its own Access Control switch (inventory::vendors), like the page itself.
drop policy if exists inv_vendors_access_read on public.inv_vendors;
drop policy if exists inv_vendors_access_insert on public.inv_vendors;
drop policy if exists inv_vendors_access_update on public.inv_vendors;
drop policy if exists inv_vendors_access_delete on public.inv_vendors;
create policy inv_vendors_access_read on public.inv_vendors for select to authenticated using ((select public.inv_can('vendors','view')));
create policy inv_vendors_access_insert on public.inv_vendors for insert to authenticated with check ((select public.inv_can('vendors','edit')));
create policy inv_vendors_access_update on public.inv_vendors for update to authenticated using ((select public.inv_can('vendors','edit'))) with check ((select public.inv_can('vendors','edit')));
create policy inv_vendors_access_delete on public.inv_vendors for delete to authenticated using ((select public.inv_can('vendors','delete')));

