-- A saved contract role must reach the dated rate that bills now, whatever page version saved it (owner 28-Dec, CLI2098:
-- the uniform was taken out of OT on the role, payroll kept reading the rate's own copy). The page does this itself since
-- 20261228211000, but a page left open from an older release did not. Open months: carried here. Made bills: the save is
-- refused with what to do, because only the person can say from when the change starts.
create or replace function public._rate_lines_text(_l jsonb) returns text
language sql immutable set search_path to 'public' as $$
  select coalesce(string_agg(x, chr(10) order by x), '') from (
    select lower(trim(e->>'name')) || '|' || round(coalesce(nullif(e->>'amount','')::numeric, 0), 2) || '|' || coalesce(e->>'includeInOt', 'true')
        || '|' || coalesce(trim(e->>'formulaExpression'), '') || '|' || coalesce(nullif(e->>'payout', ''), 'monthly') x
      from jsonb_array_elements(case when jsonb_typeof(_l) = 'array' then _l else '[]' end) e) q
$$;
create or replace function public._salary_lines_text(_s jsonb) returns text
language sql immutable set search_path to 'public' as $$
  select concat_ws(chr(12), _rate_lines_text(_s->'components'), _rate_lines_text(_s->'benefits'), _rate_lines_text(_s->'deductions'), _rate_lines_text(_s->'employer_contributions'))
$$;

create or replace function public.contract_role_lines_follow_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v contract_rate_revisions; info jsonb; bill boolean; sal boolean; ot boolean;
begin
  if auth.uid() is null then return null; end if;
  bill := _rate_lines_text(old.components) <> _rate_lines_text(new.components) or _rate_lines_text(old.benefits) <> _rate_lines_text(new.benefits)
    or _rate_lines_text(old.deductions) <> _rate_lines_text(new.deductions) or _rate_lines_text(old.employer_contributions) <> _rate_lines_text(new.employer_contributions);
  sal := new.salary_structure is not null and _salary_lines_text(old.salary_structure) <> _salary_lines_text(new.salary_structure);
  ot := (old.ot_basis, old.ot_multiplier, old.ot_formula, old.ot_hourly_rate, old.ot_hourly_esic, old.ot_esi)
    is distinct from (new.ot_basis, new.ot_multiplier, new.ot_formula, new.ot_hourly_rate, new.ot_hourly_esic, new.ot_esi);
  if not (bill or sal or ot) then return null; end if;
  v := _role_rate_in_force(new.id);
  if v.id is null then return null; end if;
  -- Only a rate that carried the role's amounts follows it; a rate with its own amounts is changed on the rate itself.
  bill := bill and _rate_lines_same(old.components, v.components) and _rate_lines_same(old.benefits, v.benefits)
    and _rate_lines_same(old.deductions, v.deductions) and _rate_lines_same(old.employer_contributions, v.employer_contributions)
    and (_rate_lines_text(new.components) <> _rate_lines_text(v.components) or _rate_lines_text(new.benefits) <> _rate_lines_text(v.benefits)
      or _rate_lines_text(new.deductions) <> _rate_lines_text(v.deductions) or _rate_lines_text(new.employer_contributions) <> _rate_lines_text(v.employer_contributions));
  sal := sal and _rate_lines_same(old.salary_structure->'components', v.salary_structure->'components')
    and _rate_lines_same(old.salary_structure->'benefits', v.salary_structure->'benefits')
    and _rate_lines_same(old.salary_structure->'deductions', v.salary_structure->'deductions')
    and _rate_lines_same(old.salary_structure->'employer_contributions', v.salary_structure->'employer_contributions')
    and _salary_lines_text(new.salary_structure) <> _salary_lines_text(v.salary_structure);
  -- OT not dated on the rate is read from the role itself.
  ot := ot and v.ot_basis is not null
    and (old.ot_basis, old.ot_multiplier, old.ot_formula, old.ot_hourly_rate, old.ot_hourly_esic, old.ot_esi)
      is not distinct from (v.ot_basis, v.ot_multiplier, v.ot_formula, v.ot_hourly_rate, v.ot_hourly_esic, v.ot_esi);
  if not (bill or sal or ot) then return null; end if;
  info := rate_change_closed_info(new.id, v.effective_from, null);
  if coalesce((info->>'closed')::boolean, false) then
    raise exception 'Not saved: this role is billed by its rate from %, and bills or payroll are already made with it. Refresh the page and save again; you will be asked from when the change starts.',
      to_char(v.effective_from, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  update contract_rate_revisions set
    gross = case when bill then new.gross else gross end,
    components = case when bill then new.components else components end, benefits = case when bill then new.benefits else benefits end,
    deductions = case when bill then new.deductions else deductions end, employer_contributions = case when bill then new.employer_contributions else employer_contributions end,
    salary_structure = case when sal then new.salary_structure else salary_structure end,
    ot_basis = case when ot then new.ot_basis else ot_basis end, ot_multiplier = case when ot then new.ot_multiplier else ot_multiplier end,
    ot_formula = case when ot then new.ot_formula else ot_formula end, ot_hourly_rate = case when ot then new.ot_hourly_rate else ot_hourly_rate end,
    ot_hourly_esic = case when ot then new.ot_hourly_esic else ot_hourly_esic end, ot_esi = case when ot then new.ot_esi else ot_esi end,
    updated_at = now() where id = v.id;
  return null;
end $$;
revoke all on function public._rate_lines_text(jsonb), public._salary_lines_text(jsonb), public.contract_role_lines_follow_rate() from public, anon, authenticated;

drop trigger if exists zy_role_lines_follow_rate on public.contract_resources;
create trigger zy_role_lines_follow_rate
  after update of components, benefits, deductions, employer_contributions, salary_structure, ot_basis, ot_multiplier, ot_formula, ot_hourly_rate, ot_hourly_esic, ot_esi
  on public.contract_resources for each row execute function public.contract_role_lines_follow_rate();
