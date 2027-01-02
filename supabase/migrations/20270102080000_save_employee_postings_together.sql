-- Saving an employee used to delete every site posting and write them again from the form:
-- saved duty lengths (8/12 hours) and second lines at a site were lost, and a failure in the
-- middle left the person with no posting at all. This saves only what changed, all or nothing.
-- _lines: the sites in order [{unit_id, designation_id, changed}], first = main site;
-- _removed: sites the person took off the form. Lines the form never showed stay as they are.
-- Runs with the caller's own rights (row security decides, as before). Safe to run twice.
CREATE OR REPLACE FUNCTION public.save_employee_postings(_candidate uuid, _lines jsonb, _removed uuid[] DEFAULT '{}')
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
DECLARE
  l jsonb; i int := 0; n int;
  _unit uuid; _des uuid; _changed boolean;
  cur candidate_units%ROWTYPE; other uuid;
BEGIN
  IF _candidate IS NULL THEN RAISE EXCEPTION 'Choose the employee'; END IF;

  DELETE FROM candidate_units WHERE candidate_id = _candidate AND unit_id = ANY(coalesce(_removed, '{}'));
  IF EXISTS (SELECT 1 FROM candidate_units WHERE candidate_id = _candidate AND unit_id = ANY(coalesce(_removed, '{}'))) THEN
    RAISE EXCEPTION 'You do not have permission to take this person off one of these sites' USING ERRCODE = '42501';
  END IF;

  FOR l IN SELECT value FROM jsonb_array_elements(coalesce(_lines, '[]'::jsonb)) LOOP
    i := i + 1;
    _unit := (l->>'unit_id')::uuid;
    _des := nullif(l->>'designation_id', '')::uuid;
    _changed := coalesce((l->>'changed')::boolean, false);

    SELECT * INTO cur FROM candidate_units
     WHERE candidate_id = _candidate AND unit_id = _unit
     ORDER BY is_primary DESC, sort_order, created_at, id LIMIT 1;

    IF NOT FOUND THEN
      INSERT INTO candidate_units (candidate_id, unit_id, designation_id, is_primary, is_reliever, sort_order)
      VALUES (_candidate, _unit, _des, i = 1, i <> 1, i - 1);
      CONTINUE;
    END IF;

    IF _changed AND cur.designation_id IS DISTINCT FROM _des THEN
      SELECT id INTO other FROM candidate_units
       WHERE candidate_id = _candidate AND unit_id = _unit AND id <> cur.id AND designation_id IS NOT DISTINCT FROM _des
       ORDER BY is_reliever, sort_order, id LIMIT 1;
      IF other IS NOT NULL THEN
        -- The new post already has its own line here: keep that one.
        DELETE FROM candidate_units WHERE id = cur.id;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n = 1 THEN SELECT * INTO cur FROM candidate_units WHERE id = other; END IF;
      ELSE
        -- Another post may have another duty length: it follows the contract again.
        UPDATE candidate_units SET designation_id = _des, shift_hours = NULL WHERE id = cur.id;
        GET DIAGNOSTICS n = ROW_COUNT;
      END IF;
      IF n = 0 THEN RAISE EXCEPTION 'You do not have permission to change this person''s post at one of these sites' USING ERRCODE = '42501'; END IF;
    END IF;

    IF i = 1 AND NOT cur.is_primary THEN
      -- The single-main-site trigger takes the mark off the previous main site.
      UPDATE candidate_units SET is_primary = true WHERE id = cur.id;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 THEN RAISE EXCEPTION 'You do not have permission to change this person''s main site' USING ERRCODE = '42501'; END IF;
    END IF;
    IF cur.sort_order <> i - 1 THEN UPDATE candidate_units SET sort_order = i - 1 WHERE id = cur.id; END IF;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.save_employee_postings(uuid, jsonb, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_employee_postings(uuid, jsonb, uuid[]) TO authenticated;

-- A bonus paid early and built up further can have its balance recorded too; the same payment twice is still refused.
ALTER TABLE public.salary_deferred_payouts DROP CONSTRAINT IF EXISTS salary_deferred_payouts_unit_id_candidate_id_line_name_cycl_key;
DROP INDEX IF EXISTS public.salary_deferred_payouts_unit_id_candidate_id_line_name_cycl_key;
CREATE UNIQUE INDEX IF NOT EXISTS salary_deferred_payouts_one_payment_key ON public.salary_deferred_payouts (unit_id, candidate_id, line_name, cycle_start, paid_on, amount);
