-- Sales "Clients" tab (owner 15-Dec): Sales & Marketing users read every contract, its roles, billing + salary
-- structures, rate revisions, rate proofs and contract copies — READ ONLY. Access Control switch
-- sales_marketing::clients: an explicit row decides; no row = Sales & Marketing view.
create or replace function public.current_user_sales_sees_clients() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.current_user_explicit_permission('sales_marketing', 'clients', 'view'),
                  public.current_user_module_access('sales_marketing', 'view'), false);
$$;
revoke all on function public.current_user_sales_sees_clients() from public, anon;
grant execute on function public.current_user_sales_sees_clients() to authenticated;

create or replace function public.current_user_sees_all_contracts() returns boolean
language sql stable security definer set search_path to 'public' as $$
  SELECT public.is_admin_user()
      OR public.current_user_module_access('contracts', 'view')
      OR public.current_user_module_access('payroll', 'view')
      OR public.current_user_module_access('invoice', 'view')
      OR COALESCE(public.current_user_action_allowed('attendance', 'all_units', 'view'), false)
      OR public.current_user_sales_sees_clients();
$$;

drop policy if exists "contract copies read" on public.contract_copies;
create policy "contract copies read" on public.contract_copies for select to authenticated using (
  ((select public.current_user_module_access('contracts', 'view')) or (select public.current_user_sales_sees_clients()))
  and exists (select 1 from public.client_contracts cc where cc.id = contract_copies.contract_id));

drop policy if exists "structure proofs files read" on storage.objects;
create policy "structure proofs files read" on storage.objects for select to authenticated using (
  bucket_id = 'contract-copies' and name like 'structure-proofs/%'
  and (public.current_user_module_access('contracts', 'view') or public.current_user_sales_sees_clients()));
