-- Round 11 review (2-Jan-2027): night route edits from an old list, unissued letters, paid months counted once, ID scans and night photos.

-- Every month one person was paid, once: the old system's payslip, else the last version of Radiant's own.
CREATE OR REPLACE FUNCTION public._employee_paid_months(_candidate uuid)
 RETURNS TABLE(ended date, site text, paid_days numeric, ed_days numeric, gross numeric, deductions numeric, net_pay numeric, earnings jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(a.period_end, make_date(a.period_year, a.period_month, 1)), coalesce(u.name, a.client_name), coalesce(a.duty, 0) + coalesce(a.ot, 0), coalesce(a.ot, 0), a.gross, a.total_deductions, a.net_pay, a.earnings
    FROM public.pages_payslip_archive a LEFT JOIN public.units u ON u.id = a.unit_id WHERE a.candidate_id = _candidate
  UNION ALL
  SELECT x.ended, x.name, x.paid_days, x.ed_days, x.gross, x.total_deductions, x.net_pay, x.earnings FROM (
    SELECT DISTINCT ON (s.payroll_run_id) coalesce(r.period_end, s.created_at::date) AS ended, u.name, s.paid_days, s.ed_days, s.gross, s.total_deductions, s.net_pay, s.earnings
      FROM public.payroll_run_snapshots s LEFT JOIN public.payroll_runs r ON r.id = s.payroll_run_id LEFT JOIN public.units u ON u.id = s.unit_id
     WHERE s.candidate_id = _candidate ORDER BY s.payroll_run_id, s.version DESC) x
   WHERE NOT EXISTS (SELECT 1 FROM public.pages_payslip_archive a WHERE a.candidate_id = _candidate AND a.period_year = extract(year FROM x.ended) AND a.period_month = extract(month FROM x.ended));
$function$;
REVOKE ALL ON FUNCTION public._employee_paid_months(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.legal_employee_summary(_candidate_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb;
begin
  if not (public.is_admin_user() or (public.current_user_module_access('legal_cases','view')
          and coalesce(public.current_user_explicit_permission('legal_cases','employee_summary','view'), true))) then
    raise exception 'Not allowed';
  end if;
  select jsonb_build_object(
    'id', c.id, 'full_name', c.full_name, 'employee_code', c.employee_code, 'mobile', c.mobile,
    'email', c.email, 'status', c.status, 'is_enabled', c.is_enabled, 'gender', c.gender, 'date_of_birth', c.date_of_birth,
    'joined_on', coalesce(c.preferred_joining_date, c.approved_at::date), 'approved_at', c.approved_at,
    'offboarded_at', c.offboarded_at, 'offboarding_reason', (select o.name from offboarding_reasons o where o.id = c.offboarding_reason_id),
    'no_hire', c.no_hire, 'designation', (select name from designations where id = c.designation_id),
    'department', (select name from departments where id = c.department_id),
    'address', concat_ws(', ', nullif(c.present_address1,''), nullif(c.present_city,''), nullif(c.present_state,'')),
    'home_unit', (select jsonb_build_object('id', u.id, 'name', u.name, 'code', u.code) from units u where u.id = c.unit_id),
    'units', coalesce((select jsonb_agg(jsonb_build_object('name', u.name, 'code', u.code, 'client', cu2.name,
                 'is_primary', cu.is_primary, 'is_reliever', cu.is_reliever,
                 'designation', (select name from designations where id = cu.designation_id), 'since', cu.created_at::date)
                 order by cu.is_primary desc, cu.created_at)
               from candidate_units cu join units u on u.id = cu.unit_id left join customers cu2 on cu2.id = u.customer_id
              where cu.candidate_id = c.id), '[]'::jsonb),
    'managers', coalesce((select jsonb_agg(jsonb_build_object('name', m.full_name, 'mobile', m.mobile, 'code', m.employee_code,
                 'designation', (select name from designations where id = m.designation_id), 'is_primary', rm.is_primary))
               from candidate_reporting_managers rm join candidates m on m.id = rm.manager_id
              where rm.candidate_id = c.id), '[]'::jsonb),
    'reports_to', (select jsonb_build_object('name', m.full_name, 'mobile', m.mobile) from candidates m where m.id = c.reports_to),
    'payslips', coalesce((select jsonb_agg(jsonb_build_object('period', to_char(p.ended,'YYYY-MM'), 'period_label', to_char(p.ended,'Mon YYYY'), 'unit', p.site, 'paid_days', p.paid_days,
                   'ed_days', p.ed_days, 'gross', p.gross, 'deductions', p.deductions, 'net_pay', p.net_pay, 'earnings', p.earnings) order by p.ended desc)
                 from (select * from public._employee_paid_months(c.id) order by ended desc limit 12) p), '[]'::jsonb),
    'units_paid_at', (select count(distinct site) from public._employee_paid_months(c.id)),
    'total_paid_days', (select coalesce(sum(paid_days),0) from public._employee_paid_months(c.id)),
    'cases', coalesce((select jsonb_agg(jsonb_build_object('case_number', lc.case_number, 'title', lc.title, 'status', lc.status))
               from legal_cases lc where lc.employee_id = c.id), '[]'::jsonb)
  ) into r from candidates c where c.id = _candidate_id;
  return r;
end $function$;

DROP FUNCTION public.night_route_change(uuid, uuid, uuid, uuid[]);
CREATE OR REPLACE FUNCTION public.night_route_change(_route uuid, _candidate uuid DEFAULT NULL::uuid, _saved uuid DEFAULT NULL::uuid, _units uuid[] DEFAULT NULL::uuid[], _seen uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.night_routes; _told boolean;
BEGIN
  PERFORM public._night_manage_or_fail();
  SELECT * INTO r FROM public.night_routes WHERE id = _route FOR UPDATE;
  IF r.id IS NULL OR r.status = 'closed' THEN RAISE EXCEPTION 'This night route is closed'; END IF;
  _told := r.status IN ('sent','accepted');
  IF _candidate IS NOT NULL AND _candidate <> r.candidate_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE id = _candidate AND role_key = 'field_officer' AND status = 'active') THEN RAISE EXCEPTION 'Choose an active field officer'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'This officer already checked a site tonight'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = r.route_date AND candidate_id = _candidate) THEN RAISE EXCEPTION 'This officer already has a night route on that night'; END IF;
    UPDATE public.night_routes SET candidate_id = _candidate, auto = false, early_notice_at = NULL, status = CASE WHEN status = 'draft' THEN 'draft' ELSE 'approved' END, sent_at = NULL, rings = 0, answered_at = NULL, decline_reason = NULL WHERE id = _route;
    IF _told THEN PERFORM public.transport_notify(public.get_user_id_by_candidate(r.candidate_id), 'own_night_route', 'Your night route was given to someone else', 'You do not have to go tonight.', '/admin/field-dashboard', 'night_route', _route::text); END IF;
  END IF;
  IF _saved IS NOT NULL AND _saved IS DISTINCT FROM r.saved_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.night_saved_routes WHERE id = _saved AND active) THEN RAISE EXCEPTION 'Choose a night route'; END IF;
    IF EXISTS (SELECT 1 FROM public.night_routes WHERE route_date = r.route_date AND saved_id = _saved AND id <> _route) THEN RAISE EXCEPTION 'This route already goes to someone else on that night'; END IF;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND NOT s.urgent AND s.carried_from IS NULL AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
    UPDATE public.night_routes SET saved_id = _saved, auto = false, edited = false WHERE id = _route;
    PERFORM public._night_add_saved(_route);
  END IF;
  IF _units IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM unnest(_units) x LEFT JOIN public.units u ON u.id = x AND u.status = 'active' WHERE u.id IS NULL) THEN RAISE EXCEPTION 'Choose active client sites'; END IF;
    IF cardinality(_units) = 0 AND NOT EXISTS (SELECT 1 FROM public.night_route_stops WHERE route_id = _route AND status = 'done') THEN RAISE EXCEPTION 'Keep at least one site'; END IF;
    DELETE FROM public.night_route_stops s WHERE s.route_id = _route AND s.status = 'pending' AND s.unit_id <> ALL (_units) AND (_seen IS NULL OR s.unit_id = ANY (_seen)) AND s.request_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.stop_id = s.id);
    UPDATE public.night_route_stops s SET position = -1 WHERE s.route_id = _route AND s.status = 'pending' AND s.unit_id <> ALL (_units) AND (s.request_id IS NOT NULL OR s.urgent);
    -- The site the officer checked since the list was opened is not asked again.
    INSERT INTO public.night_route_stops(route_id, unit_id, position, why, added_by)
    SELECT _route, x.u, min(x.n), 'Added by the control room', auth.uid() FROM unnest(_units) WITH ORDINALITY x(u, n)
     WHERE NOT EXISTS (SELECT 1 FROM public.night_route_stops d WHERE d.route_id = _route AND d.unit_id = x.u AND d.status = 'done') GROUP BY x.u
    ON CONFLICT (route_id, unit_id) WHERE status = 'pending' DO UPDATE SET position = excluded.position;
    UPDATE public.night_routes SET edited = true, auto = false WHERE id = _route;
  END IF;
  -- Given late, or answered with no: the phone rings now.
  IF (SELECT status = 'approved' AND tell_at <= now() AND ends_at > now() FROM public.night_routes WHERE id = _route) THEN PERFORM public._night_send(_route); END IF;
  RETURN public._night_json(_route);
END $function$;
REVOKE ALL ON FUNCTION public.night_route_change(uuid, uuid, uuid, uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.night_route_change(uuid, uuid, uuid, uuid[], uuid[]) TO authenticated, service_role;

-- A letter HR is still preparing is not readable by the employee; cards, forms and signed papers stay as they were.
ALTER POLICY "People ops read employee_signed_documents" ON public.employee_signed_documents
  USING (current_user_is_people_ops() OR (candidate_id = current_user_candidate_id() AND (issued_at IS NOT NULL OR rendered_body NOT LIKE '{"format":"radiant-employment-letter-v1"%')));

-- ID scans: a field officer adds and reads, but only the uploader or the office replaces or deletes a file.
CREATE POLICY staff_files_officer_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'candidate-files' OR owner_id = (SELECT auth.uid())::text OR (SELECT current_user_role_key()) IS DISTINCT FROM 'field_officer');
CREATE POLICY staff_files_officer_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'candidate-files' OR owner_id = (SELECT auth.uid())::text OR (SELECT current_user_role_key()) IS DISTINCT FROM 'field_officer');

-- Night check photos stay once sent.
CREATE OR REPLACE FUNCTION public._night_photo_used(_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.night_route_proofs p WHERE p.photo_path = _name);
$function$;
REVOKE ALL ON FUNCTION public._night_photo_used(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._night_photo_used(text) TO authenticated;
CREATE POLICY night_photos_stay ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING (bucket_id <> 'field-visit-proofs' OR NOT public._night_photo_used(name));
