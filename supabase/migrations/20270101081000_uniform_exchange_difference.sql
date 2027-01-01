-- Uniform exchange (owner, 1-Jan-2027): a piece given back for a wrong size, torn or defective pays for the new piece.
-- Same product = no charge again. A dearer product = only the extra amount. A cheaper one = no charge (nothing is paid out).
-- Lost pieces and "other" give no credit. The credit is good for 60 days if the new piece comes on a later day.
create table if not exists public.inv_exchange_credits (
  id uuid primary key default gen_random_uuid(),
  guard_id uuid not null references public.candidates(id) on delete cascade,
  return_line_id uuid not null references public.inv_issuance_lines(id) on delete cascade,
  issuance_id uuid not null references public.inv_issuances(id) on delete cascade,
  item_id uuid not null references public.inv_items(id),
  size_value text not null default '',
  qty numeric not null check (qty > 0),
  unit_credit numeric not null check (unit_credit >= 0),
  created_at timestamptz not null default now()
);
create index if not exists inv_exchange_credits_return_idx on public.inv_exchange_credits(return_line_id);
create index if not exists inv_exchange_credits_guard_idx on public.inv_exchange_credits(guard_id);
create index if not exists inv_exchange_credits_issuance_idx on public.inv_exchange_credits(issuance_id);
alter table public.inv_exchange_credits enable row level security;
revoke all on public.inv_exchange_credits from anon, authenticated;
grant select on public.inv_exchange_credits to authenticated;
drop policy if exists "Read exchange credits" on public.inv_exchange_credits;
create policy "Read exchange credits" on public.inv_exchange_credits for select to authenticated
  using (guard_id = (select public.current_user_candidate_id()) or (select public.inv_can('issuances', 'view')));
drop policy if exists staff_data_gate on public.inv_exchange_credits;
create policy staff_data_gate on public.inv_exchange_credits as restrictive for select to authenticated
  using ((select public.current_user_is_backoffice()) or guard_id = (select public.current_user_candidate_id()));
drop trigger if exists zz_audit on public.inv_exchange_credits;
create trigger zz_audit after insert or update or delete on public.inv_exchange_credits
  for each row execute function public.audit_row_change('Uniform Handovers');

-- What a piece is charged at today (same order as always: issue price, standard price, cost).
create or replace function public._inv_charge_price(_item uuid, _issue_price numeric default null)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(_issue_price, 0), nullif(i.standard_issue_price, 0), nullif(ic.standard_cost, 0), nullif(ic.last_purchase_price, 0), 0)
    from public.inv_items i left join public.inv_item_costs ic on ic.item_id = i.id where i.id = _item;
$$;

-- One matching rule for the screen and for the charge itself.
-- _give: [{k, item_id, size_value, qty, price}]; _back: pieces given back in a hand-over that is not finished yet [{item_id, size_value, qty, reason}].
create or replace function public._inv_exchange_match(_guard uuid, _give jsonb, _back jsonb default '[]')
returns table (k text, return_line_id uuid, qty numeric, unit_credit numeric, old_name text)
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
declare g record; c jsonb; pool jsonb; idx int; need numeric; take numeric; pass int; same boolean;
begin
  select coalesce(jsonb_agg(x order by x ->> 'at', x ->> 'line'), '[]') into pool from (
    select jsonb_build_object('line', l.id, 'at', i.acknowledged_at, 'item', l.item_id, 'cat', it.category_id, 'name', it.name, 'left', l.qty - coalesce(u.used, 0),
        'price', coalesce(p.price, public._inv_charge_price(l.item_id))) x
      from public.inv_issuances i
      join public.inv_issuance_lines l on l.issuance_id = i.id
      join public.inv_items it on it.id = l.item_id
      left join lateral (select sum(e.qty) used from public.inv_exchange_credits e where e.return_line_id = l.id) u on true
      left join lateral (select public._inv_charge_price(l2.item_id, l2.issue_price) price from public.inv_issuances i2 join public.inv_issuance_lines l2 on l2.issuance_id = i2.id
         where i2.kind = 'issue' and i2.status = 'completed' and i2.destination_id = _guard and l2.item_id = l.item_id and l2.size_value = l.size_value
           and i2.acknowledged_at <= i.acknowledged_at order by i2.acknowledged_at desc limit 1) p on true
     where i.kind = 'return' and i.status = 'completed' and i.source_id = _guard and l.return_reason in ('size_small', 'size_large', 'torn', 'defective')
       and i.acknowledged_at > now() - interval '60 days' and l.qty > coalesce(u.used, 0)
    union all
    select jsonb_build_object('line', null, 'at', 'z', 'item', it.id, 'cat', it.category_id, 'name', it.name, 'left', (b ->> 'qty')::numeric,
        'price', coalesce(p.price, public._inv_charge_price(it.id)))
      from jsonb_array_elements(coalesce(_back, '[]')) b
      join public.inv_items it on it.id = nullif(b ->> 'item_id', '')::uuid
      left join lateral (select public._inv_charge_price(l2.item_id, l2.issue_price) price from public.inv_issuances i2 join public.inv_issuance_lines l2 on l2.issuance_id = i2.id
         where i2.kind = 'issue' and i2.status = 'completed' and i2.destination_id = _guard and l2.item_id = it.id and l2.size_value = coalesce(b ->> 'size_value', '')
         order by i2.acknowledged_at desc limit 1) p on true
     where b ->> 'reason' in ('size_small', 'size_large', 'torn', 'defective') and coalesce((b ->> 'qty')::numeric, 0) > 0) s;
  if jsonb_array_length(pool) = 0 then return; end if;
  -- First the same product, then another product of the same kind (category).
  for pass in 1..2 loop
    for g in select e.v, e.ord from jsonb_array_elements(_give) with ordinality e(v, ord) order by e.ord loop
      need := (g.v ->> 'qty')::numeric - coalesce((g.v ->> 'done')::numeric, 0);
      for idx in 0..jsonb_array_length(pool) - 1 loop
        exit when need <= 0;
        c := pool -> idx;
        same := c ->> 'item' = g.v ->> 'item_id';
        continue when (c ->> 'left')::numeric <= 0
          or not coalesce(case pass when 1 then same else not same
               and c ->> 'cat' = (select it.category_id::text from public.inv_items it where it.id = (g.v ->> 'item_id')::uuid) end, false);
        take := least(need, (c ->> 'left')::numeric);
        k := g.v ->> 'k'; return_line_id := (c ->> 'line')::uuid; qty := take; old_name := c ->> 'name';
        -- The same product again is never charged twice, even if its price has changed since.
        unit_credit := case when same then (g.v ->> 'price')::numeric else least((c ->> 'price')::numeric, (g.v ->> 'price')::numeric) end;
        return next;
        pool := jsonb_set(pool, array[idx::text, 'left'], to_jsonb((c ->> 'left')::numeric - take));
        need := need - take;
      end loop;
      _give := jsonb_set(_give, array[(g.ord - 1)::text, 'done'], to_jsonb((g.v ->> 'qty')::numeric - need));
    end loop;
  end loop;
end $function$;

-- The hand-over screen: what the guard pays, before the code is asked.
create or replace function public.inv_exchange_preview(_guard uuid, _give jsonb, _back jsonb)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare charged boolean; give jsonb; out jsonb;
begin
  if not public.inv_can_serve_guard(_guard) then raise exception 'This guard is not in your area'; end if;
  select not coalesce(u.uniform_included, true) into charged from public.candidates c left join public.units u on u.id = c.unit_id where c.id = _guard;
  select coalesce(jsonb_agg(jsonb_build_object('k', e.ord::text, 'item_id', e.v ->> 'item_id', 'qty', (e.v ->> 'qty')::numeric,
      'price', round(public._inv_charge_price((e.v ->> 'item_id')::uuid), 2)) order by e.ord), '[]') into give
    from jsonb_array_elements(coalesce(_give, '[]')) with ordinality e(v, ord)
   where nullif(e.v ->> 'item_id', '') is not null and coalesce((e.v ->> 'qty')::numeric, 0) > 0;
  with m as (select coalesce(sum(x.qty * x.unit_credit), 0) old_value from public._inv_exchange_match(_guard, give, _back) x),
       n as (select coalesce(sum((v ->> 'qty')::numeric * (v ->> 'price')::numeric), 0) new_value from jsonb_array_elements(give) v)
  select jsonb_build_object('charged', coalesce(charged, false), 'new_value', round(n.new_value, 2), 'old_value', round(m.old_value, 2),
      'pays', case when charged then round(n.new_value - m.old_value, 2) else 0 end) into out from m, n;
  return out;
end $function$;
revoke all on function public._inv_charge_price(uuid, numeric), public._inv_exchange_match(uuid, jsonb, jsonb), public.inv_exchange_preview(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.inv_exchange_preview(uuid, jsonb, jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.create_issuance_deductions_on_ack()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uniform_type_id uuid; cand record; line record; unit_price numeric; line_amount numeric;
  uniform_free boolean; unit_fee numeric := 0; flat_ref text; line_count integer := 0; src_ref text; give jsonb; credit numeric; note text;
BEGIN
  IF TG_OP <> 'UPDATE' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.status,'') <> 'completed' OR COALESCE(OLD.status,'') = 'completed' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.ack_otp_verified,false) IS NOT TRUE THEN RETURN NEW; END IF;
  IF COALESCE(NEW.destination_type,'') NOT IN ('guard','security_guard') THEN RETURN NEW; END IF;

  SELECT c.id, c.unit_id, c.full_name INTO cand FROM public.candidates c WHERE c.id = NEW.destination_id LIMIT 1;
  IF cand.id IS NULL THEN RETURN NEW; END IF;

  SELECT COALESCE(u.uniform_included, true), COALESCE(u.uniform_fee_amount, 0) INTO uniform_free, unit_fee
    FROM public.units u WHERE u.id = cand.unit_id LIMIT 1;
  IF COALESCE(uniform_free, true) THEN RETURN NEW; END IF;

  SELECT id INTO uniform_type_id FROM public.deduction_types WHERE code = 'uniform' LIMIT 1;
  IF uniform_type_id IS NULL THEN RETURN NEW; END IF;

  SELECT COUNT(*) INTO line_count FROM public.inv_issuance_lines l WHERE l.issuance_id = NEW.id;

  IF line_count = 0 THEN
    IF COALESCE(unit_fee,0) > 0 THEN
      flat_ref := 'uniform_fee:' || cand.id::text || ':' || cand.unit_id::text;
      IF NOT EXISTS (SELECT 1 FROM public.deductions d WHERE d.source_kind = 'unit_fee' AND d.source_ref = flat_ref) THEN
        INSERT INTO public.deductions (candidate_id, deduction_type_id, deduction_date, deduction_name, calculation_type, amount,
          installments, description, status, computed_amount, entry_mode, source_kind, source_ref)
        VALUES (cand.id, uniform_type_id, COALESCE(NEW.acknowledged_at::date, CURRENT_DATE), 'Uniform Fee', 'lumpsum',
          ROUND(unit_fee::numeric, 2), 1,
          'Auto-created from unit setting (uniform not included in contract) on OTP acknowledgement of issuance '
            || NEW.issuance_number || '. Admin can split into EMIs.',
          'active', ROUND(unit_fee::numeric, 2), 'lumpsum', 'unit_fee', flat_ref);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Pieces given back (wrong size, torn, defective) pay for the new ones; only the extra amount is charged.
  SELECT jsonb_agg(jsonb_build_object('k', l.item_id::text || ':' || l.size_value, 'item_id', l.item_id, 'qty', l.qty, 'price', l.price) ORDER BY l.item_id, l.size_value) INTO give
    FROM (SELECT x.item_id, x.size_value, sum(x.qty) AS qty, sum(x.qty * public._inv_charge_price(x.item_id, x.issue_price)) / nullif(sum(x.qty), 0) AS price
            FROM public.inv_issuance_lines x WHERE x.issuance_id = NEW.id GROUP BY 1, 2) l WHERE l.qty > 0;
  INSERT INTO public.inv_exchange_credits (guard_id, return_line_id, issuance_id, item_id, size_value, qty, unit_credit)
  SELECT cand.id, m.return_line_id, NEW.id, split_part(m.k, ':', 1)::uuid, substr(m.k, 38), m.qty, m.unit_credit
    FROM public._inv_exchange_match(cand.id, coalesce(give, '[]')) m;

  FOR line IN
    SELECT l.item_id, l.size_value, sum(l.qty) AS qty, i.name AS item_name,
           sum(l.qty * COALESCE(NULLIF(l.issue_price,0), NULLIF(i.standard_issue_price,0), NULLIF(ic.standard_cost,0), NULLIF(ic.last_purchase_price,0), 0))
             / NULLIF(sum(l.qty), 0) AS price
      FROM public.inv_issuance_lines l
      JOIN public.inv_items i ON i.id = l.item_id
      LEFT JOIN public.inv_item_costs ic ON ic.item_id = l.item_id
     WHERE l.issuance_id = NEW.id
     GROUP BY l.item_id, l.size_value, i.name
     ORDER BY i.name, l.size_value
  LOOP
    unit_price := COALESCE(line.price, 0);
    SELECT coalesce(sum(e.qty * e.unit_credit), 0),
           string_agg(trim_scale(e.qty) || ' × ' || it.name || ' given back', ', ') INTO credit, note
      FROM public.inv_exchange_credits e JOIN public.inv_issuance_lines rl ON rl.id = e.return_line_id JOIN public.inv_items it ON it.id = rl.item_id
     WHERE e.issuance_id = NEW.id AND e.item_id = line.item_id AND e.size_value = COALESCE(line.size_value,'');
    line_amount := ROUND(unit_price * COALESCE(line.qty,0) - credit, 2);
    IF line_amount <= 0 THEN CONTINUE; END IF;
    src_ref := NEW.id::text || ':' || line.item_id::text || ':' || COALESCE(line.size_value,'');
    IF EXISTS (SELECT 1 FROM public.deductions d WHERE d.source_kind = 'issuance' AND d.source_ref = src_ref) THEN CONTINUE; END IF;
    INSERT INTO public.deductions (candidate_id, deduction_type_id, deduction_date, deduction_name, calculation_type, amount,
      installments, description, status, qty, computed_amount, entry_mode, source_kind, source_ref)
    VALUES (cand.id, uniform_type_id, COALESCE(NEW.acknowledged_at::date, CURRENT_DATE), line.item_name, 'lumpsum', line_amount, 1,
      'Auto-created on OTP acknowledgement of issuance ' || NEW.issuance_number || ' — ' || line.item_name
        || CASE WHEN COALESCE(line.size_value,'') <> '' THEN ' (size ' || line.size_value || ')' ELSE '' END
        || ' × ' || line.qty || ' @ ₹' || trim_scale(round(unit_price, 2)) || ' (unit uniform not included in contract)'
        || CASE WHEN credit > 0 THEN '. Exchange: ' || note || ', ₹' || trim_scale(round(credit, 2)) || ' taken off; only the extra amount is charged' ELSE '' END,
      'active', line.qty, line_amount, 'lumpsum', 'issuance', src_ref);
  END LOOP;
  RETURN NEW;
END;
$function$;
