-- Control Room team (owner 31-Dec): they only watch people on duty. Their menu is Radar (opens after login) and
-- Employees; everything else is switched off. Only the role rows of control_center_head change;
-- no other role (control_center included), department, designation or person row is touched. Everything stays switchable in Access Control.
-- Runs once: the backup table marks it done, so a second run never undoes a later change made in Access Control.
DO $$
BEGIN
  IF to_regclass('public._bak_control_room_access_20261231') IS NOT NULL THEN RETURN; END IF;
  CREATE TABLE public._bak_control_room_access_20261231 AS
    SELECT * FROM public.role_permissions WHERE role_key = 'control_center_head';
  ALTER TABLE public._bak_control_room_access_20261231 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public._bak_control_room_access_20261231 FROM anon, authenticated;

  -- What is switched off, for the release notes (seen in the migration output).
  RAISE NOTICE 'Switched off for control_center_head: %', (SELECT string_agg(module_key || CASE WHEN sub_module_key <> '' THEN '::' || sub_module_key ELSE '' END, ', ' ORDER BY module_key, sub_module_key)
    FROM public.role_permissions WHERE role_key = 'control_center_head' AND (can_view OR can_edit OR can_delete OR can_approve)
     AND module_key NOT IN ('field_sense', 'employees', 'dashboard', 'my_attendance', 'notification_center', 'profile'));

  -- 1. Off: every module except the ones below (own dashboard, attendance, notifications and profile stay as they are).
  UPDATE public.role_permissions SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now()
   WHERE role_key = 'control_center_head'
     AND module_key NOT IN ('field_sense', 'employees', 'dashboard', 'my_attendance', 'notification_center', 'profile')
     AND (can_view OR can_edit OR can_delete OR can_approve);

  -- 2. Radar and Employees: look, never change. Hidden details stay hidden (employees::view_sensitive off).
  INSERT INTO public.role_permissions (role_key, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
  SELECT r.key, x.m, x.s, x.v, false, false, false
    FROM public.roles r CROSS JOIN (VALUES
      ('field_sense', '', true), ('field_sense', 'dashboard', true), ('field_sense', 'day_patrol', true),
      ('field_sense', 'control_room', true), ('field_sense', 'show_drivers', false),
      ('field_sense', 'expense_manager', false), ('field_sense', 'reports', false), ('field_sense', 'export', false),
      ('employees', '', true), ('employees', 'approvals', false), ('employees', 'create', false), ('employees', 'edit', false),
      ('employees', 'offboard', false), ('employees', 'wages', false), ('employees', 'joiners', false), ('employees', 'mapping', false),
      ('employees', 'non_billable', false), ('employees', 'document_review', false), ('employees', 'view_sensitive', false),
      ('employees', 'employee_id', false), ('employees', 'create_from_attendance', false), ('employees', 'export', false)
    ) AS x(m, s, v)
   WHERE r.key = 'control_center_head'
  ON CONFLICT (role_key, module_key, sub_module_key) DO UPDATE
    SET can_view = excluded.can_view, can_edit = false, can_delete = false, can_approve = false, updated_at = now();

  -- 3. Operations managers are shown on the map (Attendance Location Rules, "Show on Radar"; per person switch still wins).
  CREATE TABLE IF NOT EXISTS public._bak_control_room_radar_track_20261231 AS
    SELECT role_key, radar_track FROM public.attendance_location_policies WHERE role_key = 'operations_manager';
  ALTER TABLE public._bak_control_room_radar_track_20261231 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public._bak_control_room_radar_track_20261231 FROM anon, authenticated;
  UPDATE public.attendance_location_policies SET radar_track = true, updated_at = now()
   WHERE role_key = 'operations_manager' AND radar_track IS DISTINCT FROM true;
END $$;
