-- 1. A rejected payroll told nobody. The person who submitted it now hears it with the reason ("own_" = always shown).
CREATE OR REPLACE FUNCTION public.payroll_run_rejected_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.transport_notify(NEW.submitted_by, 'own_payroll_rejected',
    'Payroll sent back · ' || coalesce((SELECT concat_ws(' · ', code, name) FROM public.units WHERE id = NEW.unit_id), 'site'),
    to_char(NEW.period_start, 'DD Mon') || ' – ' || to_char(NEW.period_end, 'DD Mon YYYY') || '. Reason: '
      || coalesce(nullif(btrim(NEW.rejection_reason), ''), 'not written') || '. Correct it, then submit it again.',
    '/admin/payroll/' || NEW.unit_id || '?start=' || NEW.period_start || '&end=' || NEW.period_end, 'payroll_runs', NEW.id::text);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.payroll_run_rejected_notify() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_payroll_run_rejected_notify ON public.payroll_runs;
CREATE TRIGGER zz_payroll_run_rejected_notify AFTER UPDATE OF status ON public.payroll_runs FOR EACH ROW
  WHEN (NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' AND NEW.submitted_by IS DISTINCT FROM NEW.rejected_by)
  EXECUTE FUNCTION public.payroll_run_rejected_notify();

-- 2. My pending: sheets to approve, approved payrolls to process, processed payrolls with no payment file, uniform
--    deliveries to receive, company items to give back / take back. Counts only, last 60 days, own reach, same permissions
--    as the buttons. ("Payroll to do" and "invoice to make" are already in My Brief.)
CREATE OR REPLACE FUNCTION public._my_pending_work()
RETURNS TABLE(kind text, item_key text, title text, detail text, count integer, due_at timestamptz, since timestamptz, link text, severity text, ref text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := public.current_user_candidate_id(); _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
        proc boolean; appr boolean; scope uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  proc := coalesce(public.current_user_can_process_payroll(), false);
  appr := public.is_admin_user() OR (coalesce(public.current_user_module_access('attendance', 'view'), false)
          AND coalesce(public.current_user_action_allowed('attendance', 'approve', 'approve'), false));
  IF proc OR appr THEN scope := public._bank_file_scope(); END IF; -- null = every site
  IF appr THEN
    RETURN QUERY SELECT 'sheet_approve'::text, 'sheet_approve'::text,
      CASE WHEN count(*) = 1 THEN '1 attendance sheet to approve' ELSE count(*) || ' attendance sheets to approve' END,
      NULL::text, count(*)::int, NULL::timestamptz, min(a.submitted_at),
      '/admin/attendance?dashboard=true&status=submitted&month=' || (extract(month FROM max(a.period_end))::int - 1) || '&year=' || extract(year FROM max(a.period_end))::int,
      CASE WHEN min(a.submitted_at) < now() - interval '3 days' THEN 'high' ELSE 'normal' END, NULL::text
    FROM public.attendance_sheets a
    WHERE a.status = 'submitted' AND a.period_end >= _today - 60 AND (scope IS NULL OR a.unit_id = ANY (scope))
    HAVING count(*) > 0;
  END IF;
  IF proc THEN
    RETURN QUERY SELECT 'payroll_process'::text, 'payroll_process'::text,
      CASE WHEN count(*) = 1 THEN '1 approved payroll to process' ELSE count(*) || ' approved payrolls to process' END,
      NULL::text, count(*)::int, NULL::timestamptz, min(r.approved_at),
      '/admin/payroll?dashboard=true&status=approved&month=' || (extract(month FROM max(r.period_end))::int - 1) || '&year=' || extract(year FROM max(r.period_end))::int,
      CASE WHEN min(r.approved_at) < now() - interval '3 days' THEN 'high' ELSE 'normal' END, NULL::text
    FROM public.payroll_runs r
    WHERE r.status = 'approved' AND r.payroll_status IS DISTINCT FROM 'processed' AND r.period_end >= _today - 60
      AND (scope IS NULL OR r.unit_id = ANY (scope))
    HAVING count(*) > 0;
    RETURN QUERY SELECT 'bank_file'::text, 'bank_file'::text,
      CASE WHEN count(*) = 1 THEN '1 processed payroll has no payment file' ELSE count(*) || ' processed payrolls have no payment file' END,
      'Make the file for the bank'::text, count(*)::int, NULL::timestamptz, NULL::timestamptz, '/admin/payroll/bank-file'::text, 'normal'::text, NULL::text
    FROM public.payroll_runs r
    WHERE r.payroll_status = 'processed' AND r.period_end >= _today - 60 AND (scope IS NULL OR r.unit_id = ANY (scope))
      AND NOT EXISTS (SELECT 1 FROM public.payroll_bank_file_lines l JOIN public.payroll_bank_files f ON f.id = l.file_id
                       WHERE l.payroll_run_id = r.id AND f.cancelled_at IS NULL)
    HAVING count(*) > 0;
  END IF;
  IF me IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT 'delivery'::text, 'delivery'::text,
    CASE WHEN count(*) = 1 THEN 'Uniform delivery ' || min(t.transfer_number) || ' to receive' ELSE count(*) || ' uniform deliveries to receive' END,
    'Count the pieces, then press Receive'::text, count(*)::int, NULL::timestamptz, min(t.created_at),
    -- a field officer receives on their own stock page, a branch on Transfers
    CASE WHEN bool_or(t.destination_type = 'field_officer') THEN '/admin/inventory'
         WHEN count(*) = 1 THEN '/admin/inventory/transfers?id=' || min(t.id::text) ELSE '/admin/inventory/transfers' END,
    CASE WHEN min(t.created_at) < now() - interval '3 days' THEN 'high' ELSE 'normal' END, NULL::text
  FROM public.inv_transfers t
  WHERE t.status = 'in_transit' AND ((t.destination_type = 'field_officer' AND t.destination_id = me)
     OR (t.destination_type = 'branch' AND t.destination_id IN (SELECT public.inv_my_branch_ids())))
  HAVING count(*) > 0;
  RETURN QUERY SELECT 'asset'::text, 'asset:mine'::text,
    CASE WHEN count(*) = 1 THEN 'Give back: ' || min(a.name) ELSE count(*) || ' company items to give back' END,
    'Return by ' || to_char(min(i.expected_return), 'DD Mon YYYY'), count(*)::int, min(i.expected_return)::timestamptz, NULL::timestamptz,
    '/admin/profile'::text, CASE WHEN min(i.expected_return) < _today THEN 'high' ELSE 'normal' END, NULL::text
  FROM public.asset_issues i JOIN public.assets a ON a.id = i.asset_id
  WHERE i.candidate_id = me AND i.returned_on IS NULL AND i.expected_return <= _today + 3
  HAVING count(*) > 0;
  IF public.current_user_can_issue_assets() THEN
    RETURN QUERY SELECT 'asset'::text, 'asset:overdue'::text,
      CASE WHEN count(*) = 1 THEN '1 company item not returned on time' ELSE count(*) || ' company items not returned on time' END,
      'Take it back or call the person'::text, count(*)::int, min(i.expected_return)::timestamptz, NULL::timestamptz,
      '/admin/asset-manager'::text, 'normal'::text, NULL::text
    FROM public.asset_issues i WHERE i.returned_on IS NULL AND i.expected_return < _today AND i.candidate_id <> me
    HAVING count(*) > 0;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._my_pending_work() FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.my_pending_items()'::regprocedure);
  IF position('_my_pending_work' IN d) = 0 THEN
    n := replace(d, '  -- 7 ── optional extensions', E'  RETURN QUERY SELECT * FROM public._my_pending_work();\n\n  -- 7 ── optional extensions');
    IF n = d THEN RAISE EXCEPTION 'my_pending_items not patched'; END IF;
    EXECUTE n;
  END IF;
END $do$;
