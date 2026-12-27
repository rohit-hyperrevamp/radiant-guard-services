-- "Salary picks up what billing has" added an item again when the salary already paid it under another
-- name ("Conv Allow" in billing, "CCA" in salary: CLI4809), and put back a line a person had removed.
-- Now: 1) a billing item is the salary's own item when the names mean the same (short forms, initials,
-- cut words) or a leftover salary earning has exactly the same amount; 2) an item someone removes from the
-- salary stays removed (salary_structure.removed_from_billing); 3) the removal also reaches the dated rate
-- in force, which payroll and invoices read. Client bills and guards' pay never change by this.

create or replace function public._pay_item_head(_name text)
returns text language sql immutable as $function$
  with n as (select regexp_replace(lower(regexp_replace(coalesce(_name,''), '\([^)]*\)', ' ', 'g')), '\m([a-z])\.(?=[a-z])', '\1', 'g') s)
  select case
    when s ~ 'reliev|releav' then 'reliever'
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
    when s ~ 'leave\s*with\s*wages|\mlww\M|leave\s*pay|leave\s*encash|\mleaves?\M' then 'leave'
    when s ~ '(paid|national|public)\s*holiday' then 'holiday'
    when s ~ 'uniform|uniorm|unifform' then 'uniform'
    when s ~ 'washing|\mwa\M' then 'washing'
    when s ~ 'levy|board' then 'levy'
    when s ~ 'admin' then 'admin'
    when s ~ 'additional\s*0?4\s*h' then 'add4h'
    when s ~ '\mhra\M|house\s*rent' then 'hra'
    when s ~ 'conveyance|\mconv' then 'conveyance'
    when s ~ '\mcca\M|city\s*comp' then 'cca'
    when s ~ 'special|\mspl\M' then 'special'
    when s ~ '\medu' then 'education'
    when s ~ 'skill?\M' then 'skill'
    when s ~ '\mlta\M|leave\s*travel' then 'lta'
    when s ~ '\mbasic\M' then 'basic'
    when s ~ '\m(v?da|dearness)\M' then 'da'
    else regexp_replace(s, '[^a-z]+', '', 'g') end
  from n
$function$;

-- Do two names of an allowance mean the same item? Heads, one travel family, initials ("OA" = Other
-- Allowance) and words cut short ("Conv Allow" = Conveyance Allowance).
create or replace function public._pay_item_same_name(_a text, _b text)
returns boolean language plpgsql immutable as $function$
declare
  ha text := _pay_item_head(_a); hb text := _pay_item_head(_b);
  travel constant text[] := array['cca','conveyance','transportallowance','transportationallowance','travelallowance','travellingallowance','travelingallowance'];
  wa text[]; wb text[]; i int; ini text;
begin
  if ha = hb then return ha <> ''; end if;
  if ha = any(travel) and hb = any(travel) then return true; end if;
  wa := regexp_split_to_array(btrim(regexp_replace(lower(regexp_replace(coalesce(_a,''), '\([^)]*\)', ' ', 'g')), '[^a-z]+', ' ', 'g')), ' ');
  wb := regexp_split_to_array(btrim(regexp_replace(lower(regexp_replace(coalesce(_b,''), '\([^)]*\)', ' ', 'g')), '[^a-z]+', ' ', 'g')), ' ');
  if cardinality(wa) = 1 and cardinality(wb) > 1 then
    select string_agg(left(w, 1), '' order by o) into ini from unnest(wb) with ordinality t(w, o);
    return length(wa[1]) >= 2 and wa[1] = ini;
  elsif cardinality(wb) = 1 and cardinality(wa) > 1 then
    select string_agg(left(w, 1), '' order by o) into ini from unnest(wa) with ordinality t(w, o);
    return length(wb[1]) >= 2 and wb[1] = ini;
  end if;
  if cardinality(wa) <> cardinality(wb) then return false; end if;
  for i in 1..cardinality(wa) loop
    if least(length(wa[i]), length(wb[i])) < 3 or not (starts_with(wa[i], wb[i]) or starts_with(wb[i], wa[i])) then return false; end if;
  end loop;
  return true;
end $function$;

create or replace function public.salary_fill_from_billing_lines(_components jsonb, _benefits jsonb, _employer jsonb, _salary jsonb)
returns jsonb language plpgsql immutable as $function$
declare
  have text[]; ded text[]; billing_heads text[]; removed text[]; spare jsonb; hit int;
  line jsonb; h text; add jsonb := '[]'::jsonb; is_earning boolean; out jsonb;
  -- Statutory and yearly items are known by name; an equal amount there is a coincidence.
  named constant text[] := array['pf','pfadmin','edli','esi','lwf','pt','bonus','gratuity','leave','pdleave','holiday','levy','admin','basic','da','reliever','mgmtfee'];
begin
  if _salary is null or _salary = '{}'::jsonb or jsonb_typeof(_salary) <> 'object' then return _salary; end if;
  select coalesce(array_agg(distinct _pay_item_head(e->>'name')), '{}') into have
    from jsonb_array_elements(coalesce(_salary->'components','[]') || coalesce(_salary->'benefits','[]') || coalesce(_salary->'employer_contributions','[]')) e;
  select coalesce(array_agg(distinct _pay_item_head(e->>'name')), '{}') into ded
    from jsonb_array_elements(coalesce(_salary->'deductions','[]')) e;
  select coalesce(array_agg(distinct _pay_item_head(e->>'name')), '{}') into billing_heads
    from jsonb_array_elements(coalesce(_components,'[]') || coalesce(_benefits,'[]') || coalesce(_employer,'[]')) e;
  select coalesce(array_agg(x), '{}') into removed
    from jsonb_array_elements_text(case when jsonb_typeof(_salary->'removed_from_billing') = 'array' then _salary->'removed_from_billing' else '[]' end) x;
  -- Salary earnings billing does not name: each may be one billing item under another name.
  select coalesce(jsonb_agg(e), '[]') into spare
    from jsonb_array_elements(coalesce(_salary->'components','[]') || coalesce(_salary->'benefits','[]')) e
   where not (_pay_item_head(e->>'name') = any(billing_heads)) and not (_pay_item_head(e->>'name') = any(named));
  for line, is_earning in
    select e, true from jsonb_array_elements(coalesce(_components,'[]') || coalesce(_benefits,'[]')) e
    union all select e, false from jsonb_array_elements(coalesce(_employer,'[]')) e
  loop
    h := _pay_item_head(line->>'name');
    if h in ('reliever','mgmtfee','') then continue; end if;
    if h = any(have) or h = any(removed) then continue; end if;
    -- Statutory employer shares follow the employee's own eligibility: ER ESIC only when the salary deducts EE ESIC,
    -- ER EPF / EPF admin / EDLI only when it deducts EE EPF (e.g. Armed Guards above the ESIC limit bill ESIC but owe none).
    if h = 'esi' and not ('esi' = any(ded)) then continue; end if;
    if h in ('pf','pfadmin','edli') and not ('pf' = any(ded)) then continue; end if;
    if not (h = any(named)) then
      select o::int - 1 into hit from jsonb_array_elements(spare) with ordinality t(e, o)
       where _pay_item_same_name(line->>'name', e->>'name')
          or (is_earning and coalesce((line->>'amount')::numeric, 0) > 0 and abs(coalesce((e->>'amount')::numeric, 0) - (line->>'amount')::numeric) < 0.01)
       order by (_pay_item_same_name(line->>'name', e->>'name')) desc, o limit 1;
      if hit is not null then spare := spare - hit; have := have || h; continue; end if;
    end if;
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
end $function$;

create or replace function public.salary_fill_from_billing_trigger()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_on boolean; before jsonb; memory text[]; now_heads text[];
begin
  if new.salary_structure is null or jsonb_typeof(new.salary_structure) <> 'object' or new.salary_structure = '{}'::jsonb then return new; end if;
  select k.salary_fill_from_billing into v_on from client_contracts k where k.id = new.contract_id;
  if not coalesce(v_on, false) then return new; end if;
  if tg_op = 'UPDATE' then before := old.salary_structure;
  elsif tg_table_name = 'contract_rate_revisions' then
    select r.salary_structure into before from contract_resources r where r.id = new.resource_id;
  end if;
  -- What people removed: the earlier list, plus every billing item the salary had before and has no more.
  select coalesce(array_agg(distinct x), '{}') into memory from (
    select jsonb_array_elements_text(case when jsonb_typeof(s->'removed_from_billing') = 'array' then s->'removed_from_billing' else '[]' end) x
      from (values (before), (new.salary_structure)) v(s)
    union
    select _pay_item_head(e->>'name')
      from jsonb_array_elements(coalesce(before->'components','[]') || coalesce(before->'benefits','[]') || coalesce(before->'employer_contributions','[]')) e
     where tg_op = 'UPDATE' or to_jsonb(new)->>'status' = 'new_rate'
  ) q;
  select coalesce(array_agg(_pay_item_head(e->>'name')), '{}') into now_heads
    from jsonb_array_elements(coalesce(new.salary_structure->'components','[]') || coalesce(new.salary_structure->'benefits','[]') || coalesce(new.salary_structure->'employer_contributions','[]')) e;
  -- Kept only while billing still has the item and the salary does not (adding it back forgets it).
  select coalesce(array_agg(m order by m), '{}') into memory from unnest(memory) m
   where not (m = any(now_heads)) and m not in ('reliever','mgmtfee','')
     and exists (select 1 from jsonb_array_elements(coalesce(new.components,'[]') || coalesce(new.benefits,'[]') || coalesce(new.employer_contributions,'[]')) e where _pay_item_head(e->>'name') = m);
  new.salary_structure := new.salary_structure - 'removed_from_billing';
  if cardinality(memory) > 0 then new.salary_structure := new.salary_structure || jsonb_build_object('removed_from_billing', to_jsonb(memory)); end if;
  new.salary_structure := salary_fill_from_billing_lines(new.components, new.benefits, new.employer_contributions, new.salary_structure);
  return new;
end $function$;

-- Payroll and invoices read the dated rate in force: a line the system had copied there from billing goes too.
create or replace function public.contract_role_removed_line_follows_rate()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare gone text[]; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select coalesce(array_agg(x), '{}') into gone from (
    select jsonb_array_elements_text(coalesce(new.salary_structure->'removed_from_billing','[]')) x
    except select jsonb_array_elements_text(coalesce(old.salary_structure->'removed_from_billing','[]'))) q;
  if cardinality(gone) = 0 then return null; end if;
  update contract_rate_revisions v
     set salary_structure = jsonb_set(v.salary_structure, '{employer_contributions}',
           (select coalesce(jsonb_agg(e order by o), '[]') from jsonb_array_elements(v.salary_structure->'employer_contributions') with ordinality t(e, o)
             where not (e->>'fromBilling' = 'true' and _pay_item_head(e->>'name') = any(gone))))
   where v.resource_id = new.id and v.status = 'approved' and (v.effective_to is null or v.effective_to >= today)
     and exists (select 1 from jsonb_array_elements(coalesce(v.salary_structure->'employer_contributions','[]')) e
                  where e->>'fromBilling' = 'true' and _pay_item_head(e->>'name') = any(gone));
  return null;
end $function$;
drop trigger if exists zz_removed_line_follows_rate on public.contract_resources;
create trigger zz_removed_line_follows_rate after update of salary_structure on public.contract_resources
  for each row when (old.salary_structure is distinct from new.salary_structure)
  execute function public.contract_role_removed_line_follows_rate();

-- The remembered list is bookkeeping, not a change to the salary structure.
CREATE OR REPLACE FUNCTION public.enforce_salary_structure_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _new jsonb;
  _old jsonb;
  _before jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'contract_rate_revisions' AND TG_OP = 'INSERT' THEN
    SELECT r.salary_structure INTO _before FROM public.contract_resources r WHERE r.id = NEW.resource_id;
  ELSIF TG_OP = 'UPDATE' THEN
    _before := OLD.salary_structure;
  END IF;
  _new := public.contract_lines_salary_rules(NEW.components, NEW.benefits, NEW.deductions, NEW.employer_contributions);
  IF TG_OP = 'UPDATE' THEN
    _old := public.contract_lines_salary_rules(OLD.components, OLD.benefits, OLD.deductions, OLD.employer_contributions);
  END IF;
  IF jsonb_path_query_array(_new, '$[*][*] ? (@ != null)') = COALESCE(jsonb_path_query_array(_old, '$[*][*] ? (@ != null)'), '[]'::jsonb)
     AND COALESCE(NEW.salary_structure, '{}'::jsonb) - 'removed_from_billing' = COALESCE(_before, '{}'::jsonb) - 'removed_from_billing' THEN
    RETURN NEW;
  END IF;
  IF public.current_user_explicit_permission('contracts', 'salary_structure', 'edit') IS FALSE THEN
    RAISE EXCEPTION 'SALARY_STRUCTURE: Access Control does not allow you to change the salary structure (Contracts › Salary structure).'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

revoke all on function public._pay_item_same_name(text, text), public.contract_role_removed_line_follows_rate() from public, anon;
grant execute on function public._pay_item_same_name(text, text) to authenticated;
