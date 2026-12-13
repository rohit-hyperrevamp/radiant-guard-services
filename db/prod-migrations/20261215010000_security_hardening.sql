-- Security hardening from the 14-Dec role-by-role test (all findings reproduced inside rolled-back
-- transactions first). Each block closes one hole without changing who legitimately does what.

-- 1. Internal helpers callable by anyone (anon included): fill bank/Aadhaar/PAN into blank employee
--    fields, reject any approval, send notices to any user. They are only called by other
--    SECURITY DEFINER functions (which run as owner), so nobody needs to call them directly.
revoke execute on function public.apply_fpl_master_fill(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.approval_on_reject(public.approval_requests, text) from public, anon, authenticated;
revoke execute on function public.approval_notify(uuid, public.approval_requests, text, text) from public, anon, authenticated;
revoke execute on function public.approval_notify_step(public.approval_requests) from public, anon, authenticated;

-- 2. Signed-out callers could burn employee-ID / code sequence numbers. Codes are only drawn by
--    signed-in staff (inventory masters) and triggers.
revoke execute on function public.nextval(text) from public, anon;
grant execute on function public.nextval(text) to authenticated;

-- 3. Login identity: people with an old (rehire/inactive) record on the same mobile resolved to a
--    random row (LIMIT 1 without ORDER BY) — wrong role, wrong units. Prefer the active, enabled,
--    most recent record.
create or replace function public.current_user_candidate_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select c.id from public.candidates c
  where c.mobile = public.current_user_mobile()
  order by (c.status = 'active' and coalesce(c.is_enabled, true)) desc, (c.status = 'active') desc,
           coalesce(c.is_enabled, true) desc, c.updated_at desc nulls last, c.created_at desc nulls last
  limit 1;
$$;

create or replace function public.current_user_role_key()
returns text language sql stable security definer set search_path to 'public' as $$
  select c.role_key from auth.users u
  join public.candidates c on u.email = 'phone-' || c.mobile || '@radiantguard.local'
  where u.id = auth.uid()
  order by (c.status = 'active' and coalesce(c.is_enabled, true)) desc, (c.status = 'active') desc,
           coalesce(c.is_enabled, true) desc, c.updated_at desc nulls last, c.created_at desc nulls last
  limit 1;
$$;

do $$
declare def text;
begin
  def := pg_get_functiondef('public.current_user_unit_ids()'::regprocedure);
  def := replace(def,
    'WHERE mobile = public.current_user_mobile() LIMIT 1',
    'WHERE id = public.current_user_candidate_id() LIMIT 1');
  execute def;
end $$;

-- 4. Nobody but an admin may create a person with admin / super_admin access (the existing check
--    ran only on UPDATE, so a joiner could be created as super_admin and approved through).
create or replace function public.guard_candidate_privileged_insert()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.is_admin_user()
     or coalesce(public.current_user_role_key(), '') in ('super_admin', 'admin') then
    return new;
  end if;
  if new.role_key in ('super_admin', 'admin') then
    raise exception 'Only an admin can grant admin access' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists a0_candidates_privileged_insert on public.candidates;
create trigger a0_candidates_privileged_insert before insert on public.candidates
  for each row execute function public.guard_candidate_privileged_insert();

-- 5. Processed payslips change only through payroll processing (save_payroll_posting_atomic runs
--    under the caller's RLS and already requires current_user_can_process_payroll()).
drop policy if exists "Authenticated write payroll_run_snapshots" on public.payroll_run_snapshots;
drop policy if exists "Authenticated update payroll_run_snapshots" on public.payroll_run_snapshots;
drop policy if exists "Authenticated delete payroll_run_snapshots" on public.payroll_run_snapshots;
create policy "Payroll processors write payroll_run_snapshots" on public.payroll_run_snapshots
  for insert to authenticated with check ((select public.current_user_can_process_payroll()));
create policy "Payroll processors update payroll_run_snapshots" on public.payroll_run_snapshots
  for update to authenticated using ((select public.current_user_can_process_payroll()))
  with check ((select public.current_user_can_process_payroll()));
create policy "Payroll processors delete payroll_run_snapshots" on public.payroll_run_snapshots
  for delete to authenticated using ((select public.current_user_can_process_payroll()));

-- 6. Invoice extra charges (money on the client's invoice) need Invoice edit, and are audited.
drop policy if exists invoice_extra_charges_write on public.invoice_extra_charges;
create policy invoice_extra_charges_write on public.invoice_extra_charges
  for all to authenticated
  using ((select public.current_user_module_access('invoice', 'edit')))
  with check ((select public.current_user_module_access('invoice', 'edit')));
drop trigger if exists zz_audit on public.invoice_extra_charges;
create trigger zz_audit after insert or update or delete on public.invoice_extra_charges
  for each row execute function public.audit_row_change('Invoice');

-- 7. Staff salary structures: readable by back office (and the person), writable with Employees edit.
drop policy if exists "auth manage employee wages" on public.employee_wages;
create policy "employee wages read" on public.employee_wages for select to authenticated using (true);
create policy "employee wages write" on public.employee_wages for all to authenticated
  using ((select public.current_user_module_access('employees', 'edit')))
  with check ((select public.current_user_module_access('employees', 'edit')));
drop policy if exists staff_data_gate on public.employee_wages;
create policy staff_data_gate on public.employee_wages as restrictive for select to authenticated
  using ((candidate_id = (select public.current_user_candidate_id())) or (select public.current_user_is_backoffice()));

-- 8. Payroll / compliance master tables had "anyone signed in may write" policies: guards could
--    move payroll windows, delete PT/LWF slabs or flip designations to non-billable. Writes now
--    need a back-office person (restrictive), and each table gets the standard rbac_guard so an
--    Access Control "no Edit/Delete" row is honoured, as for every other master table.
do $$
declare
  t record;
begin
  for t in select * from (values
    ('addition_types', 'addition_type_manager'),
    ('attendance_codes', 'attendance_code_manager'),
    ('billing_day_bases', 'billing_type_manager'),
    ('billing_types', 'billing_type_manager'),
    ('company_document_templates', 'company_documents'),
    ('designations', 'designation_manager'),
    ('duties', 'duty_manager'),
    ('esic_branches', 'esic_branch_manager'),
    ('ex_services', 'ex_service_manager'),
    ('indian_states', 'org_settings'),
    ('pincode_ranges', 'org_settings'),
    ('labour_welfare_funds', 'lwf_manager'),
    ('languages', 'language_manager'),
    ('offboarding_reasons', 'offboarding_reason_manager'),
    ('payroll_day_bases', 'payroll_days_manager'),
    ('payroll_windows', 'payroll_manager'),
    ('policies', 'policy_manager'),
    ('professional_tax_slabs', 'professional_tax_manager'),
    ('service_types', 'service_type_manager')
  ) as v(tbl, sub)
  loop
    execute format('drop policy if exists backoffice_write_gate_ins on public.%I', t.tbl);
    execute format('drop policy if exists backoffice_write_gate_upd on public.%I', t.tbl);
    execute format('drop policy if exists backoffice_write_gate_del on public.%I', t.tbl);
    execute format('create policy backoffice_write_gate_ins on public.%I as restrictive for insert to authenticated with check ((select public.current_user_is_backoffice()))', t.tbl);
    execute format('create policy backoffice_write_gate_upd on public.%I as restrictive for update to authenticated using ((select public.current_user_is_backoffice())) with check ((select public.current_user_is_backoffice()))', t.tbl);
    execute format('create policy backoffice_write_gate_del on public.%I as restrictive for delete to authenticated using ((select public.current_user_is_backoffice()))', t.tbl);
    execute format('drop trigger if exists rbac_guard on public.%I', t.tbl);
    execute format('create trigger rbac_guard before insert or update or delete on public.%I for each row execute function public.enforce_rbac_table_permission(%L, %L)', t.tbl, 'control_center', t.sub);
  end loop;
end $$;

-- 9. Arrears must land on a real billing period (end on/after start).
do $$
declare def text;
begin
  def := pg_get_functiondef('public.arrears_add_to_invoice(uuid,date,date)'::regprocedure);
  if position('Pick a billing period' in def) = 0 then
    def := replace(def,
      'SELECT * INTO a FROM contract_rate_arrears WHERE id = _id FOR UPDATE;',
      'IF _period_start IS NULL OR _period_end IS NULL OR _period_end < _period_start THEN RAISE EXCEPTION ''Pick a billing period whose end is on or after its start''; END IF;
  SELECT * INTO a FROM contract_rate_arrears WHERE id = _id FOR UPDATE;');
    execute def;
  end if;
end $$;
