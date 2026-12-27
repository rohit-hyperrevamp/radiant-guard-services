-- The Compliance page showed finance and leadership only the employee share: employer contributions
-- were readable by payroll processors alone, while the same people already read the same amounts on
-- payslips (payroll_run_snapshots) and in deductions. Same readers now: Payroll or Invoice view.
-- No own-row access: an employee does not need the employer's cost.
drop policy if exists "Payroll view reads employer contributions" on public.employer_contributions;
create policy "Payroll view reads employer contributions" on public.employer_contributions
  for select to authenticated
  using ((select public.current_user_module_access('payroll','view')) or (select public.current_user_module_access('invoice','view')));
