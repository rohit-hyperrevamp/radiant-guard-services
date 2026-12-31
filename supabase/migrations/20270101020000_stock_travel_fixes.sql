-- Faults found in the 1-Jan review. Each edit changes one place inside an existing function and stops if that place moved.
CREATE FUNCTION pg_temp.patch(_fn text, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = _fn;
  IF (length(d) - length(replace(d, _old, ''))) / length(_old) <> 1 THEN RAISE EXCEPTION 'patch %: text found % times', _fn, (length(d) - length(replace(d, _old, ''))) / length(_old); END IF;
  EXECUTE replace(d, _old, _new);
END $p$;

-- 1. The same item and size on two rows of one hand-over was charged only once.
SELECT pg_temp.patch('create_issuance_deductions_on_ack', $o$    SELECT l.item_id, l.size_value, l.qty, i.name AS item_name,
           COALESCE(NULLIF(l.issue_price,0), NULLIF(i.standard_issue_price,0), NULLIF(ic.standard_cost,0), NULLIF(ic.last_purchase_price,0), 0) AS price
$o$, $n$    SELECT l.item_id, l.size_value, sum(l.qty) AS qty, i.name AS item_name,
           sum(l.qty * COALESCE(NULLIF(l.issue_price,0), NULLIF(i.standard_issue_price,0), NULLIF(ic.standard_cost,0), NULLIF(ic.last_purchase_price,0), 0))
             / NULLIF(sum(l.qty), 0) AS price
$n$);
SELECT pg_temp.patch('create_issuance_deductions_on_ack', $o$     WHERE l.issuance_id = NEW.id
     ORDER BY i.name, l.size_value$o$, $n$     WHERE l.issuance_id = NEW.id
     GROUP BY l.item_id, l.size_value, i.name
     ORDER BY i.name, l.size_value$n$);
SELECT pg_temp.patch('create_issuance_deductions_on_ack', $o$ || ' @ ₹' || unit_price || $o$, $n$ || ' @ ₹' || trim_scale(round(unit_price, 2)) || $n$);

-- 2. A stock correction at any place needs that place to be within the person's reach (the damaged shelf and officers were open).
SELECT pg_temp.patch('inv_adjust_stock', $o$  IF length(trim(coalesce(_p->>'reason', ''))) < 3$o$, $n$  IF lt NOT IN ('warehouse','branch') AND NOT public.inv_in_my_scope(lt, lid) THEN RAISE EXCEPTION 'You cannot adjust stock at this place'; END IF;
  IF length(trim(coalesce(_p->>'reason', ''))) < 3$n$);

-- 3. A uniform request that was only partly given says so, like stock transfers already do.
CREATE OR REPLACE FUNCTION public.inv_request_after_handover(_request_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r public.inv_requests; asked numeric; got numeric;
BEGIN
  SELECT * INTO r FROM public.inv_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND OR r.status IN ('fulfilled','cancelled','rejected') THEN RETURN; END IF;
  SELECT coalesce(sum(qty), 0) INTO asked FROM public.inv_request_lines WHERE request_id = r.id;
  SELECT coalesce(sum(l.qty), 0) INTO got FROM public.inv_issuances i JOIN public.inv_issuance_lines l ON l.issuance_id = i.id
   WHERE i.request_id = r.id AND i.kind = 'issue' AND i.status = 'completed';
  UPDATE public.inv_requests SET status = 'fulfilled', closed_at = now() WHERE id = r.id;
  PERFORM public.inv_request_event(r.id, 'fulfilled', r.holder_type, r.holder_id, 'Handed over with the guard''s code'
    || CASE WHEN got < asked THEN format(' (%s of %s)', trim_scale(got), trim_scale(asked)) ELSE '' END);
  IF got < asked THEN
    PERFORM public.inv_notify(public.inv_request_requester_users(r), 'own_uniform_request', 'Part of your request was given · ' || r.request_number,
      format('%s of %s pieces were given. Ask again for the rest.', trim_scale(got), trim_scale(asked)), '/admin/my-inventory', 'inv_request', r.id::text);
  END IF;
END $function$;

-- 4. Uniform money: branches with only transport cost were left out, so the branch list did not add up to the total.
SELECT pg_temp.patch('inv_money_summary', $o$jsonb_build_object('id', y.branch_id, 'name', coalesce(br.name, 'No branch'),
        'issue_value', round(y.iv, 2), 'cost', round(y.cv, 2), 'transport', round(coalesce(tr.amt, 0), 2),
        'margin', round(y.iv - y.cv - coalesce(tr.amt, 0), 2)) ORDER BY y.iv DESC)$o$, $n$jsonb_build_object('id', coalesce(y.branch_id, tr.branch_id), 'name', coalesce(br.name, 'No branch'),
        'issue_value', round(coalesce(y.iv, 0), 2), 'cost', round(coalesce(y.cv, 0), 2), 'transport', round(coalesce(tr.amt, 0), 2),
        'margin', round(coalesce(y.iv, 0) - coalesce(y.cv, 0) - coalesce(tr.amt, 0), 2)) ORDER BY coalesce(y.iv, 0) DESC, br.name)$n$);
SELECT pg_temp.patch('inv_money_summary', $o$             GROUP BY gb.branch_id) y
      LEFT JOIN public.branches br ON br.id = y.branch_id
      LEFT JOIN (SELECT e.branch_id, sum(e.amount) amt FROM public.inv_cost_entries e WHERE e.entry_date >= _from AND e.entry_date <= _to GROUP BY e.branch_id) tr
        ON tr.branch_id = y.branch_id)$o$, $n$             GROUP BY gb.branch_id) y
      FULL JOIN (SELECT e.branch_id, sum(e.amount) amt FROM public.inv_cost_entries e WHERE e.entry_date >= _from AND e.entry_date <= _to GROUP BY e.branch_id) tr
        ON coalesce(tr.branch_id, '00000000-0000-0000-0000-000000000000') = coalesce(y.branch_id, '00000000-0000-0000-0000-000000000000')
      LEFT JOIN public.branches br ON br.id = coalesce(y.branch_id, tr.branch_id))$n$);

-- 5. FASTag: an older toll added late, without a balance, no longer reduces a newer balance the bank already gave.
SELECT pg_temp.patch('transport_log_fastag_toll', $o$     WHEN bal IS NULL THEN greatest(coalesce(balance,0) - amt, 0)
     -- a toll entered late never replaces a newer balance
     WHEN EXISTS (SELECT 1 FROM fastag_transactions l WHERE l.fastag_id=tag AND l.id<>new_id AND l.happened_at > at AND l.balance_after IS NOT NULL) THEN balance
$o$, $n$     -- a toll entered late never changes a newer balance, whether it carries its own balance or not
     WHEN EXISTS (SELECT 1 FROM fastag_transactions l WHERE l.fastag_id=tag AND l.id<>new_id AND l.happened_at > at AND l.balance_after IS NOT NULL) THEN balance
     WHEN bal IS NULL THEN greatest(coalesce(balance,0) - amt, 0)
$n$);

-- 6. Field travel. A trip closed by the server (not by the officer's Stop) keeps accepting the points the phone sends
--    later, up to log out, the next trip or the end of that day, while the claim still waits.
ALTER TABLE public.fo_travel_trips ADD COLUMN IF NOT EXISTS server_closed boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.fo_travel_refresh_trip(_trip uuid, _close boolean, _at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE last_at timestamptz;
BEGIN
  SELECT max(recorded_at) INTO last_at FROM fo_travel_points WHERE trip_id = _trip;
  UPDATE fo_travel_trips SET
    tracked_km = public.fo_travel_track_km(_trip),
    point_count = (SELECT count(*) FROM fo_travel_points WHERE trip_id = _trip),
    status = CASE WHEN _close THEN 'ended' ELSE status END,
    server_closed = CASE WHEN _close AND status = 'active' THEN _at IS NULL ELSE server_closed END,
    ended_at = CASE WHEN _close AND status = 'active' THEN greatest(started_at, coalesce(_at, last_at, started_at))
                    WHEN server_closed AND last_at > ended_at THEN last_at ELSE ended_at END
  WHERE id = _trip AND kind = 'tracked';
END $function$;
CREATE OR REPLACE FUNCTION public.fo_travel_points_until(_trip fo_travel_trips)
 RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _trip.ended_at IS NULL THEN 'infinity'::timestamptz
    WHEN NOT _trip.server_closed THEN _trip.ended_at + interval '1 minute'
    ELSE greatest(_trip.ended_at + interval '1 minute', least(
      (_trip.travel_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata',
      (SELECT max(p.check_out_at) FROM self_attendance_punches p WHERE p.candidate_id = _trip.candidate_id AND p.punch_date = _trip.travel_date),
      (SELECT min(n.started_at) FROM fo_travel_trips n WHERE n.candidate_id = _trip.candidate_id AND n.travel_date = _trip.travel_date
         AND n.kind = 'tracked' AND n.id <> _trip.id AND n.started_at > _trip.started_at))) END;
$function$;
REVOKE ALL ON FUNCTION public.fo_travel_points_until(fo_travel_trips) FROM PUBLIC, anon, authenticated;
SELECT pg_temp.patch('fo_travel_store_points', $o$    AND (_trip.ended_at IS NULL OR x.t <= _trip.ended_at + interval '1 minute')$o$,
  $n$    AND x.t <= public.fo_travel_points_until(_trip)$n$);

-- 7. Stop always stops and keeps the route, even when the day's claim was decided meanwhile (that claim's money does not change).
SELECT pg_temp.patch('fo_travel_stop', $o$  IF NOT public.fo_travel_day_locked(me, t.travel_date) THEN
    PERFORM public.fo_travel_store_points(t, _points);
    PERFORM public.fo_travel_refresh_trip(t.id, true, now());
    IF EXISTS$o$, $n$  PERFORM public.fo_travel_store_points(t, _points);
  PERFORM public.fo_travel_refresh_trip(t.id, true, now());
  IF NOT public.fo_travel_day_locked(me, t.travel_date) THEN
    IF EXISTS$n$);
--    And the claim waits for a trip that is still running, so no kilometres are left out of it.
SELECT pg_temp.patch('transport_review_expenses', $o$  IF _action='approve' AND r.status='rejected' AND coalesce(r.receipt_photo_url,'') <> '' THEN$o$, $n$  IF _action IN ('approve','reject') AND tc.id IS NOT NULL AND r.status='submitted'
     AND EXISTS (SELECT 1 FROM fo_travel_trips ft WHERE ft.candidate_id=tc.candidate_id AND ft.travel_date=tc.travel_date AND ft.status='active') THEN
   -- In a bulk decision only this one waits; the others go through.
   CONTINUE WHEN cardinality(_ids) > 1;
   SELECT full_name INTO who FROM candidates WHERE id = r.submitted_by;
   RAISE EXCEPTION '% is still travelling (trip of %). Decide this claim after the trip has ended.', coalesce(who,'The officer'), to_char(tc.travel_date,'DD Mon');
  END IF;
  IF _action='approve' AND r.status='rejected' AND coalesce(r.receipt_photo_url,'') <> '' THEN$n$);

-- 8. Small guards against typing mistakes: no loan repayment dated in the future, no stock sent to a person who does not exist or has left.
SELECT pg_temp.patch('asset_record_loan_payment', $o$  IF _paid_on IS NULL THEN RAISE EXCEPTION 'Enter the payment date'; END IF;$o$, $n$  IF _paid_on IS NULL THEN RAISE EXCEPTION 'Enter the payment date'; END IF;
  IF _paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The payment date cannot be in the future'; END IF;$n$);
SELECT pg_temp.patch('inv_transfer_send', $o$  IF st = dt AND sid = did THEN$o$, $n$  IF dt IN ('field_officer','guard') AND NOT EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = did AND c.is_enabled) THEN
    RAISE EXCEPTION 'Choose a person who works with us now';
  END IF;
  IF st = dt AND sid = did THEN$n$);
