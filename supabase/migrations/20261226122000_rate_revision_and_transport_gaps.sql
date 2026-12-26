-- Faults found by the 26-Dec journey tests (rate revision and transport). No saved record is changed here.

-- ── Rate revision ───────────────────────────────────────────────────────────────────────────────
-- What the client saw is what leadership approves.
ALTER TABLE public.crm_rate_revisions ADD COLUMN IF NOT EXISTS sent_rates text;

CREATE OR REPLACE FUNCTION public._crm_rr_rates(_contract uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT md5(coalesce(string_agg((to_jsonb(n) - 'updated_at')::text, '|' ORDER BY n.id), '')) FROM public.contract_rate_revisions n
   WHERE n.contract_id = _contract AND n.status = 'new_rate';
$$;
REVOKE ALL ON FUNCTION public._crm_rr_rates(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_rate_revision_checks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.client_contracts; v record; info jsonb; starts date; present date;
BEGIN
  IF NEW.status NOT IN ('sent', 'accepted', 'submitted') OR (NEW.status = OLD.status AND NEW.status <> 'sent') THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.client_contracts WHERE id = NEW.contract_id;
  IF NEW.effective_from < c.start_date OR NEW.effective_from > c.end_date THEN
    RAISE EXCEPTION 'The start date % is outside the contract (% to %)', to_char(NEW.effective_from, 'DD Mon YYYY'), to_char(c.start_date, 'DD Mon YYYY'), to_char(c.end_date, 'DD Mon YYYY');
  END IF;
  IF NEW.status = 'sent' THEN NEW.sent_rates := public._crm_rr_rates(NEW.contract_id); END IF;
  IF NEW.status = 'accepted' AND NEW.sent_rates IS DISTINCT FROM public._crm_rr_rates(NEW.contract_id) AND NEW.sent_rates IS NOT NULL THEN
    RAISE EXCEPTION 'The rates were changed after they were sent. Send them to the client again first.';
  END IF;
  IF NEW.status = 'submitted' THEN
    FOR v IN SELECT resource_id FROM public.contract_rate_revisions WHERE contract_id = NEW.contract_id AND status = 'new_rate' LOOP
      info := public.rate_change_closed_info(v.resource_id, NEW.effective_from, coalesce(c.end_date, date '2099-12-31'));
      starts := CASE WHEN (info ->> 'closed')::boolean THEN (info ->> 'first_open')::date ELSE NEW.effective_from END;
      SELECT max(effective_from) INTO present FROM public.contract_rate_revisions WHERE resource_id = v.resource_id AND status = 'approved';
      IF starts <= c.end_date AND present >= starts THEN
        RAISE EXCEPTION 'The present rate starts on %. Leadership can only approve a new rate that starts after that day.', to_char(present, 'DD Mon YYYY');
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_crm_rate_revision_checks ON public.crm_rate_revisions;
CREATE TRIGGER a0_crm_rate_revision_checks BEFORE UPDATE OF status ON public.crm_rate_revisions FOR EACH ROW EXECUTE FUNCTION public.crm_rate_revision_checks();

-- Accepted by the client or waiting for leadership: the drafted rates stand still.
CREATE OR REPLACE FUNCTION public.rate_revision_draft_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE at text;
BEGIN
  IF auth.uid() IS NULL OR coalesce(current_setting('app.rate_change_request', true), '') = 'on' THEN RETURN coalesce(NEW, OLD); END IF;
  IF NOT ((TG_OP <> 'INSERT' AND OLD.status = 'new_rate') OR (TG_OP <> 'DELETE' AND NEW.status = 'new_rate')) THEN RETURN coalesce(NEW, OLD); END IF;
  SELECT status INTO at FROM public.crm_rate_revisions WHERE contract_id = coalesce(NEW.contract_id, OLD.contract_id) AND status IN ('accepted', 'submitted') LIMIT 1;
  IF at = 'submitted' THEN RAISE EXCEPTION 'These rates are with leadership for approval. Withdraw the request to change them.'; END IF;
  IF at = 'accepted' AND NOT (TG_OP = 'UPDATE' AND NEW.status = 'discarded') THEN
    RAISE EXCEPTION 'The client accepted these rates. Send them to leadership, or cancel this revision and start again.'; END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS a00_rate_revision_draft_lock ON public.contract_rate_revisions;
CREATE TRIGGER a00_rate_revision_draft_lock BEFORE INSERT OR UPDATE OR DELETE ON public.contract_rate_revisions FOR EACH ROW EXECUTE FUNCTION public.rate_revision_draft_lock();

-- Deleting the "Arrears" addition gives the staff arrears back to "pending" (as the invoice side already does).
CREATE OR REPLACE FUNCTION public.addition_release_pay_arrears() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.employee_pay_arrears SET status = 'pending', addition_id = NULL, added_period_start = NULL, added_period_end = NULL,
    paid_note = '', paid_by = NULL, paid_at = NULL WHERE addition_id = OLD.id AND status = 'added';
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_release_pay_arrears ON public.additions;
CREATE TRIGGER a0_release_pay_arrears BEFORE DELETE ON public.additions FOR EACH ROW EXECUTE FUNCTION public.addition_release_pay_arrears();

-- ── Transport ───────────────────────────────────────────────────────────────────────────────────
-- Direct API writes: decisions only through transport_review_expenses; a driver's own claim is never rewritten.
CREATE OR REPLACE FUNCTION public.vehicle_expense_direct_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF; -- our own functions
  IF NEW.amount < 0 THEN RAISE EXCEPTION 'The amount cannot be less than zero'; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
      OR (OLD.submitted_by IS NOT NULL AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.receipt_photo_url IS DISTINCT FROM OLD.receipt_photo_url OR NEW.payment_mode IS DISTINCT FROM OLD.payment_mode))) THEN
    RAISE EXCEPTION 'Use Approve, Reject or Paid back. A claim sent by a person cannot be rewritten.' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a1_vehicle_expense_direct_guard ON public.vehicle_fuel_entries;
CREATE TRIGGER a1_vehicle_expense_direct_guard BEFORE INSERT OR UPDATE ON public.vehicle_fuel_entries FOR EACH ROW EXECUTE FUNCTION public.vehicle_expense_direct_guard();

-- Small changes inside existing functions. Stops with an error if a function is not as expected.
DO $do$
DECLARE d text; n text; x record;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('public.arrears_remove_from_invoice(uuid)', $a$  IF a.status = 'added' THEN$a$,
     $b$  IF a.status = 'separate' THEN RAISE EXCEPTION 'These arrears are on their own invoice. Cancel that invoice first.'; END IF;
  IF a.status = 'added' THEN$b$),
    ('public.pay_arrears_mark_paid(uuid[],date,text)', $a$  RETURN n;$a$,
     $b$  IF n = 0 THEN RAISE EXCEPTION 'Nothing was marked. These arrears are already paid or on the next payroll. Reload the page.'; END IF;
  RETURN n;$b$),
    ('public.crm_rate_revision_refused(public.approval_requests,text)', $a$'Leadership sent the revised rates back'$a$,
     $b$CASE WHEN _req.status = 'cancelled' THEN 'Request withdrawn' ELSE 'Leadership sent the revised rates back' END$b$),
    ('public.transport_review_expenses(uuid[],text,text,date,text,text)', $a$  IF _action='approve' AND r.status IN ('submitted','rejected') THEN
   UPDATE$a$, $b$  IF _action='approve' AND r.status='rejected' AND coalesce(r.receipt_photo_url,'') <> '' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(r.receipt_photo_url, 0));
   IF EXISTS (SELECT 1 FROM vehicle_fuel_entries e2 WHERE e2.id<>r.id AND e2.receipt_photo_url=r.receipt_photo_url AND lower(e2.status)<>'rejected') THEN
    RAISE EXCEPTION 'This bill was sent again and is already on another expense'; END IF;
  END IF;
  IF _action='approve' AND r.status IN ('submitted','rejected') THEN
   UPDATE$b$),
    ('public.transport_review_expenses(uuid[],text,text,date,text,text)', $a$ FOR r IN SELECT e.*, v.vehicle_number$a$,
     $b$ IF _action='reimburse' AND _paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The paid back date cannot be in the future'; END IF;
 FOR r IN SELECT e.*, v.vehicle_number$b$),
    ('public.transport_submit_expense(jsonb)', $a$amt <= 0 OR$a$, $b$round(amt, 2) <= 0 OR$b$),
    ('public.transport_log_fastag_toll(jsonb)', $a$ IF trip IS NOT NULL$a$,
     $b$ IF shot <> '' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(shot, 0));
  IF EXISTS (SELECT 1 FROM fastag_transactions s1 WHERE s1.screenshot_path = shot) THEN RAISE EXCEPTION 'This toll message is already added'; END IF;
 END IF;
 IF trip IS NOT NULL$b$),
    ('public.driver_trips_check_free()', $a$ SELECT t.id, t.driver_id, t.vehicle_id, t.to_location INTO clash$a$,
     $b$ PERFORM pg_advisory_xact_lock(hashtextextended('driver_trips:' || NEW.trip_date::text, 0)); -- two people booking at the same moment
 SELECT t.id, t.driver_id, t.vehicle_id, t.to_location INTO clash$b$),
    ('public.transport_log_fastag_toll(jsonb)', $a$ IF at > now()$a$,
     $b$ IF bal < 0 THEN RAISE EXCEPTION 'The balance cannot be less than zero'; END IF;
 IF at > now()$b$),
    ('public.transport_log_fastag_toll(jsonb)', $a$UPDATE vehicle_fastags SET balance = coalesce(bal, greatest(coalesce(balance,0) - amt, 0)) WHERE id=tag;$a$,
     $b$UPDATE vehicle_fastags SET balance = CASE
     WHEN bal IS NULL THEN greatest(coalesce(balance,0) - amt, 0)
     -- a toll entered late never replaces a newer balance
     WHEN EXISTS (SELECT 1 FROM fastag_transactions l WHERE l.fastag_id=tag AND l.id<>new_id AND l.happened_at > at AND l.balance_after IS NOT NULL) THEN balance
     ELSE bal END WHERE id=tag;$b$),
    ('public.transport_request_fastag_recharge(uuid,numeric,text)', $a$ SELECT id INTO new_id FROM fastag_recharge_requests$a$,
     $b$ PERFORM pg_advisory_xact_lock(hashtextextended('fastag_recharge:' || _vehicle::text, 0));
 SELECT id INTO new_id FROM fastag_recharge_requests$b$),
    ('public.transport_notify(uuid,text,text,text,text,text,text)', $a$ IF _user IS NULL THEN RETURN; END IF;$a$,
     $b$ IF _user IS NULL OR _user = auth.uid() THEN RETURN; END IF; -- never a notice about your own action$b$),
    ('public.dashboard_extra_counts(date,date)', $a$(select count(*) from vehicles)$a$, $b$(select count(*) from vehicles where enabled is not false)$b$),
    ('public.dashboard_extra_counts(date,date)', $a$from vehicle_fuel_entries
                            where $a$, $b$from vehicle_fuel_entries
                            where public.current_user_module_access('vehicles','view') and lower(coalesce(status,'')) <> 'rejected' and $b$),
    ('public.dashboard_counts(date,date,date,date)', $a$from vehicle_fuel_entries
      where $a$, $b$from vehicle_fuel_entries
      where lower(coalesce(status,'')) <> 'rejected' and $b$)
  ) AS t(fn, old, new) LOOP
    SELECT pg_get_functiondef(x.fn::regprocedure) INTO d;
    IF position(x.new IN d) > 0 THEN CONTINUE; END IF;
    n := replace(d, x.old, x.new);
    IF n = d THEN RAISE EXCEPTION '% is not as expected', x.fn; END IF;
    EXECUTE n;
  END LOOP;
END $do$;
