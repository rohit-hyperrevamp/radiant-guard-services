-- The control room head handles Radar (owner 31-Dec): Field Expenses and Reports show in the Radar menu too. View only.
BEGIN;
CREATE TABLE IF NOT EXISTS public._bak_control_room_radar_pages_20261231 AS
  SELECT * FROM public.role_permissions WHERE role_key = 'control_center_head' AND module_key = 'field_sense';
UPDATE public.role_permissions SET can_view = true, updated_at = now()
 WHERE role_key = 'control_center_head' AND module_key = 'field_sense' AND sub_module_key IN ('expense_manager', 'reports');
COMMIT;
