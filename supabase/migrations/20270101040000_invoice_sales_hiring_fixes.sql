-- Invoice, sales, rate and payroll faults found in the 1-Jan review. Each edit stops if the place it changes has moved.
CREATE FUNCTION pg_temp.patch(_fn text, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = _fn;
  IF (length(d) - length(replace(d, _old, ''))) / length(_old) <> 1 THEN RAISE EXCEPTION 'patch %: text found % times', _fn, (length(d) - length(replace(d, _old, ''))) / length(_old); END IF;
  EXECUTE replace(d, _old, _new);
END $p$;

-- 1. The same days of a site are never invoiced twice, also when the client's payroll window changed in between.
SELECT pg_temp.patch('generate_final_invoice', $o$  fy := invoice_fiscal_year(_invoice_date);
  mc :=$o$, $n$  select f.invoice_no || ' (' || to_char(fu.period_start, 'DD Mon YYYY') || ' to ' || to_char(fu.period_end, 'DD Mon YYYY') || ')' into num
    from final_invoice_units fu join final_invoices f on f.id = fu.final_invoice_id
   where fu.unit_id = any(_unit_ids) and coalesce(fu.part_key, 'main') = pk
     and fu.period_start <= _period_end and fu.period_end >= _period_start
   order by fu.period_start limit 1;
  if num is not null then
    raise exception 'Some of these days are already on invoice %. Reopen that invoice first, or correct the period.', num;
  end if;

  perform public._invoice_series_ready(_invoice_date);
  fy := invoice_fiscal_year(_invoice_date);
  mc :=$n$);
-- 2. A reopened invoice keeps its number, so its date stays in the same financial year.
SELECT pg_temp.patch('generate_final_invoice', $o$  if fid is not null then
    update final_invoices f set$o$, $n$  if fid is not null then
    if invoice_fiscal_year(_invoice_date) <> fy then
      raise exception 'This invoice keeps its number %, so its date must stay in the financial year %. It was dated %.', num, fy,
        (select to_char(f.invoice_date, 'DD Mon YYYY') from final_invoices f where f.id = fid);
    end if;
    update final_invoices f set$n$);
-- 3. Invoice numbers for a new financial year start by themselves: every enabled series is copied from the year before,
--    from 1. In January to March the coming year is prepared too, so 1 April needs no manual step.
CREATE OR REPLACE FUNCTION public._invoice_series_ready(_on date)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  INSERT INTO public.invoice_number_series (state_code, state_name, number_prefix, fiscal_year, last_sequence, seq_padding, enabled, notes)
  SELECT s.state_code, s.state_name, s.number_prefix, public.invoice_fiscal_year(y.d), 0, s.seq_padding, true, 'Started automatically for the new financial year'
    FROM (SELECT _on AS d UNION SELECT (_on + interval '3 months')::date) y
    JOIN public.invoice_number_series s ON s.enabled AND s.fiscal_year = public.invoice_fiscal_year((y.d - interval '1 year')::date)
   WHERE _on BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date - 366 AND (now() AT TIME ZONE 'Asia/Kolkata')::date + 92
     AND NOT EXISTS (SELECT 1 FROM public.invoice_number_series x WHERE x.state_code = s.state_code AND x.fiscal_year = public.invoice_fiscal_year(y.d))
  ON CONFLICT (state_code, fiscal_year) DO NOTHING;
$function$;
REVOKE ALL ON FUNCTION public._invoice_series_ready(date) FROM PUBLIC, anon, authenticated;

-- 4. Arrears "add to next invoice" go on the client's real next period (its payroll window), so the bill picks them up.
CREATE OR REPLACE FUNCTION public.arrears_next_invoice_period(_unit uuid, _after date)
 RETURNS TABLE(period_start date, period_end date) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH s AS (
    SELECT greatest(coalesce((SELECT max(f.period_end) FROM public.final_invoice_units f WHERE f.unit_id = _unit), _after), _after) + 1 AS d
  ), w AS (
    SELECT pw.window_start_day a, pw.window_end_day b FROM public.client_contracts cc JOIN public.payroll_windows pw ON pw.id = cc.payroll_window_id
     WHERE cc.unit_id = _unit AND cc.record_type = 'client' AND cc.status IN ('active','expired')
     ORDER BY (cc.status = 'active') DESC, cc.start_date DESC, cc.created_at DESC LIMIT 1
  ), p AS (SELECT x.ps, x.pe, s.d FROM s LEFT JOIN w ON true CROSS JOIN LATERAL public.attendance_period_bounds(w.a, w.b, s.d) x)
  -- A period that began on already settled days (the window changed) is passed over: the bill after it is the next one.
  SELECT n.ps, n.pe FROM p CROSS JOIN w CROSS JOIN LATERAL public.attendance_period_bounds(w.a, w.b, CASE WHEN p.ps < p.d THEN p.pe + 1 ELSE p.d END) n
  UNION ALL SELECT p.ps, p.pe FROM (SELECT x.ps, x.pe FROM p CROSS JOIN LATERAL public.attendance_period_bounds(NULL, NULL, CASE WHEN p.ps < p.d THEN p.pe + 1 ELSE p.d END) x) p WHERE NOT EXISTS (SELECT 1 FROM w);
$function$;

-- 5. "29 to 28": in a 28-day February the next period starts on 1 March, so 28 February is never counted twice.
SELECT pg_temp.patch('attendance_period_bounds', $o$    ps := LEAST(v_anchor + (_start_day - 1), (v_anchor + interval '1 month - 1 day')::date);$o$,
  $n$    ps := GREATEST(LEAST(v_anchor + (_start_day - 1), (v_anchor + interval '1 month - 1 day')::date),
      LEAST(v_anchor + (_end_day - 1), (v_anchor + interval '1 month - 1 day')::date) + 1);$n$);

-- 6. While leadership is reviewing a deal, "Not interested" waits; a deal marked lost can no longer be approved into a win.
SELECT pg_temp.patch('crm_log_activity', $o$  IF cur.is_won THEN RAISE EXCEPTION 'This deal is already won'; END IF;$o$, $n$  IF cur.is_won THEN RAISE EXCEPTION 'This deal is already won'; END IF;
  IF _outcome = 'not_interested' AND l.approval_request_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.id = l.approval_request_id AND r.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal. Withdraw it first, then mark the client as not interested.';
  END IF;$n$);
SELECT pg_temp.patch('crm_apply_deal', $o$  IF l.id IS NULL THEN RAISE EXCEPTION 'The deal no longer exists'; END IF;$o$, $n$  IF l.id IS NULL THEN RAISE EXCEPTION 'The deal no longer exists'; END IF;
  IF EXISTS (SELECT 1 FROM public.crm_stages st WHERE st.key = l.stage_key AND st.is_lost) THEN
    RAISE EXCEPTION 'This deal was marked lost (%). Reject the request, or ask Sales to open the deal again.', coalesce(nullif(l.lost_reason, ''), 'no reason written');
  END IF;$n$);
-- 7. A prospect that waits for leadership cannot be deleted.
SELECT pg_temp.patch('crm_leads_before_delete', $o$  RETURN old;$o$, $n$  IF old.approval_request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.approval_requests r WHERE r.id = old.approval_request_id AND r.status = 'pending') THEN
    RAISE EXCEPTION 'Leadership is reviewing this deal. Withdraw it first, then delete it.';
  END IF;
  RETURN old;$n$);

-- 8. "No expiry" counts only when it is the client's latest agreement.
CREATE OR REPLACE FUNCTION public._agreement_no_expiry()
 RETURNS TABLE(unit_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT x.unit_id FROM (SELECT DISTINCT ON (a.unit_id) a.unit_id, a.valid_to, a.valid_to_text FROM public.client_agreements a
    ORDER BY a.unit_id, a.valid_from DESC NULLS LAST, a.created_at DESC, a.id) x
  WHERE x.valid_to IS NULL AND coalesce(x.valid_to_text, '') ~* '(no expiry|indefinite)';
$function$;
REVOKE ALL ON FUNCTION public._agreement_no_expiry() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.contract_due_date(_unit uuid, _contract_end date)
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN (SELECT x.valid_to IS NULL AND coalesce(x.valid_to_text, '') ~* '(no expiry|indefinite)' FROM public.client_agreements x
                    WHERE x.unit_id = _unit ORDER BY x.valid_from DESC NULLS LAST, x.created_at DESC, x.id LIMIT 1) THEN NULL
              ELSE _contract_end END $function$;
CREATE OR REPLACE FUNCTION public.contract_due_dates()
 RETURNS TABLE(unit_id uuid, agreement_start date, due_date date, no_expiry boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT x.unit_id, NULL::date, NULL::date, true FROM public._agreement_no_expiry() x
  WHERE public.current_user_module_access('contracts','view') OR public.current_user_sales_sees_clients() $function$;

-- 9. An upcoming rate cannot be moved past another upcoming rate: that one would silently never apply.
SELECT pg_temp.patch('update_scheduled_contract_rate_revision', $o$  -- Move the end of the rate immediately before this one.$o$, $n$  IF EXISTS (SELECT 1 FROM contract_rate_revisions x WHERE x.resource_id = rev.resource_id AND x.id <> rev.id AND x.status IN ('approved','expired')
             AND x.effective_from BETWEEN least(rev.effective_from, _effective_from) AND greatest(rev.effective_from, _effective_from)) THEN
    RAISE EXCEPTION 'Another revised rate of this role starts in between. Change or cancel that one first.';
  END IF;

  -- Move the end of the rate immediately before this one.$n$);

-- 10. "Change employee" on a sheet keeps the old person's posting while they still have any attendance at the site.
SELECT pg_temp.patch('attendance_move_person', $o$ and a.candidate_id = _from and a.entry_date > _period_end);$o$, $n$ and a.candidate_id = _from);$n$);

-- 11. Exit pay: with no sheet saved yet, the period is the client's payroll window, not the calendar month.
SELECT pg_temp.patch('exit_pay_due', $o$     CROSS JOIN LATERAL (SELECT coalesce(max(s.period_start), date_trunc('month', l.d)::date) AS ps,
                                coalesce(max(s.period_end), (date_trunc('month', l.d) + interval '1 month - 1 day')::date) AS pe
                           FROM$o$, $n$     LEFT JOIN LATERAL (SELECT pw.window_start_day AS sd, pw.window_end_day AS ed FROM public.client_contracts cc JOIN public.payroll_windows pw ON pw.id = cc.payroll_window_id
                           WHERE cc.unit_id = a.unit_id AND cc.record_type = 'client' AND cc.status IN ('active','expired')
                           ORDER BY (cc.status = 'active') DESC, cc.start_date DESC, cc.created_at DESC LIMIT 1) w ON true
     CROSS JOIN LATERAL public.attendance_period_bounds(w.sd, w.ed, l.d) b
     CROSS JOIN LATERAL (SELECT coalesce(max(s.period_start), b.ps) AS ps, coalesce(max(s.period_end), b.pe) AS pe
                           FROM$n$);

-- 12. Bank file: someone first added by a correction is paid with the next payroll (as arrears), so never in this file too.
SELECT pg_temp.patch('_bank_file_payable', $o$and (rel.released_version is null or s.version >= rel.released_version)$o$, $n$and (rel.released_version is null or s.version >= rel.released_version)
             and (rel.candidate_id is not null or s.version = (select min(v.version) from payroll_run_snapshots v where v.payroll_run_id = s.payroll_run_id))$n$);

-- The same Aadhaar typed with spaces is still the same person.
SELECT pg_temp.patch(f, $o$x.aadhaar_number = d->>'aadhaar_number'$o$, $n$regexp_replace(coalesce(x.aadhaar_number,''),'\D','','g') = regexp_replace(d->>'aadhaar_number','\D','','g')$n$)
  FROM unnest(ARRAY['rec_send_to_hr_head','rec_onboard_do']) f;
