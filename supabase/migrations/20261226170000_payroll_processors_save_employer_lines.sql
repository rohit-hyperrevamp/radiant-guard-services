-- People allowed to process payroll could not finish it: save_payroll_posting_atomic (their own rights) also
-- writes the employer PF / ESIC lines, and only admins could write that table. Same rule as additions/deductions.
create policy "Payroll read employer contributions" on public.employer_contributions for select to authenticated
  using ((select public.current_user_can_process_payroll()));
create policy "Payroll write employer contributions" on public.employer_contributions for insert to authenticated
  with check ((select public.current_user_can_process_payroll()));
create policy "Payroll change employer contributions" on public.employer_contributions for update to authenticated
  using ((select public.current_user_can_process_payroll())) with check ((select public.current_user_can_process_payroll()));
create policy "Payroll remove employer contributions" on public.employer_contributions for delete to authenticated
  using ((select public.current_user_can_process_payroll()));
