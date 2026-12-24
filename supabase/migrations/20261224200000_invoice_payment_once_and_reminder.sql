-- 1. A payment cannot be recorded on an invoice that is already fully paid (double click, two people at once).
CREATE OR REPLACE FUNCTION public.invoice_payment_not_already_paid()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE total numeric; got numeric; closed boolean;
BEGIN
  IF NEW.final_invoice_id IS NOT NULL THEN
    SELECT f.total_value INTO total FROM public.final_invoices f WHERE f.id = NEW.final_invoice_id FOR UPDATE;
    SELECT coalesce(sum(p.amount + p.tds), 0), coalesce(bool_or(p.closes_invoice), false) INTO got, closed
      FROM public.invoice_payments p WHERE p.final_invoice_id = NEW.final_invoice_id;
    IF closed OR (coalesce(total, 0) > 0 AND got >= total - 1) THEN
      RAISE EXCEPTION 'This invoice is already fully paid. Remove the wrong payment first if you need to correct it.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a1_invoice_payment_not_already_paid ON public.invoice_payments;
CREATE TRIGGER a1_invoice_payment_not_already_paid BEFORE INSERT ON public.invoice_payments
FOR EACH ROW EXECUTE FUNCTION public.invoice_payment_not_already_paid();
REVOKE ALL ON FUNCTION public.invoice_payment_not_already_paid() FROM PUBLIC, anon, authenticated;

-- 2. Every Monday one summary to the people who approve invoices (finance + leadership): money and real invoices still pending.
CREATE OR REPLACE FUNCTION public.send_invoice_pending_reminder()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE unpaid integer; due numeric; copies integer; n integer;
BEGIN
  WITH live AS (
    SELECT f.id, coalesce(f.total_value, 0) AS total, coalesce(f.part_key, 'main') AS part FROM public.final_invoices f
     WHERE EXISTS (SELECT 1 FROM public.final_invoice_units u WHERE u.final_invoice_id = f.id)),
  paid AS (
    SELECT p.final_invoice_id AS id, sum(p.amount + p.tds) AS got, bool_or(p.closes_invoice) AS closed
      FROM public.invoice_payments p WHERE p.final_invoice_id IS NOT NULL GROUP BY 1),
  st AS (
    SELECT l.*, l.total - coalesce(p.got, 0) AS bal, coalesce(p.closed, false) OR (l.total > 0 AND coalesce(p.got, 0) >= l.total - 1) AS done
      FROM live l LEFT JOIN paid p USING (id))
  SELECT count(*) FILTER (WHERE NOT done), coalesce(sum(bal) FILTER (WHERE NOT done), 0),
         count(*) FILTER (WHERE part = 'main' AND EXISTS (
           SELECT 1 FROM public.final_invoice_units u WHERE u.final_invoice_id = st.id AND NOT EXISTS (
             SELECT 1 FROM public.attendance_sheets s WHERE s.unit_id = u.unit_id AND s.period_start = u.period_start
                AND s.period_end = u.period_end AND coalesce(s.tally_invoice_path, '') <> '')))
    INTO unpaid, due, copies FROM st;
  IF unpaid = 0 AND copies = 0 THEN RETURN 0; END IF;
  INSERT INTO public.notifications (user_id, type, title, message, link, entity_type, entity_id)
  SELECT DISTINCT a.user_id, 'invoice_pending_weekly', 'Invoices still pending',
         unpaid || ' invoices are waiting for payment (₹' || to_char(due, 'FM99,99,99,99,990.00') || ') and ' || copies || ' have no real invoice attached.',
         '/admin/dashboard', 'invoice', to_char(now() AT TIME ZONE 'Asia/Kolkata', 'IYYY-IW')
    FROM public.get_user_ids_with_approve('invoice') a
   WHERE NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = a.user_id AND x.type = 'invoice_pending_weekly'
                       AND x.entity_id = to_char(now() AT TIME ZONE 'Asia/Kolkata', 'IYYY-IW'));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.send_invoice_pending_reminder() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('invoice-pending-weekly', '30 4 * * 1', 'SELECT public.send_invoice_pending_reminder();');
