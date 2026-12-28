-- "Weekly off (WO) is paid" per contract role, one switch for billing (invoice) and one for salary (payroll), off by default.
-- Dated with the rate like the other role settings: NULL on a rate = the role's own switch.
alter table public.contract_resources
  add column if not exists billing_wo_paid boolean not null default false,
  add column if not exists salary_wo_paid boolean not null default false;
alter table public.contract_rate_revisions
  add column if not exists billing_wo_paid boolean,
  add column if not exists salary_wo_paid boolean;

-- Change only the named pieces of functions that already exist; a piece that is not found exactly as often as expected stops the migration.
create function pg_temp.patch(_fn text, _from text, _to text, _times int default 1) returns void language plpgsql as $p$
declare src text; n int;
begin
  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.proname = _fn and p.pronamespace = 'public'::regnamespace;
  n := (length(src) - length(replace(src, _from, ''))) / length(_from);
  if n <> _times then raise exception '% : expected % of "%", found %', _fn, _times, left(_from, 60), n; end if;
  execute replace(src, _from, _to);
end $p$;

-- Bulk read of payroll / invoices / finance.
select pg_temp.patch('invoice_contract_resources', $a$'salary_structure', cr.salary_structure$a$,
  $a$'salary_structure', cr.salary_structure, 'billing_wo_paid', cr.billing_wo_paid, 'salary_wo_paid', cr.salary_wo_paid$a$);

-- A first revised rate: the old window keeps the switches it was billed and paid with.
select pg_temp.patch('approve_contract_rate_revision', 'ot_hourly_esic, ot_esi, round_off_final' || E'\n    )', 'ot_hourly_esic, ot_esi, round_off_final, billing_wo_paid, salary_wo_paid' || E'\n    )');
select pg_temp.patch('approve_contract_rate_revision', 'res.round_off_final' || E'\n    )', 'res.round_off_final, res.billing_wo_paid, res.salary_wo_paid' || E'\n    )');
-- Later revised rates: a rate that read the role's switch keeps that value when the new rate brings another one.
select pg_temp.patch('promote_due_contract_rates', '    UPDATE contract_resources SET' || E'\n', $a$    UPDATE contract_rate_revisions x SET billing_wo_paid = coalesce(x.billing_wo_paid, c.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, c.salary_wo_paid)
      FROM contract_resources c
     WHERE c.id = r.resource_id AND x.resource_id = c.id AND x.id <> r.id AND x.status IN ('approved', 'expired')
       AND (coalesce(r.billing_wo_paid, c.billing_wo_paid) <> c.billing_wo_paid OR coalesce(r.salary_wo_paid, c.salary_wo_paid) <> c.salary_wo_paid);
    UPDATE contract_resources SET
$a$);
select pg_temp.patch('promote_due_contract_rates', 'round_off_final = coalesce(r.round_off_final, round_off_final),',
  'round_off_final = coalesce(r.round_off_final, round_off_final), billing_wo_paid = coalesce(r.billing_wo_paid, billing_wo_paid), salary_wo_paid = coalesce(r.salary_wo_paid, salary_wo_paid),');

-- Editing an upcoming rate.
select pg_temp.patch('update_scheduled_contract_rate_revision', 'shift_hours = COALESCE((_payload->>''shift_hours'')::int, shift_hours),',
  'shift_hours = COALESCE((_payload->>''shift_hours'')::int, shift_hours),
    billing_wo_paid = COALESCE((_payload->>''billing_wo_paid'')::boolean, billing_wo_paid), salary_wo_paid = COALESCE((_payload->>''salary_wo_paid'')::boolean, salary_wo_paid),');

-- "From when does this change start?" (existing bills too, or from the next one).
select pg_temp.patch('contract_role_change_apply', $a$'ot_esi','round_off_final'];$a$, $a$'ot_esi','round_off_final','billing_wo_paid','salary_wo_paid'];$a$);
select pg_temp.patch('contract_role_change_apply', '    n := jsonb_populate_record(v, _patch);', $a$    -- Earlier rates that read the role's switch keep what they were billed and paid with.
    update contract_rate_revisions x set billing_wo_paid = coalesce(x.billing_wo_paid, r.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, r.salary_wo_paid)
     where (_patch ? 'billing_wo_paid' or _patch ? 'salary_wo_paid') and x.resource_id = r.id and x.id <> v.id and x.status in ('approved', 'expired');
    n := jsonb_populate_record(v, _patch);$a$);
select pg_temp.patch('contract_role_change_apply', 'round_off_final = n.round_off_final, updated_at', 'round_off_final = n.round_off_final, billing_wo_paid = n.billing_wo_paid, salary_wo_paid = n.salary_wo_paid, updated_at');
select pg_temp.patch('contract_role_change_apply', '    n := jsonb_populate_record(null::contract_rate_revisions,', $a$    update contract_rate_revisions x set billing_wo_paid = coalesce(x.billing_wo_paid, r.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, r.salary_wo_paid)
     where (_patch ? 'billing_wo_paid' or _patch ? 'salary_wo_paid') and x.resource_id = r.id and x.status in ('approved', 'expired');
    n := jsonb_populate_record(null::contract_rate_revisions,$a$);
select pg_temp.patch('contract_role_change_apply', 'ot_hourly_esic, ot_esi, round_off_final, created_by)', 'ot_hourly_esic, ot_esi, round_off_final, billing_wo_paid, salary_wo_paid, created_by)');
select pg_temp.patch('contract_role_change_apply', 'n.ot_esi, n.round_off_final, auth.uid())', 'n.ot_esi, n.round_off_final, n.billing_wo_paid, n.salary_wo_paid, auth.uid())');

-- A sales proposal's structure keeps its switches in the contract draft.
select pg_temp.patch('crm_build_contract_draft', 'invoice_day_rate_formula, salary_structure)', 'invoice_day_rate_formula, salary_structure, billing_wo_paid, salary_wo_paid)');
select pg_temp.patch('crm_build_contract_draft', $a$<> '{}'::jsonb THEN b->'salary_structure' END$a$, $a$<> '{}'::jsonb THEN b->'salary_structure' END,
          coalesce((b->>'billing_wo_paid')::boolean, false), coalesce((b->>'salary_wo_paid')::boolean, false)$a$);
select pg_temp.patch('crm_build_contract_draft', 'invoice_ed_label, invoice_day_rate_formula)' || E'\n        VALUES', 'invoice_ed_label, invoice_day_rate_formula, billing_wo_paid, salary_wo_paid)' || E'\n        VALUES');
select pg_temp.patch('crm_build_contract_draft', 'src.invoice_ed_label, src.invoice_day_rate_formula)', 'src.invoice_ed_label, src.invoice_day_rate_formula, src.billing_wo_paid, src.salary_wo_paid)');

-- The client portal shows the duties the client is billed.
select pg_temp.patch('client_portal_attendance', $a$       'public_holidays', coalesce($a$, $a$       'wo_roles', coalesce((select jsonb_agg(jsonb_build_object('designationId', r.designation_id, 'shift', coalesce(v.shift_hours, r.shift_hours),
              'from', coalesce(v.effective_from, date '0001-01-01'), 'to', coalesce(v.effective_to, date '9999-12-31'),
              'paid', coalesce(v.billing_wo_paid, r.billing_wo_paid)) order by r.sort_order, v.effective_from desc nulls last)
            from public.contract_resources r left join public.contract_rate_revisions v on v.resource_id = r.id and v.status in ('approved', 'expired')
            where r.contract_id = (select cc.id from public.client_contracts cc
              where cc.unit_id = _unit and cc.record_type = 'client' and cc.status = 'active'
                and cc.start_date <= _end and (cc.end_date is null or cc.end_date >= _start)
              order by cc.start_date desc limit 1)), '[]'::jsonb),
       'public_holidays', coalesce($a$);

-- A role saved without the start question (or from an old screen): the rate in force follows, never a month already billed or paid.
create or replace function public.contract_role_weekly_off_follows_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v contract_rate_revisions; info jsonb;
begin
  if auth.uid() is null then return null; end if;
  if (old.billing_wo_paid, old.salary_wo_paid) is not distinct from (new.billing_wo_paid, new.salary_wo_paid) then return null; end if;
  v := _role_rate_in_force(new.id);
  if v.id is null then return null; end if;
  -- Already on the rate (the start question put it there), or the rate has its own switches.
  if coalesce(v.billing_wo_paid, old.billing_wo_paid) = new.billing_wo_paid and coalesce(v.salary_wo_paid, old.salary_wo_paid) = new.salary_wo_paid then return null; end if;
  info := rate_change_closed_info(new.id, v.effective_from, null);
  if coalesce((info->>'closed')::boolean, false) then
    raise exception 'Not saved: this role is billed by its rate from %, and bills or payroll are already made with it. Refresh the page and save again; you will be asked from when the change starts.',
      to_char(v.effective_from, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  update contract_rate_revisions x set billing_wo_paid = coalesce(x.billing_wo_paid, old.billing_wo_paid), salary_wo_paid = coalesce(x.salary_wo_paid, old.salary_wo_paid)
   where x.resource_id = new.id and x.id <> v.id and x.status in ('approved', 'expired');
  update contract_rate_revisions set billing_wo_paid = new.billing_wo_paid, salary_wo_paid = new.salary_wo_paid, updated_at = now() where id = v.id;
  return null;
end $function$;
revoke all on function public.contract_role_weekly_off_follows_rate() from public, anon, authenticated;
drop trigger if exists zy_role_weekly_off_follows_rate on public.contract_resources;
create trigger zy_role_weekly_off_follows_rate after update of billing_wo_paid, salary_wo_paid on public.contract_resources
  for each row execute function public.contract_role_weekly_off_follows_rate();

-- The salary switch belongs to the salary structure: Access Control's "Salary structure" switch decides who may change it.
create or replace function public.enforce_salary_weekly_off_permission() returns trigger
language plpgsql set search_path to 'public' as $function$
declare before boolean := false;
begin
  if auth.uid() is null or new.salary_wo_paid is null then return new; end if;
  if tg_op = 'UPDATE' then before := old.salary_wo_paid; end if;
  if tg_table_name = 'contract_rate_revisions' and before is null or tg_table_name = 'contract_rate_revisions' and tg_op = 'INSERT' then
    select r.salary_wo_paid into before from contract_resources r where r.id = new.resource_id; end if;
  if new.salary_wo_paid is distinct from coalesce(before, false) and current_user_explicit_permission('contracts', 'salary_structure', 'edit') is false then
    raise exception 'SALARY_STRUCTURE: Access Control does not allow you to change the salary structure (Contracts › Salary structure).' using errcode = '42501';
  end if;
  return new;
end $function$;
drop trigger if exists a1_salary_weekly_off_permission on public.contract_resources;
create trigger a1_salary_weekly_off_permission before insert or update of salary_wo_paid on public.contract_resources
  for each row execute function public.enforce_salary_weekly_off_permission();
drop trigger if exists a1_salary_weekly_off_permission on public.contract_rate_revisions;
create trigger a1_salary_weekly_off_permission before insert or update of salary_wo_paid on public.contract_rate_revisions
  for each row execute function public.enforce_salary_weekly_off_permission();
notify pgrst, 'reload schema';
