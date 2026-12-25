-- Search window (⌘K): find a client site by code, name, nickname, organisation, place or contract number without
-- downloading the whole client list (1.3 MB) to the phone. Runs as the caller, so row security on units,
-- customers and contracts decides what is found; field officers and HR executives get their own sites only,
-- like the attendance register. Names only: no money, no contact details.
create or replace function public.quick_search_sites(_q text, _limit int default 24)
returns jsonb
language plpgsql stable security invoker set search_path to 'public'
as $fn$
declare
  v_q text := left(btrim(regexp_replace(lower(coalesce(_q, '')), '[.,\s]+', ' ', 'g')), 80);
  v_words text[];
  v_scoped boolean;
  v_own uuid[];
  v_loose boolean;
  v_out jsonb;
begin
  if auth.uid() is null or length(v_q) < 2 then return '[]'::jsonb; end if;
  if not (coalesce(current_user_module_access('attendance', 'view'), false) or coalesce(current_user_module_access('payroll', 'view'), false)
       or coalesce(current_user_module_access('invoice', 'view'), false) or coalesce(current_user_module_access('contracts', 'view'), false)
       or coalesce(current_user_module_access('organizations', 'view'), false) or coalesce(current_user_module_access('employees', 'view'), false)) then
    return '[]'::jsonb;
  end if;
  -- An HR executive with Contracts or Organizations view already sees every client there.
  v_scoped := coalesce(current_user_role_key(), '') = 'field_officer'
    or (coalesce(current_user_role_key(), '') = 'hr_executive' and not (coalesce(current_user_module_access('contracts', 'view'), false)
        or coalesce(current_user_module_access('organizations', 'view'), false)));
  if v_scoped then
    v_own := coalesce(current_user_unit_ids(), '{}'::uuid[]) || coalesce(current_user_manage_attendance_unit_ids(), '{}'::uuid[]);
  end if;
  -- First as typed (fast); only when nothing is found, doubled letters are forgiven both ways like
  -- src/lib/search-match.ts ("hussain" = "husain").
  foreach v_loose in array array[false, true] loop
    v_words := string_to_array(case when v_loose then regexp_replace(v_q, '([a-z])\1+', '\1', 'g') else v_q end, ' ');
    with codes as (
      select k.unit_id, array_agg(k.contract_code order by (k.status = 'active') desc, k.contract_code desc) list
      from client_contracts k
      where k.unit_id is not null and k.contract_code is not null and k.status in ('active', 'expired')
      group by k.unit_id
    ),
    s as (
      select u.id, u.code, u.name, u.alias_name, coalesce(c.name, '') customer_name, coalesce(c.code, '') customer_code,
             coalesce(nullif(u.location, ''), nullif(u.client_city, ''), u.billing_city, '') "location",
             coalesce(c.is_own_company, false) own_company, coalesce(codes.list, '{}'::text[]) contract_codes,
             translate(lower(concat_ws(' ', u.code, u.name, u.alias_name, c.name, c.code, u.location, u.client_city, u.billing_city,
               array_to_string(codes.list, ' '))), '.,', '  ') hay
      from units u
      left join customers c on c.id = u.customer_id
      left join codes on codes.unit_id = u.id
      where u.status = 'active' and (not v_scoped or u.id = any (v_own))
    ),
    hit as (
      select s.*, (lower(s.code) = v_q or v_q = any (select lower(x) from unnest(s.contract_codes) x)) exact
      from s where not exists (select 1 from unnest(v_words) w where position(w in case when v_loose then regexp_replace(s.hay, '([a-z])\1+', '\1', 'g') else s.hay end) = 0)
    ),
    top as (
      select * from hit
      order by exact desc, (lower(name) = v_q) desc, starts_with(lower(name), v_q) desc,
               starts_with(lower(coalesce(alias_name, '')), v_q) desc, (position(v_q in lower(name)) > 0) desc, name, code
      limit least(greatest(coalesce(_limit, 24), 1), 50)
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'alias_name', alias_name, 'customer_name', customer_name,
             'customer_code', customer_code, 'location', "location", 'own_company', own_company, 'contract_codes', to_jsonb(contract_codes))), '[]'::jsonb)
      into v_out from top;
    exit when v_out <> '[]'::jsonb;
  end loop;
  return v_out;
end $fn$;
revoke all on function public.quick_search_sites(text, int) from public, anon;
grant execute on function public.quick_search_sites(text, int) to authenticated, service_role;
