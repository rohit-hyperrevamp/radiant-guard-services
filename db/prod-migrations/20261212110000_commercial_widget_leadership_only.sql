-- Invoice money and profit on dashboards: Leadership only (owner decision, 11-Dec-2026).
-- One Access Control switch, dashboard::w_commercial; other roles get an explicit "off" row
-- (a missing widget row would mean visible). Super Admin keeps everything.
INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT r.key, 'dashboard', 'w_commercial', r.key IN ('leadership', 'super_admin'), false, false, false
FROM public.roles r
ON CONFLICT (role_key, module_key, sub_module_key)
DO UPDATE SET can_view = EXCLUDED.can_view;
