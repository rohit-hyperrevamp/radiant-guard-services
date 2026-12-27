-- A reopened invoice that covers several sites (state-wise invoice) got a NEW number when issued again:
-- the LIMIT 1 that picks the latest reopening also cut its list of sites to one, so the list never matched
-- and the old number stayed behind as a gap. The latest reopening is now picked first, then its sites are read.
-- Only that condition changed. Safe to run twice.
CREATE OR REPLACE FUNCTION public.generate_final_invoice(_unit_ids uuid[], _period_start date, _period_end date, _invoice_date date DEFAULT CURRENT_DATE, _billing_state text DEFAULT NULL::text, _client_token text DEFAULT NULL::text, _customer_id uuid DEFAULT NULL::uuid, _party_name text DEFAULT NULL::text, _taxable_value numeric DEFAULT 0, _tax_total numeric DEFAULT 0, _total_value numeric DEFAULT 0, _part_key text DEFAULT 'main'::text, _part_label text DEFAULT NULL::text)
 RETURNS TABLE(invoice_no text, sequence integer, fiscal_year text, month_code text, state_code text, final_invoice_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  fy text; mc text; sc text; tok text; nxt integer; num text;
  prefix text; padding integer; fid uuid; rid uuid; states text[]; pk text;
begin
  if not (current_user_has_permission('invoice', '', 'edit') or current_user_has_permission('invoicing', '', 'edit')) then
    raise exception 'Not allowed to generate invoices';
  end if;

  if _unit_ids is null or array_length(_unit_ids, 1) is null then
    raise exception 'Select at least one site';
  end if;
  pk := coalesce(nullif(btrim(_part_key), ''), 'main');

  select array_agg(distinct s) into states
    from (
      select lower(btrim(coalesce(u.billing_state, ''))) as s
        from units u where u.id = any(_unit_ids)
      union
      select lower(btrim(coalesce(_billing_state, '')))
    ) q
   where s <> '';
  if coalesce(array_length(states, 1), 0) > 1 then
    raise exception 'An invoice cannot cover multiple states (%). Generate one invoice per state.',
      array_to_string(states, ', ');
  end if;

  -- A Super-Admin-reopened invoice for exactly these sites / period / part is re-issued under its ORIGINAL number
  -- (no new sequence is consumed), so reopening never leaves a gap or a second number for the same bill.
  select f.id, f.invoice_no, f.sequence, f.fiscal_year, f.month_code, f.state_code
    into fid, num, nxt, fy, mc, sc
    from final_invoices f
   where f.reopened_at is not null
     and f.period_start = _period_start and f.period_end = _period_end
     and coalesce(f.part_key, 'main') = pk
     and not exists (select 1 from final_invoice_units x where x.final_invoice_id = f.id)
     and (select array_agg(v::uuid order by v::uuid) from (
            select r.unit_ids from final_invoice_reopens r
             where r.final_invoice_id = f.id order by r.reopened_at desc limit 1) z
            cross join lateral jsonb_array_elements_text(z.unit_ids) v) =
         (select array_agg(u order by u) from (select distinct unnest(_unit_ids) u) y)
   order by f.reopened_at desc
   limit 1
   for update;
  if fid is not null then
    update final_invoices f set
      customer_id = _customer_id, party_name = _party_name, billing_state = _billing_state,
      invoice_date = _invoice_date, taxable_value = _taxable_value, tax_total = _tax_total, total_value = _total_value,
      part_label = coalesce(_part_label, f.part_label), generated_by = auth.uid(),
      reopened_at = null, updated_at = now()
     where f.id = fid;
    insert into final_invoice_units (final_invoice_id, unit_id, period_start, period_end, part_key)
    select fid, u, _period_start, _period_end, pk from (select distinct unnest(_unit_ids) u) q;
    return query select num, nxt, fy, mc, sc, fid;
    return;
  end if;

  if exists (
    select 1 from final_invoice_units fu
     where fu.unit_id = any(_unit_ids)
       and fu.period_start = _period_start
       and fu.period_end = _period_end
       and fu.part_key = pk
  ) then
    raise exception 'A final invoice already exists for one of the selected sites in this period';
  end if;

  fy := invoice_fiscal_year(_invoice_date);
  mc := invoice_month_code(_invoice_date);
  sc := resolve_invoice_series_state(_billing_state, fy);
  tok := nullif(upper(btrim(coalesce(_client_token, ''))), '');

  select s.number_prefix, s.seq_padding, s.last_sequence + 1
    into prefix, padding, nxt
    from invoice_number_series s
   where s.state_code = sc and s.fiscal_year = fy
   for update;

  if nxt is null then
    raise exception 'No invoice number series configured for % %', sc, fy;
  end if;

  num := build_invoice_number(prefix, mc, fy, tok, nxt, padding);

  update invoice_number_series s
     set last_sequence = nxt, updated_at = now()
   where s.state_code = sc and s.fiscal_year = fy;

  insert into invoice_number_registry (
    state_code, fiscal_year, month_code, sequence, invoice_no, client_token,
    party_name, unit_id, issued_on, source, created_by
  ) values (
    sc, fy, mc, nxt, num, tok, _party_name, _unit_ids[1], _invoice_date, 'system', auth.uid()
  ) returning id into rid;

  insert into final_invoices (
    invoice_no, state_code, fiscal_year, month_code, sequence, client_token,
    customer_id, party_name, billing_state, invoice_date, period_start, period_end,
    taxable_value, tax_total, total_value, registry_id, generated_by, part_key, part_label
  ) values (
    num, sc, fy, mc, nxt, tok, _customer_id, _party_name, _billing_state, _invoice_date,
    _period_start, _period_end, _taxable_value, _tax_total, _total_value, rid, auth.uid(), pk, _part_label
  ) returning id into fid;

  insert into final_invoice_units (final_invoice_id, unit_id, period_start, period_end, part_key)
  select fid, u, _period_start, _period_end, pk from unnest(_unit_ids) u;

  return query select num, nxt, fy, mc, sc, fid;
end;
$function$;
