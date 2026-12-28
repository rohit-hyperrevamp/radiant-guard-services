-- Owner 28-Dec: attendance without a post cannot be billed, so a sheet with such a line is never submitted or
-- approved. The page names the people and offers the contract posts; this is the check that cannot be passed by.
CREATE OR REPLACE FUNCTION public.attendance_sheet_no_post_lines(p_unit uuid, p_start date, p_end date)
RETURNS TABLE(employee_code text, full_name text, days integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.employee_code, c.full_name, count(DISTINCT e.entry_date)::int
    FROM public.attendance_entries e
    JOIN public.units u ON u.id = e.unit_id
    LEFT JOIN public.customers cu ON cu.id = u.customer_id
    JOIN public.candidates c ON c.id = e.candidate_id
    LEFT JOIN public.attendance_codes ac ON ac.code = e.code
   WHERE e.unit_id = p_unit AND e.entry_date BETWEEN p_start AND p_end AND e.designation_id IS NULL
     AND NOT coalesce(cu.is_own_company, false)
     AND (coalesce(e.ot_hours, 0) > 0 OR coalesce(ac.counts_as_present, false) OR e.code = 'PH')
   GROUP BY 1, 2;
$$;
REVOKE ALL ON FUNCTION public.attendance_sheet_no_post_lines(uuid, date, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_sheet_submit_contract_roles()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_list text; v_code text; v_asks boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  v_asks := NEW.status IN ('submitted', 'approved')
    AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status);
  IF v_asks OR (NEW.amendment_status IN ('submitted', 'approved')
                AND (TG_OP = 'INSERT' OR NEW.amendment_status IS DISTINCT FROM OLD.amendment_status)) THEN
    SELECT string_agg(format('%s %s, %s day(s)', coalesce(employee_code, ''), coalesce(full_name, ''), days), '; ' ORDER BY full_name)
      INTO v_list FROM public.attendance_sheet_no_post_lines(NEW.unit_id, NEW.period_start, NEW.period_end);
    IF v_list IS NOT NULL THEN
      SELECT code INTO v_code FROM public.units WHERE id = NEW.unit_id;
      RAISE EXCEPTION 'NO_POST: % cannot be submitted or approved - these people have no post, so their days cannot be billed: %. Choose a post for each of them first.',
        coalesce(v_code, 'This sheet'), v_list USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NOT v_asks THEN RETURN NEW; END IF;
  SELECT string_agg(format('%s %s: %s, %s day(s)', coalesce(employee_code, ''), coalesce(full_name, ''), designation, days), '; ')
    INTO v_list FROM public.attendance_sheet_off_contract_lines(NEW.unit_id, NEW.period_start, NEW.period_end);
  IF v_list IS NULL THEN RETURN NEW; END IF;
  SELECT code INTO v_code FROM public.units WHERE id = NEW.unit_id;
  RAISE EXCEPTION 'OFF_CONTRACT_ROLE: % can''t be % - attendance is on a role the contract doesn''t have (%). First add the role (with its rate) to the contract, or switch these people to a contract role.',
    coalesce(v_code, 'This sheet'), NEW.status, v_list USING ERRCODE = 'P0001';
END $$;

DROP TRIGGER IF EXISTS a1_attendance_sheet_contract_roles ON public.attendance_sheets;
CREATE TRIGGER a1_attendance_sheet_contract_roles BEFORE INSERT OR UPDATE OF status, amendment_status
  ON public.attendance_sheets FOR EACH ROW EXECUTE FUNCTION public.enforce_sheet_submit_contract_roles();
