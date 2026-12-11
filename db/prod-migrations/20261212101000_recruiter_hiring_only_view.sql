-- Sanskruti (HR recruiter) sees hiring and people work only: no payroll, invoice, profit, compliance or
-- site attendance approvals. Employee-level Access Control rows (editable in Access Control), so the
-- HR role — HR Head, HR Manager — keeps its access.
WITH me AS (SELECT id FROM public.candidates WHERE full_name = 'Sanskruti Manoj Suryawanshi' AND role_key = 'hr'
              AND status IN ('active','approved') LIMIT 1),
rows(module_key, sub_module_key) AS (VALUES
  ('payroll',''),('payroll','submit'),('payroll','reopen'),('payroll','approve'),('payroll','process'),('payroll','finalise'),('payroll','amend'),
  ('invoice',''),('invoice','finalise'),('invoice','upload_tally'),('invoice','approve'),('invoice','process'),
  ('attendance',''),('attendance','all_units'),('attendance','amend'),('attendance','approve'),('attendance','mark'),
  ('attendance','reopen'),('attendance','submit'),('attendance','upload'),
  ('compliance',''),
  ('dashboard','w_readiness'),('dashboard','w_contract_portfolio'),('dashboard','w_payroll_coverage'),
  ('dashboard','w_invoice_coverage'),('dashboard','w_profitability'),('dashboard','w_att'),('dashboard','w_pay'),
  ('dashboard','w_inv2'),('dashboard','w_uan'),('dashboard','w_contract_designations'))
INSERT INTO public.access_overrides(scope_type, scope_id, module_key, sub_module_key, can_view, can_edit, can_delete, can_approve)
SELECT 'employee', me.id, r.module_key, r.sub_module_key, false, false, false, false FROM me, rows r
ON CONFLICT (scope_type, scope_id, COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid), module_key, sub_module_key)
DO UPDATE SET can_view = false, can_edit = false, can_delete = false, can_approve = false, updated_at = now();
