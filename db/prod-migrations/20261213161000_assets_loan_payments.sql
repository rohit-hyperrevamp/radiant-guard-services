-- Loan repayments (13-Dec). Until now a loan's outstanding amount was a number
-- typed by hand with no record of what was paid. Each repayment is now a row;
-- recording one lowers the outstanding by its principal in the same transaction
-- (closing the loan at zero) and removing a wrong entry puts it back.
-- Both RPCs run as the caller, so RLS + rbac_guard (assets::loan_manager) decide.

CREATE TABLE IF NOT EXISTS public.property_loan_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id uuid NOT NULL REFERENCES public.property_loans(id) ON DELETE RESTRICT,
  paid_on date NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  principal numeric NOT NULL CHECK (principal >= 0),
  interest numeric NOT NULL DEFAULT 0 CHECK (interest >= 0),
  payment_mode text,
  reference text,
  notes text,
  outstanding_after numeric,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT property_loan_payments_split CHECK (principal + interest = amount)
);
CREATE INDEX IF NOT EXISTS property_loan_payments_loan_idx ON public.property_loan_payments (loan_id, paid_on DESC);

ALTER TABLE public.property_loan_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_loan_payments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.property_loan_payments TO authenticated;

DROP POLICY IF EXISTS "Loan payments read" ON public.property_loan_payments;
CREATE POLICY "Loan payments read" ON public.property_loan_payments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Loan payments write" ON public.property_loan_payments;
CREATE POLICY "Loan payments write" ON public.property_loan_payments FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Loan payments delete" ON public.property_loan_payments;
CREATE POLICY "Loan payments delete" ON public.property_loan_payments FOR DELETE TO authenticated USING (true);
DROP POLICY IF EXISTS assets_module_gate ON public.property_loan_payments;
CREATE POLICY assets_module_gate ON public.property_loan_payments AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')))
  WITH CHECK ((SELECT public.is_admin_user() OR public.current_user_module_access('assets','view')));
DROP POLICY IF EXISTS rbac_view_guard ON public.property_loan_payments;
CREATE POLICY rbac_view_guard ON public.property_loan_payments AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_view_allowed('assets','loan_manager')));

DROP POLICY IF EXISTS guard_absence_access_gate ON public.property_loan_payments;
CREATE POLICY guard_absence_access_gate ON public.property_loan_payments AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.guard_absence_access_allowed())) WITH CHECK ((SELECT public.guard_absence_access_allowed()));

DROP TRIGGER IF EXISTS rbac_guard ON public.property_loan_payments;
CREATE TRIGGER rbac_guard BEFORE INSERT OR DELETE OR UPDATE ON public.property_loan_payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_rbac_table_permission('assets', 'loan_manager');
DROP TRIGGER IF EXISTS zz_audit ON public.property_loan_payments;
CREATE TRIGGER zz_audit AFTER INSERT OR DELETE OR UPDATE ON public.property_loan_payments
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('Loan Manager');

-- A loan with repayments keeps its history: refuse delete with a plain message.
CREATE OR REPLACE FUNCTION public.property_loans_keep_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n int;
BEGIN
  SELECT count(*) INTO _n FROM public.property_loan_payments WHERE loan_id = OLD.id;
  IF _n > 0 THEN
    RAISE EXCEPTION 'This loan has % repayment(s) recorded. Switch it off or mark it closed instead.', _n USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS a0_property_loans_keep_history ON public.property_loans;
CREATE TRIGGER a0_property_loans_keep_history BEFORE DELETE ON public.property_loans
  FOR EACH ROW EXECUTE FUNCTION public.property_loans_keep_history();

-- Record a repayment. Principal defaults to amount − interest.
CREATE OR REPLACE FUNCTION public.asset_record_loan_payment(
  _loan_id uuid, _paid_on date, _amount numeric,
  _principal numeric DEFAULT NULL, _interest numeric DEFAULT NULL,
  _mode text DEFAULT NULL, _reference text DEFAULT NULL, _notes text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE _loan public.property_loans%ROWTYPE; _p numeric; _i numeric; _base numeric; _after numeric; _id uuid;
BEGIN
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Enter the amount paid'; END IF;
  IF _paid_on IS NULL THEN RAISE EXCEPTION 'Enter the payment date'; END IF;
  _i := round(coalesce(_interest, CASE WHEN _principal IS NULL THEN 0 ELSE _amount - _principal END), 2);
  _p := round(coalesce(_principal, _amount - _i), 2);
  IF _p < 0 OR _i < 0 OR _p + _i <> round(_amount, 2) THEN
    RAISE EXCEPTION 'Principal and interest must add up to the amount paid';
  END IF;
  SELECT * INTO _loan FROM public.property_loans WHERE id = _loan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loan not found'; END IF;
  _base := coalesce(_loan.outstanding_amount, _loan.sanctioned_amount);
  -- Never clip: a principal above the outstanding is a typing mistake, and clipping
  -- would make removing the entry later put back the wrong amount.
  IF _base IS NOT NULL AND _p > _base THEN
    RAISE EXCEPTION 'Principal % is more than the outstanding % on this loan', _p, _base;
  END IF;
  _after := CASE WHEN _base IS NULL THEN NULL ELSE round(_base - _p, 2) END;
  INSERT INTO public.property_loan_payments (loan_id, paid_on, amount, principal, interest, payment_mode, reference, notes, outstanding_after)
  VALUES (_loan_id, _paid_on, round(_amount, 2), _p, _i, nullif(trim(_mode), ''), nullif(trim(_reference), ''), nullif(trim(_notes), ''), _after)
  RETURNING id INTO _id;
  UPDATE public.property_loans
     SET outstanding_amount = _after,
         status = CASE WHEN _after = 0 THEN 'closed' ELSE status END
   WHERE id = _loan_id;
  RETURN jsonb_build_object('id', _id, 'outstanding', _after, 'closed', _after = 0);
END $$;
REVOKE ALL ON FUNCTION public.asset_record_loan_payment(uuid, date, numeric, numeric, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_record_loan_payment(uuid, date, numeric, numeric, numeric, text, text, text) TO authenticated;

-- Remove a wrongly entered repayment; its principal goes back on the loan.
CREATE OR REPLACE FUNCTION public.asset_delete_loan_payment(_payment_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE _pay public.property_loan_payments%ROWTYPE; _loan public.property_loans%ROWTYPE; _after numeric;
BEGIN
  SELECT * INTO _pay FROM public.property_loan_payments WHERE id = _payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Repayment not found'; END IF;
  SELECT * INTO _loan FROM public.property_loans WHERE id = _pay.loan_id FOR UPDATE;
  DELETE FROM public.property_loan_payments WHERE id = _payment_id;
  _after := CASE WHEN _loan.outstanding_amount IS NULL THEN NULL ELSE round(_loan.outstanding_amount + _pay.principal, 2) END;
  UPDATE public.property_loans
     SET outstanding_amount = _after,
         status = CASE WHEN status = 'closed' AND coalesce(_after, 0) > 0 THEN 'active' ELSE status END
   WHERE id = _pay.loan_id;
  RETURN jsonb_build_object('outstanding', _after);
END $$;
REVOKE ALL ON FUNCTION public.asset_delete_loan_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_delete_loan_payment(uuid) TO authenticated;
