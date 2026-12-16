-- Salary picks up what billing has and salary lacks (owner 17-Dec, L&T first): contract switch
-- client_contracts.salary_fill_from_billing. When on, every save of a role (contract_resources) or of a rate
-- revision adds to salary_structure.employer_contributions each billing earning and each billing employer
-- contribution whose pay item is in NEITHER the salary gross NOR the salary contributions. Items are matched by
-- what they are (`_pay_item_head`: bonus/exgratia, gratuity, P.D. leave, leave with wages, paid holiday, uniform,
-- washing, admin charges, levy, EPF/EPF admin/ESIC/LWF, additional 4 hours, HRA…), not by exact name or %, so a
-- salary "Bonus / Exgratia 8.33% … Exact" earning covers a billing "Bonus 8.33%" contribution.
-- Billing add-ons (reliever, management fee / service charges) keep their own slot and are never copied; statutory
-- employer shares (ER ESIC / EPF) are copied only when the salary deducts the employee's share.
-- Off = nothing happens. Copied lines carry "fromBilling": true and keep their formula (evaluated on the salary).

alter table public.client_contracts add column if not exists salary_fill_from_billing boolean not null default false;
comment on column public.client_contracts.salary_fill_from_billing is 'Billing earnings/contributions missing from the salary structure are added to salary employer contributions on save.';

create or replace function public._pay_item_head(_name text) returns text language sql immutable as $$
  with n as (select lower(regexp_replace(coalesce(_name,''), '\([^)]*\)', ' ', 'g')) s)
  select case
    when s ~ 'reliev' then 'reliever'
    when s ~ '(management|mgmt)\s*fee|service\s*charge|agency\s*(fee|charge)' then 'mgmtfee'
    when s ~ '(e?pf)\s*admin|admin\s*(charges?)?\s*(on\s*)?e?pf' then 'pfadmin'
    when s ~ 'edli' then 'edli'
    when s ~ '\m(er|ee|employer|employee)?\s*e?pf\M|provident' then 'pf'
    when s ~ 'esi' then 'esi'
    when s ~ 'lwf|welfare\s*fund' then 'lwf'
    when s ~ 'professional\s*tax|\mpt\M' then 'pt'
    when s ~ 'bonus|ex-?\s*gratia' then 'bonus'
    when s ~ 'gratuity' then 'gratuity'
    when s ~ 'p\.?\s*d\.?\s*leave' then 'pdleave'
    when s ~ 'leave\s*with\s*wages|\mlww\M|leave\s*pay|leave\s*encash|\mleave\M' then 'leave'
    when s ~ '(paid|national|public)\s*holiday' then 'holiday'
    when s ~ 'uniform' then 'uniform'
    when s ~ 'washing|\mwa\M' then 'washing'
    when s ~ 'levy|board' then 'levy'
    when s ~ 'admin' then 'admin'
    when s ~ 'additional\s*0?4\s*h' then 'add4h'
    when s ~ '\mhra\M|house\s*rent' then 'hra'
    when s ~ 'conveyance|\mconv' then 'conveyance'
    when s ~ '\mcca\M|city\s*comp' then 'cca'
    when s ~ 'special|\mspl\M' then 'special'
    when s ~ 'education' then 'education'
    when s ~ 'skill' then 'skill'
    when s ~ '\mlta\M|leave\s*travel' then 'lta'
    when s ~ '\mbasic\M' then 'basic'
    when s ~ '\m(v?da|dearness)\M' then 'da'
    else regexp_replace(s, '[^a-z]+', '', 'g') end
  from n
$$;

create or replace function public.salary_fill_from_billing_lines(_components jsonb, _benefits jsonb, _employer jsonb, _salary jsonb)
returns jsonb language plpgsql immutable as $$
declare
  have text[]; ded text[]; line jsonb; h text; add jsonb := '[]'::jsonb; is_earning boolean; out jsonb;
begin
  if _salary is null or _salary = '{}'::jsonb or jsonb_typeof(_salary) <> 'object' then return _salary; end if;
  select coalesce(array_agg(distinct _pay_item_head(e->>'name')), '{}') into have
    from jsonb_array_elements(coalesce(_salary->'components','[]') || coalesce(_salary->'benefits','[]') || coalesce(_salary->'employer_contributions','[]')) e;
  select coalesce(array_agg(distinct _pay_item_head(e->>'name')), '{}') into ded
    from jsonb_array_elements(coalesce(_salary->'deductions','[]')) e;
  for line, is_earning in
    select e, true from jsonb_array_elements(coalesce(_components,'[]') || coalesce(_benefits,'[]')) e
    union all select e, false from jsonb_array_elements(coalesce(_employer,'[]')) e
  loop
    h := _pay_item_head(line->>'name');
    if h in ('reliever','mgmtfee','') or line->>'billingAddOn' = 'false' and h in ('reliever','mgmtfee') then continue; end if;
    if h = any(have) then continue; end if;
    -- Statutory employer shares follow the employee's own eligibility: ER ESIC only when the salary deducts EE ESIC,
    -- ER EPF / EPF admin / EDLI only when it deducts EE EPF (e.g. Armed Guards above the ESIC limit bill ESIC but owe none).
    if h = 'esi' and not ('esi' = any(ded)) then continue; end if;
    if h in ('pf','pfadmin','edli') and not ('pf' = any(ded)) then continue; end if;
    have := have || h;
    if is_earning then
      line := jsonb_build_object(
        'costComponentId', coalesce(line->>'costComponentId', line->>'allowanceId'),
        'name', line->>'name', 'amount', coalesce((line->>'amount')::numeric, 0), 'state', 'N/A',
        'calcType', case when coalesce(line->>'formulaExpression','') <> '' then 'percentage' else 'fixed' end,
        'percentage', 0, 'baseComponents', '[]'::jsonb, 'capAmount', null, 'capFlatAmount', null,
        'deductionCalcType', 'earned_salary', 'fixedCalcMethod', 'flat',
        'formulaMode', line->'formulaMode', 'formulaExpression', line->'formulaExpression', 'formulaVersion', line->'formulaVersion',
        'roundOff', coalesce(line->'roundOff','false'::jsonb), 'contractOverride', coalesce(line->>'formulaExpression','') = '');
    end if;
    -- A formula on the billing base (total_ctc / billing_rate) has no meaning on salary: keep its amount.
    if coalesce(line->>'formulaExpression','') ~* '(^|[^a-z0-9])(total_?ctc|ctc|billing_?rate)([^a-z0-9]|$)' then
      line := line || jsonb_build_object('formulaMode', null, 'formulaExpression', null, 'calcType', 'fixed', 'contractOverride', true);
    end if;
    add := add || jsonb_build_array(line || jsonb_build_object('fromBilling', true));
  end loop;
  if jsonb_array_length(add) = 0 then return _salary; end if;
  out := jsonb_set(_salary, '{employer_contributions}', coalesce(_salary->'employer_contributions','[]'::jsonb) || add, true);
  return out;
end $$;

create or replace function public.salary_fill_from_billing_trigger() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_on boolean;
begin
  select k.salary_fill_from_billing into v_on from client_contracts k where k.id = new.contract_id;
  if not coalesce(v_on, false) then return new; end if;
  new.salary_structure := salary_fill_from_billing_lines(new.components, new.benefits, new.employer_contributions, new.salary_structure);
  return new;
end $$;

-- "ab": after keep-on-null, default-copy and the salary permission check (an automatic addition needs no salary right).
drop trigger if exists ab_salary_fill_from_billing on public.contract_resources;
create trigger ab_salary_fill_from_billing before insert or update of components, benefits, employer_contributions, salary_structure
  on public.contract_resources for each row execute function public.salary_fill_from_billing_trigger();
drop trigger if exists ab_salary_fill_from_billing on public.contract_rate_revisions;
create trigger ab_salary_fill_from_billing before insert or update of components, benefits, employer_contributions, salary_structure
  on public.contract_rate_revisions for each row execute function public.salary_fill_from_billing_trigger();

revoke execute on function public.salary_fill_from_billing_trigger() from public, anon, authenticated;
grant execute on function public._pay_item_head(text) to authenticated;
grant execute on function public.salary_fill_from_billing_lines(jsonb, jsonb, jsonb, jsonb) to authenticated;
