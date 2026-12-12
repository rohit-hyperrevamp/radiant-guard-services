-- Owner, 12-Dec: only field officers add employees (guards) directly; their joiners go Recruitment review → Leadership.
-- Department heads, transport managers and Leadership raise hiring requests instead. Admin / HR (Recruitment) keep onboarding.
create table if not exists public._bak_joiner_rights_20261212 as
  select 'role_permissions'::text src, to_jsonb(rp) row from role_permissions rp
   where module_key = 'employees' and sub_module_key in ('create','joiners')
     and role_key in ('branch_manager','control_center_head','operations_manager','vp_operations','legal','leadership')
  union all
  select 'access_overrides', to_jsonb(o) from access_overrides o
   where o.module_key = 'employees' and o.sub_module_key = 'create' and o.can_edit
  union all
  select 'workflow_steps', to_jsonb(ws) from workflow_steps ws join workflow_definitions d on d.id = ws.workflow_id
   where d.key = 'employee_onboarding';
alter table public._bak_joiner_rights_20261212 enable row level security;
revoke all on public._bak_joiner_rights_20261212 from anon, authenticated;

update role_permissions set can_edit = false, can_delete = false, can_approve = false,
       can_view = case when sub_module_key = 'joiners' then false else can_view end
 where module_key = 'employees' and sub_module_key in ('create','joiners')
   and role_key in ('branch_manager','control_center_head','operations_manager','vp_operations','legal','leadership');

update access_overrides set can_edit = false
 where module_key = 'employees' and sub_module_key = 'create' and can_edit;

-- Leadership may raise hiring requests for any department (configurable in Access Control).
insert into role_permissions (role_key, module_key, sub_module_key, can_view)
values ('leadership', 'dashboard', 'w_hire_requests', true)
on conflict (role_key, module_key, sub_module_key) do update set can_view = true;

-- New joiner approval: Recruitment review, then Leadership final approval.
update workflow_steps ws set name = 'Recruitment review', action_label = 'Approve',
       description = 'Recruitment checks the joiner''s details and documents',
       approver_role_keys = '{hr}', approver_role_key = 'hr'
  from workflow_definitions d where d.id = ws.workflow_id and d.key = 'employee_onboarding' and ws.step_order = 1;
insert into workflow_steps (workflow_id, step_order, key, name, description, approver_role_key, approver_role_keys, action_label)
select d.id, 2, 'leadership_final', 'Leadership final approval', 'Leadership approves the new employee', 'leadership', '{leadership}', 'Approve & onboard'
  from workflow_definitions d where d.key = 'employee_onboarding'
on conflict (workflow_id, key) do nothing;
