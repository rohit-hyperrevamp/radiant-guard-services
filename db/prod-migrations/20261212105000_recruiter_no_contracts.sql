-- Recruiter (Sanskruti) works on hiring only: no client contracts.
INSERT INTO public.access_overrides (scope_type, scope_id, department_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
VALUES ('employee', '8e173d6d-7a2d-4961-b924-84e836f8b7e4', NULL, 'contracts', '', false, false, false, false)
ON CONFLICT (scope_type, scope_id, COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid), module_key, sub_module_key)
DO UPDATE SET can_view = false, can_edit = false, can_delete = false, can_approve = false;
