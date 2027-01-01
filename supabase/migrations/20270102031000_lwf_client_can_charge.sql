-- The client that takes the Labour Welfare Fund must be able to charge it: a client with only hand-chosen
-- Reliever (OT) duties carries no monthly lines, so it is named only when there is no other. A typed entry counts
-- from the first day of that client's own salary period, and rows copied from Pages (never charged) do not count.
DO $$ DECLARE f text; i integer; edits text[][] := ARRAY[
  ARRAY['select a.candidate_id, a.unit_id, a.designation_id, a.entry_date, coalesce(a.ot_hours, 0) ot,', 'select a.candidate_id, a.unit_id, a.designation_id, a.entry_date, a.is_reliever, coalesce(a.ot_hours, 0) ot,'],
  ARRAY['p.contract_id, p.pe, sum(coalesce(c.day_value, 0) * (coalesce(c.counts_as_present, false))::int + em.ot) duties', 'p.contract_id, p.ps, p.pe, sum(coalesce(c.day_value, 0) * (coalesce(c.counts_as_present, false))::int + em.ot) duties,
    bool_or((coalesce(c.day_value, 0) > 0 and coalesce(c.counts_as_present, false)) or (em.is_reliever and em.code = '''' and em.ot >= 1)) regular'],
  ARRAY['  group by 1, 2, 3, 4, 5
),
role_line', '  group by 1, 2, 3, 4, 5, 6
),
role_line'],
  ARRAY['select d.candidate_id, d.unit_id, max(d.pe) pe, sum(d.duties) duties,', 'select d.candidate_id, d.unit_id, min(d.ps) ps, max(d.pe) pe, sum(d.duties) duties,
    bool_or(d.regular) and not exists (select 1 from attendance_role_choices ch where ch.candidate_id = d.candidate_id and ch.unit_id = d.unit_id and ch.month = date_trunc(''month'', max(d.pe))::date and ch.is_reliever) can_charge,'],
  ARRAY['select s.candidate_id, s.unit_id, s.duties, s.ee, s.er,', 'select s.candidate_id, s.unit_id, s.duties, s.can_charge, s.ee, s.er,'],
  ARRAY['and x.amount > 0 and x.deduction_date between m and s.pe limit 1)', 'and x.amount > 0 and x.deduction_date between s.ps and s.pe and coalesce(x.source_kind, '''') !~ ''^(pages_|payroll_run|payroll_amendment)'' limit 1)'],
  ARRAY['f.paid_ee desc, f.typed desc, f.duties desc', 'f.paid_ee desc, f.typed desc, f.can_charge desc, f.duties desc'],
  ARRAY['f.paid_er desc, f.duties desc', 'f.paid_er desc, f.can_charge desc, f.duties desc']];
BEGIN
  SELECT pg_get_functiondef('public.lwf_month_sites'::regproc) INTO STRICT f;
  IF position('can_charge' IN f) > 0 THEN RETURN; END IF;
  FOR i IN 1 .. array_length(edits, 1) LOOP
    IF length(f) - length(replace(f, edits[i][1], '')) <> length(edits[i][1]) THEN RAISE EXCEPTION 'Text not found once: %', edits[i][1]; END IF;
    f := replace(f, edits[i][1], edits[i][2]);
  END LOOP;
  EXECUTE f;
END $$;
