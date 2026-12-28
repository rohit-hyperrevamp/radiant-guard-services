-- Owner 28-Dec (answers 11 and 12).
-- 11: the HR and Recruitment team can cancel a started exit, and can close it before the uniform is back.
-- 12: only the system and office staff can send notices; nobody can send one without their name on it.

-- One Access Control switch "Cancel or close a started exit", copied from "Offboard" for exactly the HR and Recruitment teams.
insert into access_overrides(scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select o.scope_type, o.scope_id, o.department_id, 'employees', 'cancel_exit', true, true, false, false
  from access_overrides o join departments d on d.id = o.scope_id
 where o.scope_type = 'department' and o.module_key = 'employees' and o.sub_module_key = 'offboard' and o.can_edit
   and d.name in ('HR', 'HR Operations', 'Recruitment')
   and not exists (select 1 from access_overrides x where x.scope_type = o.scope_type and x.scope_id = o.scope_id
                    and x.department_id is not distinct from o.department_id and x.module_key = 'employees' and x.sub_module_key = 'cancel_exit');
insert into role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
select r, 'employees', 'cancel_exit', true, true, false, false from unnest(array['hr', 'super_admin']) r
 where not exists (select 1 from role_permissions x where x.role_key = r and x.module_key = 'employees' and x.sub_module_key = 'cancel_exit');

create or replace function public.can_cancel_exit() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select current_user_is_super_admin() or coalesce(current_user_action_allowed('employees', 'cancel_exit', 'edit'), false)
$$;

create or replace function public._exit_tell_officer(_c candidates, _title text, _message text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare u uuid;
begin
  u := get_user_id_by_candidate_id((_c.offboarding_details->>'pending_collection_fo_id')::uuid);
  if u is null or u = auth.uid() then return; end if;
  insert into notifications(user_id, actor_id, type, title, message, link, entity_type, entity_id)
  values (u, auth.uid(), 'own_exit_update', _title, _message, '/admin/inventory/collections', 'candidate', _c.id::text);
end $$;

create or replace function public.exit_cancel(_candidate uuid, _note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c candidates;
begin
  if not can_cancel_exit() then raise exception 'Only the HR and Recruitment team can cancel an exit' using errcode = '42501'; end if;
  select * into c from candidates where id = _candidate for update;
  if c.id is null or c.offboarding_details->>'collection_status' is distinct from 'pending' then
    raise exception 'This person has no exit in progress'; end if;
  update candidates set offboarding_reason_id = null, offboarded_at = null, no_hire = false,
         offboarding_details = jsonb_build_object('last_cancelled_exit', jsonb_build_object('at', now(), 'by', auth.uid(), 'note', nullif(trim(_note), ''),
           'reason_id', c.offboarding_reason_id, 'date_of_offboarding', c.offboarding_details->>'date_of_offboarding'))
   where id = c.id;
  perform _exit_tell_officer(c, 'Exit cancelled · ' || coalesce(c.full_name, c.employee_code, ''),
    coalesce(c.full_name, c.employee_code, 'The employee') || ' is staying. Do not collect the uniform.');
end $$;

create or replace function public.exit_close_now(_candidate uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare c candidates;
begin
  if not can_cancel_exit() then raise exception 'Only the HR and Recruitment team can close an exit before the uniform is back' using errcode = '42501'; end if;
  select * into c from candidates where id = _candidate for update;
  if c.id is null or c.offboarding_details->>'collection_status' is distinct from 'pending' then
    raise exception 'This person has no exit in progress'; end if;
  -- The uniform stays against the leaver's name (nothing is written off); the officer can still collect it later.
  update candidates set is_enabled = false, status = 'inactive', offboarded_at = now(),
         offboarding_details = c.offboarding_details || jsonb_build_object('collection_status', 'after_exit', 'closed_without_uniform_by', auth.uid(), 'closed_without_uniform_at', now())
   where id = c.id;
  perform _exit_tell_officer(c, 'Exit closed · ' || coalesce(c.full_name, c.employee_code, ''),
    'The exit is closed. Please still collect the uniform when you can.');
end $$;
revoke all on function public.can_cancel_exit(), public._exit_tell_officer(candidates, text, text), public.exit_cancel(uuid, text), public.exit_close_now(uuid) from public, anon, authenticated;
grant execute on function public.can_cancel_exit(), public.exit_cancel(uuid, text), public.exit_close_now(uuid) to authenticated;

-- 12. Notices from the app: office staff (and field officers with sites) only, always under their own name.
drop policy if exists "Authenticated insert notifications" on public.notifications;
create policy "Office staff send notices" on public.notifications for insert to authenticated
  with check (actor_id = (select auth.uid()) and (select public.current_user_is_backoffice()));
