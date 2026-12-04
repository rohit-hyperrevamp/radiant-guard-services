-- Owner rule (05-Dec-2026): no manual override of the regular site. When attendance is entered the user still picks
-- Regular or Reliever (OT) for the line; "Reliever (OT)" stays a deliberate Extra-Duty-only choice, but "Regular" is NOT an
-- override any more - apply_guard_attendance_rules decides automatically (most working days in the month = regular, other
-- sites' days = reliever Extra Duty). E.g. 26 days already at site A + 2 entered as "Regular" at site B -> B is reliever.
--   * "Make regular" pins (attendance_primary_pins) and saved "regular" choices (attendance_role_choices.is_reliever=false)
--     are removed (backed up) and no longer stored; saved reliever (OT) choices are kept.
--   * The "Attendance sites" popover shows Regular from the saved attendance only (no double "Regular").
-- After applying, recalculate the affected guards (processed periods stay locked by the rule itself):
--   select apply_guard_attendance_rules(candidate_id, '2026-08-01', '2026-11-30')
--     from (select distinct candidate_id from backup_attendance_primary_pins_20261205
--           union select candidate_id from backup_attendance_role_choices_20261205) x;

create table if not exists public.backup_attendance_primary_pins_20261205 as select p.*, now() backed_up_at from public.attendance_primary_pins p;
create table if not exists public.backup_attendance_role_choices_20261205 as select c.*, now() backed_up_at from public.attendance_role_choices c where not c.is_reliever;
alter table public.backup_attendance_primary_pins_20261205 enable row level security;
alter table public.backup_attendance_role_choices_20261205 enable row level security;
revoke all on public.backup_attendance_primary_pins_20261205 from anon, authenticated;
revoke all on public.backup_attendance_role_choices_20261205 from anon, authenticated;

delete from public.attendance_primary_pins;
delete from public.attendance_role_choices where not is_reliever;

create or replace function public.discard_manual_regular_override()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Regular is automatic (most working days). Only a deliberate reliever (OT) line choice is stored.
  if tg_table_name = 'attendance_role_choices' and new.is_reliever then
    return new;
  end if;
  return null;
end; $$;
drop trigger if exists a0_discard_manual_pin on public.attendance_primary_pins;
create trigger a0_discard_manual_pin before insert or update on public.attendance_primary_pins
  for each row execute function public.discard_manual_regular_override();
drop trigger if exists a0_discard_manual_role_choice on public.attendance_role_choices;
create trigger a0_discard_manual_role_choice before insert or update on public.attendance_role_choices
  for each row execute function public.discard_manual_regular_override();

CREATE OR REPLACE FUNCTION public.attendance_employee_site_summary(_cand uuid, _unit uuid, _month date)
 RETURNS TABLE(unit_id uuid, unit_code text, unit_name text, period_start date, period_end date, present_days numeric, ed_days numeric, working_days integer, is_regular boolean, is_pinned boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  m date := date_trunc('month', _month)::date;
  v_pin uuid;
BEGIN
  IF auth.uid() IS NULL OR _cand IS NULL OR _unit IS NULL THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF NOT (
    public.is_admin_user()
    OR public.current_user_can_manage_attendance_unit(_unit)
    OR _unit = ANY (COALESCE(public.current_user_unit_ids(), '{}'::uuid[]))
    OR (COALESCE(public.current_user_role_key(), '') NOT IN ('hr_executive', 'accounts', 'field_officer')
        AND COALESCE(public.current_user_module_access('attendance', 'view'), false)
        AND ((NOT public.current_user_has_branch_scope()) OR public.is_unit_in_current_user_branch(_unit)))
  ) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  SELECT p.unit_id INTO v_pin FROM attendance_primary_pins p
   WHERE p.candidate_id = _cand AND p.month = m;

  RETURN QUERY
  WITH e AS (
    SELECT ae.unit_id, ae.entry_date, ae.code, ae.ot_hours, ae.is_reliever, b.ps, b.pe
    FROM attendance_entries ae
    LEFT JOIN LATERAL (
      SELECT pw.window_start_day s, pw.window_end_day e2 FROM client_contracts cc
      LEFT JOIN payroll_windows pw ON pw.id = cc.payroll_window_id
      WHERE cc.unit_id = ae.unit_id AND cc.record_type = 'client' AND cc.status = 'active'
      ORDER BY cc.start_date DESC, cc.created_at DESC LIMIT 1) w ON true
    CROSS JOIN LATERAL attendance_period_bounds(w.s, w.e2, ae.entry_date) b
    WHERE ae.candidate_id = _cand
      AND ae.entry_date BETWEEN m - 45 AND m + 62
      AND date_trunc('month', b.pe)::date = m
  ),
  agg AS (
    SELECT e.unit_id,
      min(e.ps) ps, max(e.pe) pe,
      sum(CASE WHEN COALESCE(ac.counts_as_present, false) THEN COALESCE(ac.day_value, 1) ELSE 0 END) p,
      sum(COALESCE(e.ot_hours, 0)) ed,
      count(DISTINCT e.entry_date) FILTER (WHERE COALESCE(ac.counts_as_present, false) OR COALESCE(e.ot_hours, 0) > 0)::int wd,
      bool_or(NOT e.is_reliever AND (COALESCE(ac.counts_as_present, false) OR COALESCE(e.ot_hours, 0) > 0)) reg
    FROM e LEFT JOIN attendance_codes ac ON ac.code = e.code
    GROUP BY e.unit_id
  )
  SELECT a.unit_id, u.code, u.name, a.ps, a.pe,
         round(a.p, 4), round(a.ed, 4), a.wd,
         COALESCE(a.reg, false),
         false
  FROM agg a JOIN units u ON u.id = a.unit_id
  WHERE a.wd > 0 OR a.unit_id = _unit
  ORDER BY COALESCE(a.reg, false) DESC, a.wd DESC, u.code;
END;
$function$;
