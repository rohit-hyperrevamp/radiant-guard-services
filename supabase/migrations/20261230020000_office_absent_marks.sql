-- Radiant's own offices (owner 30-Dec): a working day without a log in is marked Absent by the system.
-- Only people with a saved office salary, only empty days, never Sundays or listed holidays, never a closed sheet.
create or replace function public.mark_office_absences(_from date, _to date)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n integer;
begin
  if _to >= (now() at time zone 'Asia/Kolkata')::date then raise exception 'Only finished days can be marked absent'; end if;
  insert into attendance_entries (unit_id, candidate_id, designation_id, shift_hours, entry_date, code, ot_hours)
  select o.unit_id, c.id, l.designation_id, 0, d.day, 'A', 0
    from candidates c
    cross join (select g::date as day from generate_series(_from::timestamp, _to::timestamp, interval '1 day') g) d
    cross join lateral (
      select x.unit_id from (
        select 1 as o, e.unit_id, e.entry_date as t from attendance_entries e
         where e.candidate_id = c.id and e.entry_date between d.day - 120 and d.day + 45
        union all select 2, c.unit_id, null
        union all select 3, cu.unit_id, null from candidate_units cu where cu.candidate_id = c.id
      ) x join units u on u.id = x.unit_id and u.is_billable = false and u.status = 'active'
      order by x.o, x.t desc nulls last, u.code desc limit 1) o
    cross join lateral _self_punch_line(c.id, o.unit_id, d.day) l
   where c.is_enabled and c.status in ('active', 'approved')
     and exists (select 1 from employee_wages w where w.candidate_id = c.id)
     and d.day >= coalesce(c.preferred_joining_date, (c.created_at at time zone 'Asia/Kolkata')::date)
     and extract(dow from d.day) <> 0
     and not exists (select 1 from public_holidays h where h.enabled and h.holiday_month = extract(month from d.day) and h.holiday_day = extract(day from d.day))
     and not exists (select 1 from attendance_entries e where e.candidate_id = c.id and e.entry_date = d.day)
     and not exists (select 1 from self_attendance_punches p where p.candidate_id = c.id and p.punch_date = d.day)
     and not exists (select 1 from attendance_sheets s where s.unit_id = o.unit_id and d.day between s.period_start and s.period_end and s.status in ('submitted', 'approved'))
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;
revoke all on function public.mark_office_absences(date, date) from public, anon, authenticated;

-- 00:40 IST every night, for the day before.
select cron.schedule('office-absent-marks', '10 19 * * *',
  $$select public.mark_office_absences(((now() at time zone 'Asia/Kolkata')::date - 1), ((now() at time zone 'Asia/Kolkata')::date - 1))$$);

-- Second office is not overtime.
CREATE OR REPLACE FUNCTION public.apply_guard_attendance_rules(_cand uuid, _from date, _to date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  m date; v_primary uuid; v_units int; g record; r record;
  v_base uuid; v_pin uuid; v_cap numeric; v_present numeric; v_changed int := 0; v_prev text;
BEGIN
  IF coalesce(current_setting('app.skip_attendance_rules', true), '') = 'on' THEN RETURN 0; END IF;
  IF _cand IS NULL OR public.is_active_field_officer(_cand) THEN RETURN 0; END IF;
  -- Radiant's own offices (owner 30-Dec): someone who only works in our offices has one salary, so a day at the
  -- second office stays Present. The regular / overtime split is for client sites.
  IF NOT EXISTS (SELECT 1 FROM attendance_entries e JOIN units u ON u.id = e.unit_id
       WHERE e.candidate_id = _cand AND e.entry_date BETWEEN date_trunc('month', _from)::date - 45 AND date_trunc('month', _to)::date + 93
         AND (coalesce(u.is_billable, true) OR e.rule_applied)) THEN RETURN 0; END IF;
  v_prev := coalesce(current_setting('app.attendance_rules_running', true), '');
  PERFORM set_config('app.attendance_rules_running', 'on', true);

  CREATE TEMP TABLE IF NOT EXISTS _gar (
    id uuid, unit_id uuid, ps date, pe date, entry_date date, designation_id uuid,
    shift_hours int, is_reliever boolean, locked boolean DEFAULT false) ON COMMIT DROP;

  FOR m IN SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to) + interval '1 month', interval '1 month')::date LOOP
    TRUNCATE _gar;
    INSERT INTO _gar (id, unit_id, ps, pe, entry_date, designation_id, shift_hours, is_reliever)
    SELECT ae.id, ae.unit_id, b.ps, b.pe, ae.entry_date,
      coalesce(ae.designation_id, fallback.designation_id),
      coalesce(nullif(ae.shift_hours, 0), fallback.shift_hours, 8), ae.is_reliever
    FROM attendance_entries ae
    LEFT JOIN LATERAL (
      SELECT pw.window_start_day s, pw.window_end_day e FROM client_contracts cc
      LEFT JOIN payroll_windows pw ON pw.id = cc.payroll_window_id
      WHERE cc.unit_id = ae.unit_id AND cc.record_type = 'client' AND cc.status = 'active'
      ORDER BY cc.start_date DESC, cc.created_at DESC LIMIT 1) w ON true
    CROSS JOIN LATERAL attendance_period_bounds(w.s, w.e, ae.entry_date) b
    -- Imported zero shifts must not form a second, independent Present cap.
    -- Missing designation is resolved only when the current contract has one role.
    LEFT JOIN LATERAL (
      SELECT cr.designation_id, cr.shift_hours
      FROM contract_resources cr JOIN client_contracts cc ON cc.id=cr.contract_id
      WHERE cc.id=(SELECT c.id FROM client_contracts c WHERE c.unit_id=ae.unit_id
        AND c.record_type='client' AND c.status='active'
        ORDER BY c.start_date DESC,c.created_at DESC,c.id LIMIT 1)
        AND (cr.designation_id=ae.designation_id OR
          (ae.designation_id IS NULL AND
            (SELECT count(DISTINCT other.designation_id) FROM contract_resources other WHERE other.contract_id=cc.id)=1))
      ORDER BY (cr.shift_hours=ae.shift_hours) DESC,cr.sort_order,cr.created_at,cr.id LIMIT 1
    ) fallback ON true
    WHERE ae.candidate_id = _cand
      AND ae.entry_date BETWEEN m - 45 AND m + 62
      AND date_trunc('month', b.pe)::date = m;
    IF NOT FOUND THEN CONTINUE; END IF;

    UPDATE _gar SET locked = true WHERE EXISTS (
      SELECT 1 FROM payroll_runs pr WHERE pr.unit_id = _gar.unit_id AND pr.period_start = _gar.ps
        AND pr.payroll_status = 'processed')
      OR (public.attendance_day_closed(_gar.unit_id, _gar.entry_date)
          AND NOT (coalesce(current_setting('app.attendance_correction', true), '') <> ''
                   AND public._attendance_correction_applying(_gar.unit_id, _gar.entry_date)));

    -- Undo earlier conversions so the rules are re-evaluated from the original attendance.
    UPDATE attendance_entries ae SET code = 'P', ot_hours = ae.ot_hours - 1, ed_from_cap = false
      FROM _gar x WHERE x.id = ae.id AND NOT x.locked AND NOT ae.rule_applied AND ae.ed_from_cap
        AND NOT ae.is_reliever AND coalesce(ae.code, '') = '' AND coalesce(ae.ot_hours, 0) >= 1;
    UPDATE attendance_entries ae SET code = ae.rule_orig_code, ot_hours = ae.rule_orig_ot,
        rule_applied = false, rule_orig_code = NULL, rule_orig_ot = NULL, ed_from_cap = false
      FROM _gar x WHERE x.id = ae.id AND NOT x.locked AND ae.rule_applied;

    -- Primary unit: most working days; tie -> reached that count first; then current home unit.
    WITH d AS (
      SELECT x.unit_id, x.entry_date FROM _gar x JOIN attendance_entries ae ON ae.id = x.id
      LEFT JOIN attendance_codes ac ON ac.code = ae.code
      WHERE (coalesce(ac.counts_as_present, false) OR coalesce(ae.ot_hours, 0) > 0)
        AND NOT EXISTS (SELECT 1 FROM attendance_role_choices rc WHERE rc.candidate_id = _cand AND rc.month = m AND rc.unit_id = x.unit_id AND rc.is_reliever)
      GROUP BY 1, 2),
    rn AS (SELECT unit_id, entry_date, row_number() OVER (PARTITION BY unit_id ORDER BY entry_date) k FROM d),
    tot AS (SELECT unit_id, max(k) n FROM rn GROUP BY 1),
    best AS (SELECT max(n) n FROM tot)
    SELECT t.unit_id, (SELECT count(*) FROM tot) INTO v_primary, v_units
    FROM tot t, best b, rn
    WHERE t.n = b.n AND rn.unit_id = t.unit_id AND rn.k = b.n
    ORDER BY rn.entry_date, (t.unit_id = (SELECT c.unit_id FROM candidates c WHERE c.id = _cand)) DESC, t.unit_id
    LIMIT 1;

    -- Super Admin pin: a chosen regular site for this month wins over "most days",
    -- as long as the person actually has attendance there this month.
    SELECT rc.unit_id INTO v_pin FROM attendance_role_choices rc
      WHERE rc.candidate_id = _cand AND rc.month = m AND NOT rc.is_reliever
      UNION ALL SELECT p.unit_id FROM attendance_primary_pins p
      WHERE p.candidate_id = _cand AND p.month = m
        AND NOT EXISTS (SELECT 1 FROM attendance_role_choices rc WHERE rc.candidate_id = _cand AND rc.month = m AND rc.unit_id = p.unit_id)
      LIMIT 1;
    IF v_pin IS NOT NULL AND EXISTS (SELECT 1 FROM _gar WHERE unit_id = v_pin) THEN
      v_primary := v_pin;
    END IF;

    -- Explicit reliever choices stay ED-only even at the only attended site.
    UPDATE attendance_entries ae SET is_reliever = true
      FROM _gar x WHERE x.id = ae.id AND NOT x.locked AND NOT ae.is_reliever
        AND EXISTS (SELECT 1 FROM attendance_role_choices rc WHERE rc.candidate_id = _cand AND rc.month = m AND rc.unit_id = x.unit_id AND rc.is_reliever)
        AND NOT EXISTS (SELECT 1 FROM attendance_entries o WHERE o.unit_id = ae.unit_id AND o.candidate_id = ae.candidate_id
          AND o.designation_id IS NOT DISTINCT FROM ae.designation_id AND o.shift_hours = ae.shift_hours
          AND o.entry_date = ae.entry_date AND o.is_reliever);
    UPDATE _gar x SET is_reliever = ae.is_reliever FROM attendance_entries ae WHERE ae.id = x.id;

    -- Rule 0: the unit with most working days is regular, even if it was entered as reliever.
    IF v_primary IS NOT NULL THEN
      UPDATE attendance_entries ae SET is_reliever = false,
          code = CASE WHEN coalesce(ae.code,'') = '' AND coalesce(ae.ot_hours,0) >= 1 THEN 'P' ELSE ae.code END,
          ot_hours = CASE WHEN coalesce(ae.code,'') = '' AND coalesce(ae.ot_hours,0) >= 1 THEN ae.ot_hours - 1 ELSE ae.ot_hours END
        FROM _gar x WHERE x.id = ae.id AND NOT x.locked AND x.unit_id = v_primary AND ae.is_reliever
          AND NOT EXISTS (SELECT 1 FROM attendance_entries o WHERE o.unit_id = ae.unit_id AND o.candidate_id = ae.candidate_id
            AND o.designation_id IS NOT DISTINCT FROM ae.designation_id AND o.shift_hours IS NOT DISTINCT FROM ae.shift_hours
            AND o.entry_date = ae.entry_date AND NOT o.is_reliever);
      GET DIAGNOSTICS v_present = ROW_COUNT; v_changed := v_changed + v_present;
      UPDATE _gar x SET is_reliever = ae.is_reliever FROM attendance_entries ae WHERE ae.id = x.id;
    END IF;

    -- Rule 1: other units (and any leftover reliever line) -> Extra Duty only.
    IF v_primary IS NOT NULL OR EXISTS (SELECT 1 FROM attendance_role_choices rc WHERE rc.candidate_id = _cand AND rc.month = m AND rc.is_reliever) THEN
      UPDATE attendance_entries ae SET rule_orig_code = ae.code, rule_orig_ot = coalesce(ae.ot_hours, 0),
          rule_applied = true, code = '', ot_hours = coalesce(ae.ot_hours, 0) + coalesce(ac.day_value, 1)
        FROM _gar x, attendance_codes ac
        WHERE x.id = ae.id AND NOT x.locked AND (x.unit_id <> v_primary OR ae.is_reliever OR EXISTS (SELECT 1 FROM attendance_role_choices rc WHERE rc.candidate_id = _cand AND rc.month = m AND rc.unit_id = x.unit_id AND rc.is_reliever))
          AND ac.code = ae.code AND ac.counts_as_present;
      GET DIAGNOSTICS v_present = ROW_COUNT; v_changed := v_changed + v_present;
      IF v_primary IS NOT NULL AND m >= (date_trunc('month', CURRENT_DATE) - interval '1 month')::date THEN
        UPDATE candidates SET unit_id = v_primary WHERE id = _cand AND unit_id IS DISTINCT FROM v_primary;
      END IF;
    END IF;

    -- One place at a time: a day already Present on a closed sheet elsewhere cannot be a second regular duty here -> OT.
    UPDATE attendance_entries ae SET rule_orig_code = ae.code, rule_orig_ot = coalesce(ae.ot_hours, 0),
        rule_applied = true, code = '', ot_hours = coalesce(ae.ot_hours, 0) + coalesce(ac.day_value, 1)
      FROM _gar x, attendance_codes ac
      WHERE x.id = ae.id AND NOT x.locked AND ac.code = ae.code AND ac.counts_as_present
        AND coalesce(ac.day_value, 1) + coalesce((SELECT sum(coalesce(oc.day_value, 1))
          FROM attendance_entries o JOIN attendance_codes oc ON oc.code = o.code AND oc.counts_as_present
          WHERE o.candidate_id = _cand AND o.entry_date = ae.entry_date AND o.unit_id <> ae.unit_id
            AND public.attendance_day_closed(o.unit_id, o.entry_date)), 0) > 1;
    GET DIAGNOSTICS v_present = ROW_COUNT; v_changed := v_changed + v_present;

    -- Persist the monthly classification, not just its P -> ED amounts.
    -- Capped ED at the primary remains a regular line. Preserve duplicate
    -- sibling lines rather than colliding with their unique line keys.
    IF v_primary IS NOT NULL THEN
      UPDATE attendance_entries ae SET is_reliever = true
        FROM _gar x WHERE x.id = ae.id AND NOT x.locked
          AND x.unit_id <> v_primary AND NOT ae.is_reliever
          AND NOT EXISTS (SELECT 1 FROM attendance_entries o
            WHERE o.unit_id = ae.unit_id AND o.candidate_id = ae.candidate_id
              AND o.designation_id IS NOT DISTINCT FROM ae.designation_id
              AND o.shift_hours IS NOT DISTINCT FROM ae.shift_hours
              AND o.entry_date = ae.entry_date AND o.is_reliever);
      GET DIAGNOSTICS v_present = ROW_COUNT; v_changed := v_changed + v_present;
      UPDATE _gar x SET is_reliever = ae.is_reliever FROM attendance_entries ae WHERE ae.id = x.id;

      -- Site mappings are current, not historical: synchronize only recent,
      -- editable periods. Mark the winning posting primary first so the
      -- existing single-primary trigger cannot force it back to reliever.
      IF m >= (date_trunc('month', CURRENT_DATE) - interval '1 month')::date
         AND EXISTS (SELECT 1 FROM _gar WHERE unit_id = v_primary AND NOT locked) THEN
        UPDATE candidate_units SET is_primary = true, is_reliever = false
          WHERE id = (SELECT cu.id FROM candidate_units cu
            WHERE cu.candidate_id = _cand AND cu.unit_id = v_primary
            ORDER BY cu.is_reliever, cu.is_primary DESC, cu.created_at, cu.id LIMIT 1)
          AND (NOT is_primary OR is_reliever);
        UPDATE candidate_units cu SET is_primary = false, is_reliever = true
          WHERE cu.candidate_id = _cand AND cu.unit_id <> v_primary
            AND (cu.is_primary OR NOT cu.is_reliever)
            AND EXISTS (SELECT 1 FROM _gar x WHERE x.unit_id = cu.unit_id AND NOT x.locked)
            AND NOT EXISTS (SELECT 1 FROM candidate_units o
              WHERE o.candidate_id = cu.candidate_id AND o.unit_id = cu.unit_id
                AND o.designation_id IS NOT DISTINCT FROM cu.designation_id
                AND o.shift_hours IS NOT DISTINCT FROM cu.shift_hours
                AND o.id <> cu.id AND o.is_reliever);
      END IF;
    END IF;

    -- Rule 2: payroll-days cap at the primary (or only) unit.
    FOR g IN SELECT DISTINCT x.unit_id, x.designation_id, x.shift_hours, x.ps, x.pe FROM _gar x
             WHERE NOT x.locked AND NOT x.is_reliever AND (v_primary IS NULL OR x.unit_id = v_primary) LOOP
      SELECT cr.payroll_day_base_id INTO v_base FROM contract_resources cr
        JOIN client_contracts cc ON cc.id = cr.contract_id
       WHERE cc.unit_id = g.unit_id AND cc.record_type = 'client' AND cc.status = 'active'
         AND cr.designation_id IS NOT DISTINCT FROM g.designation_id
       ORDER BY (cr.shift_hours = g.shift_hours) DESC, cc.start_date DESC, cr.sort_order, cr.created_at LIMIT 1;
      v_cap := present_cap_for_period(v_base, g.ps, g.pe);
      IF v_cap IS NULL THEN CONTINUE; END IF;
      SELECT coalesce(sum(coalesce(ac.day_value, 1)), 0) INTO v_present
        FROM _gar x JOIN attendance_entries ae ON ae.id = x.id JOIN attendance_codes ac ON ac.code = ae.code AND ac.counts_as_present
       WHERE x.unit_id = g.unit_id AND x.designation_id IS NOT DISTINCT FROM g.designation_id
         AND x.shift_hours = g.shift_hours AND x.ps = g.ps AND NOT x.is_reliever;
      FOR r IN SELECT ae.id, coalesce(ac.day_value, 1) dv
        FROM _gar x JOIN attendance_entries ae ON ae.id = x.id JOIN attendance_codes ac ON ac.code = ae.code AND ac.counts_as_present
       WHERE x.unit_id = g.unit_id AND x.designation_id IS NOT DISTINCT FROM g.designation_id
         AND x.shift_hours = g.shift_hours AND x.ps = g.ps AND NOT x.is_reliever
       ORDER BY ae.entry_date DESC LOOP
        EXIT WHEN v_present <= v_cap;
        UPDATE attendance_entries SET rule_orig_code = code, rule_orig_ot = coalesce(ot_hours, 0), rule_applied = true,
            code = '', ot_hours = coalesce(ot_hours, 0) + r.dv, ed_from_cap = true WHERE id = r.id;
        v_present := v_present - r.dv; v_changed := v_changed + 1;
      END LOOP;
    END LOOP;
  END LOOP;

  PERFORM set_config('app.attendance_rules_running', v_prev, true);
  RETURN v_changed;
END $function$;
