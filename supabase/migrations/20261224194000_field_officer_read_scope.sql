-- Field officers hold Inventory edit for their own uniform stock; that must not open every employee's row
-- (Aadhaar, bank) to them. They keep their sites' people. Printed invoices are not theirs to read either;
-- the "invoice is final" lock they need comes from period_invoice_lock / final_invoice_units.
ALTER POLICY "Inventory managers read all candidates" ON public.candidates
USING ((SELECT public.current_user_is_inventory_manager()) AND coalesce((SELECT public.current_user_role_key()), '') <> 'field_officer');
CREATE POLICY final_invoices_not_field_officers ON public.final_invoices AS RESTRICTIVE FOR SELECT TO authenticated
USING (coalesce((SELECT public.current_user_role_key()), '') <> 'field_officer');
