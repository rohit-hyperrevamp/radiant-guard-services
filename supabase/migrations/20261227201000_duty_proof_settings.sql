-- Owner 27-Dec: only leadership and the Super Admin start duty from anywhere (field officers too: their job moves);
-- everyone else at their own office / site. Random checks on, 3 a shift. All editable in Attendance Location Rules.
CREATE TABLE IF NOT EXISTS public._bak_duty_rules_20261227_policies AS SELECT * FROM public.attendance_location_policies;
CREATE TABLE IF NOT EXISTS public._bak_duty_rules_20261227_overrides AS SELECT * FROM public.attendance_location_overrides;
CREATE TABLE IF NOT EXISTS public._bak_duty_rules_20261227_checks AS SELECT * FROM public.presence_check_settings;
-- Two operations managers work in another city than the office saved on their record: keep them working until that office is corrected.
INSERT INTO public.attendance_location_overrides (candidate_id, mode, notes, updated_at)
SELECT c.id, 'anywhere', 'Works far from the office saved on the employee record (27-Dec). Correct the home office, then remove this.', now()
  FROM public.candidates c WHERE c.employee_code IN ('38258', '43442') AND c.status = 'active' AND c.role_key = 'operations_manager'
ON CONFLICT (candidate_id) DO NOTHING;
UPDATE public.attendance_location_policies SET mode = 'anywhere', updated_at = now() WHERE role_key IN ('leadership', 'super_admin');
UPDATE public.attendance_location_policies SET mode = 'home_unit', updated_at = now() WHERE role_key = 'operations_manager';
UPDATE public.presence_check_settings SET enabled = true, checks_per_shift = 3, updated_at = now() WHERE unit_id IS NULL;
