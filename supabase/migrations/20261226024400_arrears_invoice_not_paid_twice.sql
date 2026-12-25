-- An arrears invoice could be recorded as fully paid twice; only final invoices were checked. Same rule for both.
CREATE OR REPLACE FUNCTION public.invoice_payment_not_already_paid()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE total numeric; got numeric; closed boolean;
BEGIN
  IF NEW.final_invoice_id IS NOT NULL THEN
    SELECT f.total_value INTO total FROM public.final_invoices f WHERE f.id = NEW.final_invoice_id FOR UPDATE;
  ELSIF NEW.arrears_invoice_id IS NOT NULL THEN
    SELECT a.total INTO total FROM public.arrears_invoices a WHERE a.id = NEW.arrears_invoice_id FOR UPDATE;
  ELSE
    RETURN NEW;
  END IF;
  SELECT coalesce(sum(p.amount + p.tds), 0), coalesce(bool_or(p.closes_invoice), false) INTO got, closed
    FROM public.invoice_payments p
   WHERE p.final_invoice_id = NEW.final_invoice_id OR p.arrears_invoice_id = NEW.arrears_invoice_id;
  IF closed OR (coalesce(total, 0) > 0 AND got >= total - 1) THEN
    RAISE EXCEPTION 'This invoice is already fully paid. Remove the wrong payment first if you need to correct it.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
