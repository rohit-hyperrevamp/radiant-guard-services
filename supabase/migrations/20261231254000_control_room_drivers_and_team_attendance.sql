-- Owner 31-Dec: the control room team also sees drivers on its map; Staff Attendance is only for its manager
-- (post "Manager" in the Control Center department), who sees the people reporting to them.
UPDATE public.role_permissions SET can_view = true
 WHERE role_key = 'control_center_head' AND module_key = 'field_sense' AND sub_module_key = 'show_drivers';
UPDATE public.roles SET name = 'Control Room Team' WHERE key = 'control_center_head';
INSERT INTO public.role_permissions(role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'control_center_head', 'dashboard', 'w_attendance_today', false, false, false, false
 WHERE NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE role_key = 'control_center_head' AND module_key = 'dashboard' AND sub_module_key = 'w_attendance_today');
INSERT INTO public.access_overrides(scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'designation', g.id, d.id, p.module_key, p.sub_module_key, p.can_view OR p.sub_module_key IS NOT DISTINCT FROM 'w_attendance_today', p.can_edit, p.can_delete, p.can_approve
  FROM public.role_permissions p, public.designations g, public.departments d
 WHERE p.role_key = 'control_center_head' AND p.module_key = 'dashboard' AND g.name = 'Manager' AND d.name = 'Control Center'
   AND NOT EXISTS (SELECT 1 FROM public.access_overrides o WHERE o.scope_type = 'designation' AND o.scope_id = g.id AND o.department_id = d.id AND o.module_key = 'dashboard');
